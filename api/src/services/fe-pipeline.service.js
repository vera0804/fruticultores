'use strict';

const crypto = require('crypto');
const { withTenantTransaction } = require('../db/tenantTxn');
const platformPool = require('../db/platformPool');
const { httpError, buildConsecutive, buildElectronicKey, xmlDateTimeCostaRica } = require('../fe/consecutive');
const { buildComprobanteXml, buildMensajeReceptorXml } = require('../fe/xml');
const { validateFeXml, haciendaUnitCodes } = require('../fe/xsd');
const { signXml } = require('../fe/sign');
const { loadReady } = require('./fe-settings.service');
const {
  getAccessToken,
  clearToken,
  submitRecepcion,
  consultRecepcion,
  mapMhState,
  readMhBody,
} = require('../fe/mh');
const { DOCUMENT_LABELS } = require('../fe/catalogs');
const { buildFePdf } = require('./fe-pdf.service');

const OPEN_STATUSES = ['queued', 'sent', 'accepted', 'error'];

function sha256(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

function mapDocument(row) {
  if (!row) return null;
  const status = row.fiscal_status;
  let statusLabel = {
    queued: 'En cola',
    sent: 'Enviado a Hacienda',
    accepted: 'Aceptado',
    rejected: row.rejection_origin === 'xsd' ? 'Rechazado en la validación local' : 'Rechazado por Hacienda',
    error: 'Error de comunicación',
  }[status] || status;
  return {
    id: row.id,
    source_kind: row.source_kind,
    source_id: row.source_id,
    parent_document_id: row.parent_document_id,
    document_type: row.document_type,
    document_label: DOCUMENT_LABELS[row.document_type] || row.document_type,
    clave: row.clave,
    consecutive: row.consecutive,
    situation: row.situation,
    fiscal_status: status,
    status_label: statusLabel,
    rejection_origin: row.rejection_origin,
    mh_ind_estado: row.mh_ind_estado,
    mh_message: row.mh_message,
    issued_at: row.issued_at,
    sent_at: row.sent_at,
    accepted_at: row.accepted_at,
    receiver_name: row.receiver_name,
    receiver_email: row.receiver_email,
    total_amount: row.total_amount,
    attempt_count: row.attempt_count,
    gave_up: row.gave_up === true,
    last_error: row.last_error,
    inventory_returned: row.inventory_returned === true,
  };
}

async function readDocument(db, clientId, documentId) {
  const result = await db.query(
    `SELECT id, client_id, source_kind, source_id, parent_document_id, client_request_id,
            document_type, clave, consecutive, consult_clave, situation, fiscal_status,
            rejection_origin, mh_ind_estado, mh_message, issued_at, sent_at, accepted_at,
            receiver_name, receiver_email, total_amount::text AS total_amount,
            xml_unsigned, xml_signed, xml_sha256, payload, attempt_count, next_attempt_at,
            last_error, gave_up, created_at
     FROM fe_documents
     WHERE id = $1 AND client_id = $2`,
    [documentId, clientId]
  );
  return result.rows[0] || null;
}

async function findByRequest(db, clientId, requestId) {
  const result = await db.query(
    `SELECT id FROM fe_documents WHERE client_id = $1 AND client_request_id = $2`,
    [clientId, requestId]
  );
  return result.rows[0]?.id || null;
}

async function nextConsecutive(db, clientId, settings, documentType) {
  const sequential = await db.query(
    `INSERT INTO fe_counters (client_id, establishment_code, terminal_code, document_type, last_number)
     VALUES ($1, $2, $3, $4, 1)
     ON CONFLICT (client_id, establishment_code, terminal_code, document_type)
     DO UPDATE SET last_number = fe_counters.last_number + 1, updated_at = now()
     RETURNING last_number`,
    [clientId, settings.establishment_code, settings.terminal_code, documentType]
  );
  return buildConsecutive({
    establishmentCode: settings.establishment_code,
    terminalCode: settings.terminal_code,
    documentType,
    sequential: sequential.rows[0].last_number,
  });
}

async function allocate(db, clientId, settings, documentType, issuedAt) {
  const consecutive = await nextConsecutive(db, clientId, settings, documentType);
  const clave = buildElectronicKey({
    issuerIdentification: settings.issuer_identification,
    consecutive,
    issuedAt,
    situation: settings.situation,
  });
  return { consecutive, clave };
}

async function insertDocument(db, row) {
  await db.query(
    `INSERT INTO fe_documents (
       id, client_id, source_kind, source_id, parent_document_id, client_request_id,
       document_type, clave, consecutive, consult_clave, situation, fiscal_status,
       issued_at, receiver_name, receiver_email, total_amount, payload, created_by_user_id
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'queued',$12,$13,$14,$15,$16::jsonb,$17
     )`,
    [
      row.id,
      row.clientId,
      row.sourceKind,
      row.sourceId,
      row.parentDocumentId,
      row.clientRequestId,
      row.documentType,
      row.clave,
      row.consecutive,
      row.consultClave,
      row.situation,
      row.issuedAt,
      row.receiverName,
      row.receiverEmail,
      row.totalAmount,
      JSON.stringify(row.payload),
      row.userId,
    ]
  );
}

async function patchDocument(db, clientId, documentId, fields) {
  const sets = [];
  const params = [documentId, clientId];
  for (const [column, value] of Object.entries(fields)) {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  }
  if (!sets.length) return;
  sets.push('updated_at = now()');
  await db.query(
    `UPDATE fe_documents SET ${sets.join(', ')} WHERE id = $1 AND client_id = $2`,
    params
  );
}

function issuerFromSettings(settings) {
  return {
    idType: settings.issuer_id_type,
    identification: settings.issuer_identification,
    name: settings.issuer_name,
    email: settings.issuer_email,
    phone: settings.issuer_phone,
    provinceCode: settings.province_code,
    cantonCode: settings.canton_code,
    districtCode: settings.district_code,
    address: settings.address,
  };
}

async function buildXml(document, settings) {
  const payload = document.payload;
  const units = haciendaUnitCodes();
  if (['05', '06', '07'].includes(document.document_type)) {
    return {
      xml: buildMensajeReceptorXml({ ...payload, consecutive: document.consecutive, issuedAt: document.issued_at }),
      total: Number(payload.invoiceTotal || 0),
    };
  }
  const built = buildComprobanteXml({
    ...payload,
    clave: document.clave,
    consecutive: document.consecutive,
    issuedAt: document.issued_at,
    proveedorSistemas: settings.proveedor_sistemas,
    activityCode: document.document_type === '08'
      ? (payload.activityCode || '')
      : (payload.activityCode || settings.activity_code),
  }, units);
  return { xml: built.xml, total: built.total };
}

async function ensureSigned(db, clientId, document, settings) {
  let current = document;
  if (!current.xml_unsigned) {
    const built = await buildXml(current, settings);
    await validateFeXml(built.xml, { documentType: current.document_type, allowUnsigned: true });
    await patchDocument(db, clientId, current.id, {
      xml_unsigned: built.xml,
      total_amount: built.total,
    });
    current = await readDocument(db, clientId, current.id);
  }
  if (!current.xml_signed) {
    const signed = await signXml(current.xml_unsigned, settings.p12, settings.pin);
    await validateFeXml(signed, { documentType: current.document_type, allowUnsigned: false });
    await patchDocument(db, clientId, current.id, {
      xml_signed: signed,
      xml_sha256: sha256(signed),
    });
    current = await readDocument(db, clientId, current.id);
  }
  return current;
}

function apiParties(document) {
  const payload = document.payload || {};
  if (['05', '06', '07'].includes(document.document_type)) {
    return {
      fecha: xmlDateTimeCostaRica(document.issued_at),
      emisor: {
        idType: payload.supplierIdType || '01',
        identification: payload.supplierIdentification,
      },
      receptor: {
        idType: payload.receiverIdType,
        identification: payload.receiverIdentification,
      },
      consecutivoReceptor: document.consecutive,
    };
  }
  return {
    fecha: xmlDateTimeCostaRica(document.issued_at),
    emisor: {
      idType: payload.issuer.idType,
      identification: payload.issuer.identification,
    },
    receptor: payload.receiver
      ? { idType: payload.receiver.idType, identification: payload.receiver.identification }
      : null,
    consecutivoReceptor: null,
  };
}

async function applyConsult(db, clientId, document, consult) {
  if (!consult.ok) {
    await patchDocument(db, clientId, document.id, {
      fiscal_status: 'sent',
      last_error: consult.text || `HTTP ${consult.status}`,
      next_attempt_at: new Date(Date.now() + 2 * 60 * 1000),
    });
    return;
  }
  const message = readMhBody(consult.body);
  const state = mapMhState(message.ind);
  if (state === 'accepted') {
    await patchDocument(db, clientId, document.id, {
      fiscal_status: 'accepted',
      rejection_origin: null,
      mh_ind_estado: message.ind,
      mh_message: message.detail || 'Aceptado',
      accepted_at: new Date(),
      last_error: null,
      gave_up: false,
    });
    return;
  }
  if (state === 'rejected') {
    await patchDocument(db, clientId, document.id, {
      fiscal_status: 'rejected',
      rejection_origin: 'mh',
      mh_ind_estado: message.ind,
      mh_message: message.detail || 'Rechazado por Hacienda',
      last_error: null,
      gave_up: true,
    });
    return;
  }
  await patchDocument(db, clientId, document.id, {
    fiscal_status: 'sent',
    mh_ind_estado: message.ind || null,
    mh_message: message.detail || 'Hacienda recibió el comprobante y sigue procesándolo.',
    last_error: null,
    next_attempt_at: new Date(Date.now() + 2 * 60 * 1000),
  });
}

async function postSigned(document, settings) {
  const parties = apiParties(document);
  let token = await getAccessToken({
    username: settings.atv_username,
    password: settings.atvPassword,
  });
  let submitted = await submitRecepcion({
    token,
    clave: document.clave,
    fecha: parties.fecha,
    emisor: parties.emisor,
    receptor: parties.receptor,
    signedXml: document.xml_signed,
    consecutivoReceptor: parties.consecutivoReceptor,
  });
  if (submitted.status === 401) {
    clearToken(settings.atv_username);
    token = await getAccessToken({
      username: settings.atv_username,
      password: settings.atvPassword,
      forceRefresh: true,
    });
    submitted = await submitRecepcion({
      token,
      clave: document.clave,
      fecha: parties.fecha,
      emisor: parties.emisor,
      receptor: parties.receptor,
      signedXml: document.xml_signed,
      consecutivoReceptor: parties.consecutivoReceptor,
    });
  }
  return { token, submitted };
}

async function processDocument(clientId, documentId) {
  const settings = await withTenantTransaction(clientId, (db) => loadReady(db, clientId));
  let document = await withTenantTransaction(clientId, (db) => readDocument(db, clientId, documentId));
  if (!document) throw httpError('El comprobante no existe.', 404);
  if (document.fiscal_status === 'accepted' || document.fiscal_status === 'rejected') return mapDocument(document);
  try {
    document = await withTenantTransaction(clientId, (db) => ensureSigned(db, clientId, document, settings));
  } catch (error) {
    await withTenantTransaction(clientId, (db) => patchDocument(db, clientId, documentId, error.code === 'XSD'
      ? {
          fiscal_status: 'rejected',
          rejection_origin: 'xsd',
          mh_message: error.message,
          last_error: error.message,
          gave_up: true,
        }
      : {
          fiscal_status: 'error',
          last_error: error.message,
          mh_message: error.message,
          attempt_count: Number(document.attempt_count || 0) + 1,
          next_attempt_at: new Date(Date.now() + 5 * 60 * 1000),
        }));
    throw error;
  }
  try {
    const { token, submitted } = await postSigned(document, settings);
    const received = submitted.ok || submitted.status === 202 || submitted.status === 200;
    if (!received) {
      const detail = readMhBody(submitted.body).detail || submitted.text || `HTTP ${submitted.status}`;
      await withTenantTransaction(clientId, (db) => patchDocument(db, clientId, documentId, {
        fiscal_status: 'error',
        mh_message: detail.slice(0, 2000),
        last_error: detail.slice(0, 2000),
        attempt_count: Number(document.attempt_count || 0) + 1,
        next_attempt_at: new Date(Date.now() + 2 * 60 * 1000),
      }));
    } else {
      await withTenantTransaction(clientId, (db) => patchDocument(db, clientId, documentId, {
        fiscal_status: 'sent',
        sent_at: new Date(),
        mh_message: 'Hacienda recibió el archivo. La aceptación se confirma en la consulta.',
        last_error: null,
      }));
      const consult = await consultRecepcion({ token, clave: document.consult_clave });
      const fresh = await withTenantTransaction(clientId, (db) => readDocument(db, clientId, documentId));
      await withTenantTransaction(clientId, (db) => applyConsult(db, clientId, fresh, consult));
    }
  } catch (error) {
    if (error.code === 'NETWORK' || error.status === 503) {
      await withTenantTransaction(clientId, (db) => patchDocument(db, clientId, documentId, {
        fiscal_status: 'error',
        last_error: error.message,
        mh_message: error.message,
        attempt_count: Number(document.attempt_count || 0) + 1,
        next_attempt_at: new Date(Date.now() + 2 * 60 * 1000),
      }));
    } else throw error;
  }
  const done = await withTenantTransaction(clientId, (db) => readDocument(db, clientId, documentId));
  if (done.fiscal_status === 'accepted' && settings.email_on_accept && done.receiver_email && done.xml_signed) {
    try {
      const mail = require('./mail.service');
      await mail.sendElectronicInvoiceEmail({
        to: done.receiver_email,
        documentLabel: require('../fe/catalogs').DOCUMENT_LABELS[done.document_type] || 'Comprobante electrónico',
        clave: done.clave,
        consecutive: done.consecutive,
        total: done.total_amount,
        xml: done.xml_signed,
      });
    } catch (error) {
      console.error('[fe] No se pudo enviar el correo del comprobante', error.message);
    }
  }
  if (done.fiscal_status === 'accepted' && !done.pdf) {
    try {
      const pdf = await buildFePdf(done);
      await withTenantTransaction(clientId, (db) => patchDocument(db, clientId, documentId, { pdf }));
    } catch (error) {
      console.error('[fe] No se pudo guardar el PDF', error.message);
    }
  }
  return mapDocument(done);
}

async function consultDocument(clientId, documentId) {
  const settings = await withTenantTransaction(clientId, (db) => loadReady(db, clientId));
  const document = await withTenantTransaction(clientId, (db) => readDocument(db, clientId, documentId));
  if (!document) throw httpError('El comprobante no existe.', 404);
  if (!document.xml_signed) return processDocument(clientId, documentId);
  const token = await getAccessToken({
    username: settings.atv_username,
    password: settings.atvPassword,
  });
  const consult = await consultRecepcion({ token, clave: document.consult_clave });
  await withTenantTransaction(clientId, (db) => applyConsult(db, clientId, document, consult));
  const fresh = await withTenantTransaction(clientId, (db) => readDocument(db, clientId, documentId));
  if (fresh.fiscal_status === 'accepted' && document.fiscal_status !== 'accepted' && settings.email_on_accept && fresh.receiver_email && fresh.xml_signed) {
    try {
      const mail = require('./mail.service');
      await mail.sendElectronicInvoiceEmail({
        to: fresh.receiver_email,
        documentLabel: require('../fe/catalogs').DOCUMENT_LABELS[fresh.document_type] || 'Comprobante electrónico',
        clave: fresh.clave,
        consecutive: fresh.consecutive,
        total: fresh.total_amount,
        xml: fresh.xml_signed,
      });
    } catch (error) {
      console.error('[fe] No se pudo enviar el correo del comprobante', error.message);
    }
  }
  return mapDocument(fresh);
}

async function retryDueDocuments() {
  const due = await platformPool.query(
    `SELECT id, client_id
     FROM fe_documents
     WHERE fiscal_status IN ('queued', 'sent', 'error')
       AND gave_up = false
       AND (next_attempt_at IS NULL OR next_attempt_at <= now())
     ORDER BY next_attempt_at NULLS FIRST
     LIMIT 20`
  );
  for (const row of due.rows) {
    try {
      const document = await withTenantTransaction(row.client_id, (db) => readDocument(db, row.client_id, row.id));
      if (!document || !OPEN_STATUSES.includes(document.fiscal_status) || document.fiscal_status === 'accepted') continue;
      if (Number(document.attempt_count) >= 12) {
        await withTenantTransaction(row.client_id, (db) => patchDocument(db, row.client_id, row.id, { gave_up: true }));
        continue;
      }
      if (document.xml_signed && document.fiscal_status !== 'queued') {
        await consultDocument(row.client_id, row.id);
      } else {
        await processDocument(row.client_id, row.id);
      }
    } catch (error) {
      console.error('[fe] Reintento sin clave nueva', error.message);
    }
  }
}

async function documentFile(clientId, documentId, kind) {
  const document = await withTenantTransaction(clientId, (db) => readDocument(db, clientId, documentId));
  if (!document) throw httpError('El comprobante no existe.', 404);
  if (kind === 'xml') {
    const xml = document.xml_signed || document.xml_unsigned;
    if (!xml) throw httpError('Este comprobante todavía no tiene XML.', 404);
    return { body: xml, type: 'application/xml; charset=utf-8', filename: `${document.clave}.xml` };
  }
  let pdf = document.pdf;
  if (!pdf) {
    pdf = await buildFePdf(document);
    await withTenantTransaction(clientId, (db) => patchDocument(db, clientId, documentId, { pdf }));
  }
  return { body: pdf, type: 'application/pdf', filename: `${document.clave}.pdf` };
}

module.exports = {
  mapDocument,
  readDocument,
  findByRequest,
  allocate,
  nextConsecutive,
  insertDocument,
  patchDocument,
  issuerFromSettings,
  processDocument,
  consultDocument,
  retryDueDocuments,
  documentFile,
  OPEN_STATUSES,
};
