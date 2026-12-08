'use strict';

const crypto = require('crypto');
const { withTenantTransaction } = require('../db/tenantTxn');
const { httpError } = require('../fe/consecutive');
const { computeLine } = require('../fe/xml');
const { haciendaUnitCodes } = require('../fe/xsd');
const {
  SALE_CONDITIONS,
  PAYMENT_METHODS,
  CREDIT_CONDITIONS,
  REFERENCE_CODES,
  pad2,
  hasCode,
} = require('../fe/catalogs');
const { loadReady } = require('./fe-settings.service');
const fiscalCatalog = require('./fiscal-catalog.service');
const { returnCreditedFruit } = require('./fruit-credit-return.service');
const {
  mapDocument,
  readDocument,
  findByRequest,
  allocate,
  insertDocument,
  issuerFromSettings,
  processDocument,
} = require('./fe-pipeline.service');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SALE_TYPES = new Set(['01', '04']);

function assertUuid(value, message) {
  if (!UUID.test(String(value || ''))) throw httpError(message, 400);
}

function choice(code, list, label) {
  const normalized = pad2(code);
  if (!list.some((item) => item.code === normalized)) throw httpError(`Seleccione ${label}.`, 400);
  return normalized;
}

async function loadSale(db, clientId, saleId) {
  const header = await db.query(
    `SELECT s.id, s.voided_at, s.charges_iva, s.customer_name, s.sale_number,
            c.name, c.id_type, c.identification, c.email, c.phone, c.mobile,
            c.exact_address, c.economic_activity_code, c.use_customer_billing_data,
            p.official_code AS province_code, ca.official_code AS canton_code,
            d.official_code AS district_code,
            b.name AS billing_name, b.id_type AS billing_id_type,
            b.identification AS billing_identification, b.email AS billing_email,
            b.phone AS billing_phone, b.exact_address AS billing_address,
            bp.official_code AS billing_province_code, bc.official_code AS billing_canton_code,
            bd.official_code AS billing_district_code
     FROM fruit_sales s
     JOIN customers c ON c.id = s.customer_id AND c.client_id = s.client_id
     LEFT JOIN provinces p ON p.id = c.province_id
     LEFT JOIN cantons ca ON ca.id = c.canton_id
     LEFT JOIN districts d ON d.id = c.district_id
     LEFT JOIN customer_billing_profiles b
       ON b.customer_id = c.id AND b.client_id = c.client_id AND b.is_current = true
     LEFT JOIN provinces bp ON bp.id = b.province_id
     LEFT JOIN cantons bc ON bc.id = b.canton_id
     LEFT JOIN districts bd ON bd.id = b.district_id
     WHERE s.id = $1 AND s.client_id = $2`,
    [saleId, clientId]
  );
  if (!header.rows[0]) throw httpError('La venta no existe.', 404);
  const lines = await db.query(
    `SELECT l.id, l.description,
            public.fruit_sale_line_billable_kg(l.client_id, l.id)::text AS kilos,
            l.price_per_kg::text AS price_per_kg,
            p.name AS product_name, p.unit_of_measure, p.tax_scope,
            cab.category_9_code AS cabys_code,
            t.percentage::text AS tax_percentage, t.code_hacienda AS tax_code,
            COALESCE(NULLIF(btrim(cc.name), ''), NULLIF(btrim(pk.caliber_name), ''), l.description) AS sale_name,
            COALESCE(NULLIF(btrim(pk.cabys_code), ''), NULLIF(btrim(cc.cabys_code), '')) AS sale_cabys,
            sale_cab.tax_code AS sale_tax_code
     FROM fruit_sale_lines l
     JOIN fruit_sales s ON s.id = l.sale_id AND s.client_id = l.client_id
     LEFT JOIN fruit_pick_list_packs pk ON pk.id = l.pack_id AND pk.client_id = l.client_id
     LEFT JOIN fruit_pick_list_lines pl ON pl.id = l.pick_line_id AND pl.client_id = l.client_id
     LEFT JOIN customer_calibers cc
       ON cc.client_id = l.client_id
      AND cc.customer_id = s.customer_id
      AND (
        cc.id = pk.customer_caliber_id
        OR (
          pk.customer_caliber_id IS NULL
          AND lower(btrim(cc.name)) = lower(btrim(COALESCE(pk.caliber_name, l.description)))
        )
      )
     LEFT JOIN LATERAL (
       SELECT tax_code
       FROM cabys
       WHERE is_active = true
         AND category_9_code = COALESCE(NULLIF(btrim(pk.cabys_code), ''), NULLIF(btrim(cc.cabys_code), ''))
       LIMIT 1
     ) sale_cab ON true
     LEFT JOIN calibers cal ON cal.id = COALESCE(pk.caliber_id, pl.caliber_id) AND cal.client_id = l.client_id
     LEFT JOIN products p ON p.id = cal.product_id AND p.client_id = l.client_id
     LEFT JOIN cabys cab ON cab.id = p.cabys_id
     LEFT JOIN taxes t ON t.id = p.tax_id
     WHERE l.sale_id = $1 AND l.client_id = $2
     ORDER BY l.sort_order, l.description`,
    [saleId, clientId]
  );
  const quoted = [];
  for (const row of lines.rows) {
    quoted.push(await lineFromCustomerCaliber(row));
  }
  return { sale: header.rows[0], lines: quoted };
}

async function lineFromCustomerCaliber(row) {
  const saleCabys = String(row.sale_cabys || '').replace(/\D/g, '');
  if (!/^\d{13}$/.test(saleCabys)) return row;
  const name = row.sale_name || row.description;
  if (!row.sale_tax_code) {
    return {
      ...row,
      product_name: name,
      unit_of_measure: 'kg',
      tax_scope: 'sales',
      cabys_code: saleCabys,
      quote_error: `El CABYS ${saleCabys} de ${name} no está en el catálogo.`,
    };
  }
  try {
    const tax = await fiscalCatalog.resolveTaxCode(row.sale_tax_code);
    return {
      ...row,
      product_name: name,
      unit_of_measure: 'kg',
      tax_scope: 'sales',
      cabys_code: saleCabys,
      tax_percentage: tax.percentage,
      tax_code: tax.code_hacienda,
    };
  } catch (error) {
    return {
      ...row,
      product_name: name,
      unit_of_measure: 'kg',
      tax_scope: 'sales',
      cabys_code: saleCabys,
      quote_error: error.message,
    };
  }
}

function receiverFromSale(sale) {
  const billing = sale.use_customer_billing_data === false && sale.billing_name;
  const idType = billing ? sale.billing_id_type : sale.id_type;
  return {
    name: billing ? sale.billing_name : sale.name,
    idType: idType === 'juridica' ? '02' : '01',
    identification: billing ? sale.billing_identification : sale.identification,
    email: billing ? sale.billing_email : sale.email,
    phone: billing ? sale.billing_phone : (sale.mobile || sale.phone),
    provinceCode: billing ? sale.billing_province_code : sale.province_code,
    cantonCode: billing ? sale.billing_canton_code : sale.canton_code,
    districtCode: billing ? sale.billing_district_code : sale.district_code,
    address: billing ? sale.billing_address : sale.exact_address,
    activityCode: billing ? '' : sale.economic_activity_code,
  };
}

function quoteLines(rows) {
  const units = haciendaUnitCodes();
  const blockers = [];
  const lines = [];
  rows.forEach((row, index) => {
    const quantity = Number(row.kilos);
    if (!(quantity > 0)) return;
    if (row.quote_error) {
      blockers.push(`La línea ${index + 1}: ${row.quote_error}`);
      return;
    }
    if (!row.product_name) {
      blockers.push(`La línea ${index + 1} no tiene producto.`);
      return;
    }
    if (!['sales', 'both'].includes(row.tax_scope) || !row.cabys_code) {
      blockers.push(`${row.product_name} no tiene CABYS de venta. Asígnelo en Productos.`);
      return;
    }
    try {
      const computed = computeLine({
        quantity: row.kilos,
        unitPrice: row.price_per_kg,
        unit: row.unit_of_measure,
        description: row.description,
        cabysCode: row.cabys_code,
        taxPercentage: row.tax_percentage,
        taxTariffCode: row.tax_code,
      }, units);
      lines.push({
        ...computed,
        taxPercentage: computed.taxRate,
        source_description: row.description,
      });
    } catch (error) {
      blockers.push(error.message);
    }
  });
  const subtotal = lines.reduce((sum, line) => sum + line.subtotal, 0);
  const tax = lines.reduce((sum, line) => sum + line.tax, 0);
  return {
    lines,
    blockers,
    subtotal: subtotal.toFixed(5),
    tax: tax.toFixed(5),
    total: (subtotal + tax).toFixed(5),
  };
}

async function listSaleDocuments(db, clientId, saleId) {
  const result = await db.query(
    `SELECT id, source_kind, source_id, parent_document_id, document_type, clave, consecutive,
            situation, fiscal_status, rejection_origin, mh_ind_estado, mh_message, issued_at,
            sent_at, accepted_at, receiver_name, receiver_email, total_amount::text AS total_amount,
            attempt_count, gave_up, last_error,
            EXISTS (
              SELECT 1
              FROM fruit_credit_returns r
              WHERE r.client_id = fe_documents.client_id
                AND r.document_id = fe_documents.id
            ) AS inventory_returned
     FROM fe_documents
     WHERE client_id = $1
       AND (
         (source_kind = 'fruit_sale' AND source_id = $2)
         OR parent_document_id IN (
           SELECT id FROM fe_documents
           WHERE client_id = $1 AND source_kind = 'fruit_sale' AND source_id = $2
         )
       )
     ORDER BY created_at`,
    [clientId, saleId]
  );
  return result.rows.map(mapDocument);
}

async function getSaleFe(clientId, saleId) {
  assertUuid(saleId, 'La venta no es válida.');
  return withTenantTransaction(clientId, async (db) => {
    const loaded = await loadSale(db, clientId, saleId);
    const quote = quoteLines(loaded.lines);
    const receiver = receiverFromSale(loaded.sale);
    const invoiceBlockers = [];
    if (!receiver.identification) invoiceBlockers.push('El cliente no tiene identificación para la factura.');
    if (!receiver.email) invoiceBlockers.push('El cliente no tiene correo para la factura.');
    if (!receiver.provinceCode || !receiver.cantonCode || !receiver.districtCode || !receiver.address) {
      invoiceBlockers.push('El cliente no tiene provincia, cantón, distrito y señas para la factura.');
    }
    return {
      sale_number: loaded.sale.sale_number,
      voided: loaded.sale.voided_at != null,
      customer_name: loaded.sale.customer_name,
      lines: quote.lines,
      subtotal: quote.subtotal,
      tax: quote.tax,
      total: quote.total,
      blockers: quote.blockers,
      invoice_blockers: invoiceBlockers,
      documents: await listSaleDocuments(db, clientId, saleId),
    };
  });
}

function paymentPayload(body) {
  const saleCondition = choice(body.sale_condition ?? body.saleCondition, SALE_CONDITIONS, 'la condición de venta');
  const paymentCode = choice(body.payment_code ?? body.paymentCode, PAYMENT_METHODS, 'el medio de pago');
  return {
    saleCondition,
    saleConditionOther: body.sale_condition_other ?? body.saleConditionOther,
    creditTermDays: body.credit_term_days ?? body.creditTermDays,
    paymentCode,
    paymentOther: body.payment_other ?? body.paymentOther,
  };
}

async function emitSale(clientId, userId, saleId, body) {
  assertUuid(saleId, 'La venta no es válida.');
  const requestId = String(body.client_request_id ?? body.clientRequestId ?? '');
  assertUuid(requestId, 'Falta el identificador de la emisión.');
  const documentType = String(body.document_type ?? body.documentType ?? '');
  if (!SALE_TYPES.has(documentType)) throw httpError('Elija factura 01 o tiquete electrónico 04.', 400);
  const payment = paymentPayload(body);
  if (CREDIT_CONDITIONS.has(payment.saleCondition)) {
    const days = Number(payment.creditTermDays);
    if (!Number.isInteger(days) || days < 0) throw httpError('Indique el plazo de crédito en días.', 400);
    payment.creditTermDays = days;
  }

  const prepared = await withTenantTransaction(clientId, async (db) => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('fe-sale-doc'), hashtext($1))`, [`${clientId}:${saleId}`]);
    const existingId = await findByRequest(db, clientId, requestId);
    if (existingId) return { existingId };
    const open = await db.query(
      `SELECT id FROM fe_documents
       WHERE client_id = $1 AND source_kind = 'fruit_sale' AND source_id = $2
         AND document_type IN ('01', '04')
         AND fiscal_status IN ('queued', 'sent', 'accepted', 'error')
       LIMIT 1`,
      [clientId, saleId]
    );
    if (open.rows[0]) return { existingId: open.rows[0].id };
    const settings = await loadReady(db, clientId);
    const loaded = await loadSale(db, clientId, saleId);
    if (loaded.sale.voided_at) throw httpError('La venta está anulada. El tiquete anulado no emite un comprobante de Hacienda.', 400);
    if (loaded.sale.charges_iva === false) {
      throw httpError('Este cliente no requiere factura electrónica. La venta queda solo en el tiquete.', 400);
    }
    const quote = quoteLines(loaded.lines);
    if (quote.blockers.length) throw httpError(quote.blockers[0], 400);
    const receiver = documentType === '01' ? receiverFromSale(loaded.sale) : null;
    if (receiver) {
      if (!receiver.identification) throw httpError('El cliente no tiene identificación para la factura.', 400);
      if (!receiver.email) throw httpError('El cliente no tiene correo para la factura.', 400);
      if (!receiver.provinceCode || !receiver.cantonCode || !receiver.districtCode || !receiver.address) {
        throw httpError('El cliente no tiene provincia, cantón, distrito y señas para la factura.', 400);
      }
    }
    const rejected = await db.query(
      `SELECT document_type, clave, issued_at, rejection_origin
       FROM fe_documents
       WHERE client_id = $1 AND source_kind = 'fruit_sale' AND source_id = $2
         AND document_type IN ('01', '04') AND fiscal_status = 'rejected'
       ORDER BY created_at DESC
       LIMIT 1`,
      [clientId, saleId]
    );
    const previous = rejected.rows[0];
    const reference = previous?.rejection_origin === 'mh'
      ? {
          documentType: previous.document_type,
          number: previous.clave,
          issuedAt: previous.issued_at,
          code: '16',
          reason: 'Sustituye comprobante electrónico rechazado por Hacienda',
        }
      : null;
    const issuedAt = new Date();
    const numbers = await allocate(db, clientId, settings, documentType, issuedAt);
    const id = crypto.randomUUID();
    const payload = {
      documentType,
      issuer: issuerFromSettings(settings),
      receiver,
      receiverActivityCode: receiver?.activityCode || '',
      activityCode: settings.activity_code,
      ...payment,
      lines: quote.lines.map((line) => ({
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        unit: line.unit,
        description: line.description,
        cabysCode: line.cabysCode,
        taxPercentage: line.taxRate,
        taxTariffCode: line.taxTariffCode,
      })),
      reference,
      currency: 'CRC',
    };
    await insertDocument(db, {
      id,
      clientId,
      sourceKind: 'fruit_sale',
      sourceId: saleId,
      parentDocumentId: null,
      clientRequestId: requestId,
      documentType,
      clave: numbers.clave,
      consecutive: numbers.consecutive,
      consultClave: numbers.clave,
      situation: settings.situation,
      issuedAt,
      receiverName: receiver?.name || null,
      receiverEmail: receiver?.email || null,
      totalAmount: quote.total,
      payload,
      userId,
    });
    return { id };
  });

  const documentId = prepared.existingId || prepared.id;
  return processDocument(clientId, documentId);
}

async function emitAdjustment(clientId, userId, parentId, body, documentType) {
  assertUuid(parentId, 'El comprobante de referencia no es válido.');
  const requestId = String(body.client_request_id ?? body.clientRequestId ?? '');
  assertUuid(requestId, 'Falta el identificador de la emisión.');
  const code = pad2(body.reference_code ?? body.referenceCode);
  if (!hasCode(REFERENCE_CODES, code) || code === '16') {
    throw httpError('Seleccione el código de referencia de la nota. El 16 solo sustituye un rechazado.', 400);
  }
  const reason = String(body.reason || '').trim();
  if (reason.length < 3 || reason.length > 180) throw httpError('La razón debe tener entre 3 y 180 caracteres.', 400);
  const payment = paymentPayload(body);

  const prepared = await withTenantTransaction(clientId, async (db) => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('fe-note'), hashtext($1))`, [`${clientId}:${parentId}:${requestId}`]);
    const existingId = await findByRequest(db, clientId, requestId);
    if (existingId) return { existingId };
    const settings = await loadReady(db, clientId);
    const parent = await readDocument(db, clientId, parentId);
    if (!parent || parent.source_kind !== 'fruit_sale') throw httpError('La nota solo referencia un comprobante de esta venta.', 404);
    if (!['01', '04'].includes(parent.document_type)) throw httpError('La nota referencia una factura o un tiquete de Hacienda.', 400);
    if (parent.fiscal_status !== 'accepted') throw httpError('La nota solo se emite sobre un comprobante aceptado por Hacienda.', 400);
    const sourceLines = parent.payload.lines || [];
    const requested = Array.isArray(body.lines) ? body.lines : [];
    const returnToInventory = documentType === '03' && (
      body.return_to_inventory === true || body.returnToInventory === true
    );
    const credited = sourceLines.map((line, index) => {
      const match = requested.find((item) => Number(item.index) === index);
      const quantity = match ? Number(match.quantity) : (documentType === '03' ? Number(line.quantity) : 0);
      if (documentType === '03' && Number(quantity) - Number(line.quantity) > 0.0001) {
        throw httpError(`La nota de crédito no puede superar los kilos de la línea ${index + 1}.`, 400);
      }
      return { index, line: { ...line, quantity } };
    }).filter((item) => Number(item.line.quantity) > 0);
    const lines = credited.map((item) => item.line);
    if (!lines.length) throw httpError('Indique la cantidad de al menos una línea.', 400);
    const issuedAt = new Date();
    const numbers = await allocate(db, clientId, settings, documentType, issuedAt);
    const id = crypto.randomUUID();
    const payload = {
      ...parent.payload,
      documentType,
      lines,
      saleCondition: payment.saleCondition,
      saleConditionOther: payment.saleConditionOther,
      creditTermDays: payment.creditTermDays,
      paymentCode: payment.paymentCode,
      paymentOther: payment.paymentOther,
      reference: {
        documentType: parent.document_type,
        number: parent.clave,
        issuedAt: parent.issued_at,
        code,
        reason,
      },
    };
    await insertDocument(db, {
      id,
      clientId,
      sourceKind: 'fruit_sale',
      sourceId: parent.source_id,
      parentDocumentId: parent.id,
      clientRequestId: requestId,
      documentType,
      clave: numbers.clave,
      consecutive: numbers.consecutive,
      consultClave: numbers.clave,
      situation: settings.situation,
      issuedAt,
      receiverName: parent.receiver_name,
      receiverEmail: parent.receiver_email,
      totalAmount: 0,
      payload,
      userId,
    });
    if (returnToInventory) {
      await returnCreditedFruit(db, {
        clientId,
        userId,
        documentId: id,
        saleId: parent.source_id,
        credits: credited.map((item) => ({
          index: item.index,
          quantity: item.line.quantity,
          description: item.line.description,
        })),
      });
    }
    return { id };
  });
  return processDocument(clientId, prepared.existingId || prepared.id);
}

module.exports = {
  getSaleFe,
  emitSale,
  emitAdjustment,
};
