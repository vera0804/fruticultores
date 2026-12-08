'use strict';

const crypto = require('crypto');
const { XMLParser } = require('fast-xml-parser');
const { withTenantTransaction } = require('../db/tenantTxn');
const { httpError, digitsOnly, xmlDateTimeCostaRica } = require('../fe/consecutive');
const { activityCode, computeLine, round5 } = require('../fe/xml');
const { haciendaUnitCodes } = require('../fe/xsd');
const {
  SALE_CONDITIONS,
  PAYMENT_METHODS,
  TAX_CONDITIONS,
  REFERENCE_DOCUMENT_TYPES,
  ID_TYPES,
  pad2,
  hasCode,
} = require('../fe/catalogs');
const { getSettings, loadReady } = require('./fe-settings.service');
const {
  mapDocument,
  findByRequest,
  allocate,
  nextConsecutive,
  insertDocument,
  issuerFromSettings,
  processDocument,
} = require('./fe-pipeline.service');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MESSAGE_TYPES = { 1: '05', 2: '06', 3: '07' };

function assertUuid(value, message) {
  if (!UUID.test(String(value || ''))) throw httpError(message, 400);
}

function one(value) {
  return Array.isArray(value) ? value[0] : value;
}

function text(value) {
  if (value == null) return '';
  if (typeof value === 'object') return text(value['#text']);
  return String(value).trim();
}

function businessDays(from) {
  const start = new Date(`${String(from).slice(0, 10)}T00:00:00Z`);
  const end = new Date();
  if (Number.isNaN(start.getTime())) return null;
  let count = 0;
  for (let day = new Date(start); day < end; day.setUTCDate(day.getUTCDate() + 1)) {
    const week = day.getUTCDay();
    if (week !== 0 && week !== 6) count += 1;
  }
  return count;
}

function parseSupplierXml(xml) {
  const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false });
  let doc;
  try {
    doc = parser.parse(String(xml || ''));
  } catch {
    throw httpError('El archivo no es un XML legible.', 400);
  }
  const root = doc.FacturaElectronica || doc.NotaDebitoElectronica || doc.NotaCreditoElectronica;
  if (!root) throw httpError('El XML debe ser una factura, una nota de débito o una nota de crédito.', 400);
  const clave = text(root.Clave);
  if (!/^[0-9A-Za-z]{50}$/.test(clave)) throw httpError('El XML no trae una clave de 50 caracteres.', 400);
  const docType = clave.slice(29, 31);
  if (!['01', '02', '03'].includes(docType)) {
    throw httpError(
      docType === '04'
        ? 'El tiquete electrónico no lleva mensaje receptor.'
        : 'Ese tipo de comprobante no admite mensaje receptor.',
      400
    );
  }
  const emisor = one(root.Emisor) || {};
  const receptor = one(root.Receptor) || {};
  const emisorId = one(emisor.Identificacion) || {};
  const receptorId = one(receptor.Identificacion) || {};
  const resumen = one(root.ResumenFactura) || {};
  return {
    clave,
    docType,
    supplierName: text(emisor.Nombre),
    supplierIdentification: text(emisorId.Numero),
    supplierIdType: text(emisorId.Tipo) || '01',
    receiverIdentification: digitsOnly(text(receptorId.Numero)),
    fechaEmision: text(root.FechaEmision),
    totalTax: round5(text(resumen.TotalImpuesto) || 0),
    invoiceTotal: round5(text(resumen.TotalComprobante) || 0),
    businessDays: businessDays(text(root.FechaEmision)),
  };
}

function taxSplit({ messageCode, taxCondition, creditableTax, totalTax }) {
  if (messageCode === 3 || !(Number(totalTax) > 0)) {
    return { taxCondition: null, creditableTax: null, expenseTax: null };
  }
  const condition = pad2(taxCondition);
  if (!TAX_CONDITIONS.some((item) => item.code === condition)) {
    throw httpError('Seleccione la condición del IVA de la compra.', 400);
  }
  const total = round5(totalTax);
  if (condition === '01' || condition === '03') return { taxCondition: condition, creditableTax: total, expenseTax: 0 };
  if (condition === '04') return { taxCondition: condition, creditableTax: 0, expenseTax: total };
  if (condition === '05') return { taxCondition: condition, creditableTax: null, expenseTax: null };
  const credit = round5(creditableTax);
  if (!(credit > 0) || credit >= total) {
    throw httpError(`El IVA a acreditar debe ser mayor que 0 y menor que ${total.toFixed(5)}.`, 400);
  }
  return { taxCondition: condition, creditableTax: credit, expenseTax: round5(total - credit) };
}

async function listPurchases(clientId) {
  return withTenantTransaction(clientId, async (db) => {
    const result = await db.query(
      `SELECT id, source_kind, source_id, parent_document_id, document_type, clave, consecutive,
              situation, fiscal_status, rejection_origin, mh_ind_estado, mh_message, issued_at,
              sent_at, accepted_at, receiver_name, receiver_email, total_amount::text AS total_amount,
              attempt_count, gave_up, last_error, payload
       FROM fe_documents
       WHERE client_id = $1 AND source_kind = 'purchase'
       ORDER BY created_at DESC
       LIMIT 100`,
      [clientId]
    );
    return result.rows.map((row) => ({
      ...mapDocument(row),
      supplier_name: row.payload?.supplierName || row.payload?.issuer?.name || null,
    }));
  });
}

async function previewReceptor(clientId, xml) {
  const parsed = parseSupplierXml(xml);
  const settings = await getSettings(clientId);
  const ours = digitsOnly(settings.issuer_identification);
  if (ours && parsed.receiverIdentification !== ours) {
    throw httpError('Ese comprobante no está a nombre de la identificación configurada de la Asociación.', 400);
  }
  return {
    ...parsed,
    matches_association: Boolean(ours),
    deadline_note: 'El plazo de confirmación se cuenta en días hábiles, sin feriados. Confírmelo con el contador; el sistema no bloquea por esa cuenta.',
  };
}

async function emitReceptor(clientId, userId, body) {
  const requestId = String(body.client_request_id ?? body.clientRequestId ?? '');
  assertUuid(requestId, 'Falta el identificador de la emisión.');
  const messageCode = Number(body.message_code ?? body.messageCode);
  const documentType = MESSAGE_TYPES[messageCode];
  if (!documentType) throw httpError('Elija aceptación total, parcial o rechazo.', 400);
  const parsed = await previewReceptor(clientId, body.xml);
  const split = taxSplit({
    messageCode,
    taxCondition: body.tax_condition ?? body.taxCondition,
    creditableTax: body.creditable_tax ?? body.creditableTax,
    totalTax: parsed.totalTax,
  });
  const prepared = await withTenantTransaction(clientId, async (db) => {
    const existingId = await findByRequest(db, clientId, requestId);
    if (existingId) return { existingId };
    const open = await db.query(
      `SELECT id FROM fe_documents
       WHERE client_id = $1 AND source_kind = 'purchase' AND clave = $2
         AND fiscal_status IN ('queued', 'sent', 'accepted', 'error')
       LIMIT 1`,
      [clientId, parsed.clave]
    );
    if (open.rows[0]) return { existingId: open.rows[0].id };
    const settings = await loadReady(db, clientId);
    if (digitsOnly(settings.issuer_identification) !== parsed.receiverIdentification) {
      throw httpError('Ese comprobante no está a nombre de la identificación configurada de la Asociación.', 400);
    }
    const issuedAt = new Date();
    const consecutive = await nextConsecutive(db, clientId, settings, documentType);
    const id = crypto.randomUUID();
    const payload = {
      supplierClave: parsed.clave,
      supplierIdentification: parsed.supplierIdentification,
      supplierIdType: parsed.supplierIdType,
      supplierName: parsed.supplierName,
      receiverIdentification: digitsOnly(settings.issuer_identification),
      receiverIdType: settings.issuer_id_type,
      messageCode,
      detail: body.detail,
      totalTax: parsed.totalTax,
      invoiceTotal: parsed.invoiceTotal,
      activityCode: settings.activity_code,
      ...split,
    };
    await insertDocument(db, {
      id,
      clientId,
      sourceKind: 'purchase',
      sourceId: id,
      parentDocumentId: null,
      clientRequestId: requestId,
      documentType,
      clave: parsed.clave,
      consecutive,
      consultClave: `${parsed.clave}-${consecutive}`,
      situation: settings.situation,
      issuedAt,
      receiverName: settings.issuer_name,
      receiverEmail: settings.issuer_email,
      totalAmount: parsed.invoiceTotal,
      payload,
      userId,
    });
    return { id };
  });
  return processDocument(clientId, prepared.existingId || prepared.id);
}

async function listSelectionPurchases(clientId) {
  return withTenantTransaction(clientId, async (db) => {
    const receipts = await db.query(
      `SELECT r.id,
              r.receipt_number,
              r.lot_number,
              r.received_on::text AS received_on,
              r.fruit_name,
              r.associate_id,
              r.associate_name,
              r.associate_id_number,
              r.subtotal::text AS subtotal,
              r.iva::text AS iva,
              r.total::text AS total
       FROM fruit_selection_receipts r
       WHERE r.client_id = $1
         AND r.voided_at IS NULL
       ORDER BY r.received_on DESC, r.receipt_number DESC
       LIMIT 100`,
      [clientId]
    );
    if (!receipts.rows.length) return [];
    const receiptIds = receipts.rows.map((row) => row.id);
    const associateIds = [...new Set(receipts.rows.map((row) => row.associate_id))];
    const lines = await db.query(
      `SELECT l.receipt_id,
              l.caliber_name,
              l.kilos::text AS kilos,
              l.price_per_kg::text AS price_per_kg,
              l.sort_order,
              c.product_id,
              p.name AS product_name,
              p.code AS product_code,
              p.tax_scope,
              cab.category_9_code AS cabys_code
       FROM fruit_selection_receipt_lines l
       JOIN calibers c ON c.id = l.caliber_id AND c.client_id = l.client_id
       LEFT JOIN products p ON p.id = c.product_id AND p.client_id = l.client_id
       LEFT JOIN cabys cab ON cab.id = p.cabys_id
       WHERE l.client_id = $1
         AND l.receipt_id = ANY($2::uuid[])
       ORDER BY l.sort_order, l.caliber_name`,
      [clientId, receiptIds]
    );
    const people = await db.query(
      `SELECT a.id,
              a.person_type,
              a.full_name,
              a.legal_name,
              NULLIF(btrim(a.associate_number), '') AS associate_number,
              a.national_id,
              a.legal_id,
              a.email,
              a.phone,
              a.economic_activity_code,
              a.economic_activity_name,
              f.province_id,
              f.canton_id,
              f.district_id,
              f.other_signs
       FROM associates a
       LEFT JOIN LATERAL (
         SELECT province_id, canton_id, district_id, other_signs
         FROM associate_farms
         WHERE associate_id = a.id
           AND client_id = a.client_id
         ORDER BY (district_id IS NULL), created_at
         LIMIT 1
       ) f ON true
       WHERE a.client_id = $1
         AND a.id = ANY($2::uuid[])`,
      [clientId, associateIds]
    );
    const linesByReceipt = new Map();
    lines.rows.forEach((line) => {
      const list = linesByReceipt.get(line.receipt_id) || [];
      list.push({
        caliber_name: line.caliber_name,
        kilos: line.kilos,
        price_per_kg: line.price_per_kg,
        product_id: line.product_id,
        product_name: line.product_name,
        product_code: line.product_code || '',
        purchase_ready: ['purchases', 'both'].includes(line.tax_scope) && Boolean(line.cabys_code),
      });
      linesByReceipt.set(line.receipt_id, list);
    });
    const peopleById = new Map(people.rows.map((row) => [row.id, row]));
    return receipts.rows.map((row) => {
      const person = peopleById.get(row.associate_id);
      const legal = person?.person_type === 'juridico';
      return {
        id: row.id,
        receipt_number: row.receipt_number,
        lot_number: row.lot_number,
        received_on: row.received_on,
        fruit_name: row.fruit_name,
        associate_name: row.associate_name,
        associate_number: person?.associate_number || null,
        subtotal: row.subtotal,
        iva: row.iva,
        total: row.total,
        supplier: {
          person_type: person?.person_type || 'fisico',
          name: (legal ? person?.legal_name : person?.full_name) || row.associate_name,
          identification: (legal ? person?.legal_id : person?.national_id) || row.associate_id_number || '',
          email: person?.email || '',
          phone: person?.phone || '',
          province_id: person?.province_id || null,
          canton_id: person?.canton_id || null,
          district_id: person?.district_id || null,
          address: person?.other_signs || '',
          economic_activity_code: person?.economic_activity_code || '',
          economic_activity_name: person?.economic_activity_name || '',
        },
        lines: linesByReceipt.get(row.id) || [],
      };
    });
  });
}

async function emitFec(clientId, userId, body) {
  const requestId = String(body.client_request_id ?? body.clientRequestId ?? '');
  assertUuid(requestId, 'Falta el identificador de la emisión.');
  const supplier = body.supplier || {};
  const idType = pad2(supplier.id_type ?? supplier.idType);
  if (!ID_TYPES.some((item) => item.code === idType)) throw httpError('Seleccione el tipo de identificación del proveedor.', 400);
  const referenceType = pad2(body.reference_type ?? body.referenceType);
  if (!hasCode(REFERENCE_DOCUMENT_TYPES, referenceType)) throw httpError('Seleccione el tipo de documento de respaldo.', 400);
  const saleCondition = pad2(body.sale_condition ?? body.saleCondition);
  const paymentCode = pad2(body.payment_code ?? body.paymentCode);
  if (!SALE_CONDITIONS.some((item) => item.code === saleCondition)) throw httpError('Seleccione la condición de venta.', 400);
  if (!PAYMENT_METHODS.some((item) => item.code === paymentCode)) throw httpError('Seleccione el medio de pago.', 400);
  const emitterActivity = activityCode(body.activity_code ?? body.activityCode);
  if (emitterActivity.length !== 6) {
    throw httpError('Indique la actividad económica del asociado, por ejemplo 0122.9.', 400);
  }
  const barrio = String(supplier.barrio ?? supplier.neighborhood ?? '').trim();
  if (barrio.length < 5 || barrio.length > 50) {
    throw httpError('Indique el barrio del asociado, de 5 a 50 caracteres.', 400);
  }
  const reason = String(body.reason || '').trim();
  if (reason.length < 3) throw httpError('Indique la razón del documento de respaldo.', 400);
  const referenceNumber = String(body.reference_number ?? body.referenceNumber ?? '').trim();
  const referenceDate = String(body.reference_date ?? body.referenceDate ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(referenceDate)) throw httpError('Indique la fecha del documento de respaldo.', 400);

  const prepared = await withTenantTransaction(clientId, async (db) => {
    const existingId = await findByRequest(db, clientId, requestId);
    if (existingId) return { existingId };
    const settings = await loadReady(db, clientId);
    const receiptId = String(body.receipt_id ?? body.receiptId ?? '').trim();
    let requestedLines = Array.isArray(body.lines) ? body.lines : [];
    if (receiptId) {
      assertUuid(receiptId, 'El recibo de selección no es válido.');
      const receipt = await db.query(
        `SELECT id
         FROM fruit_selection_receipts
         WHERE id = $1 AND client_id = $2 AND voided_at IS NULL`,
        [receiptId, clientId]
      );
      if (!receipt.rows[0]) throw httpError('El recibo de selección no existe.', 404);
      const stored = await db.query(
        `SELECT l.caliber_name,
                l.kilos::text AS kilos,
                l.price_per_kg::text AS price_per_kg,
                c.product_id,
                p.code AS product_code
         FROM fruit_selection_receipt_lines l
         JOIN calibers c ON c.id = l.caliber_id AND c.client_id = l.client_id
         LEFT JOIN products p ON p.id = c.product_id AND p.client_id = l.client_id
         WHERE l.client_id = $1 AND l.receipt_id = $2
         ORDER BY l.sort_order, l.caliber_name`,
        [clientId, receiptId]
      );
      if (!stored.rows.length) throw httpError('Ese recibo no tiene líneas para facturar.', 400);
      const codes = new Map();
      requestedLines.forEach((line) => {
        const key = `${line.product_id || line.productId || ''}|${line.caliber_name || ''}`;
        codes.set(key, String(line.commercial_code ?? line.commercialCode ?? '').trim());
      });
      requestedLines = stored.rows.map((line) => ({
        product_id: line.product_id,
        quantity: line.kilos,
        unit_price: line.price_per_kg,
        caliber_name: line.caliber_name,
        commercial_code: codes.get(`${line.product_id || ''}|${line.caliber_name}`) || line.product_code || '',
      }));
    }
    const productIds = requestedLines.map((line) => line.product_id || line.productId);
    if (!productIds.length) throw httpError('Agregue al menos un producto.', 400);
    productIds.forEach((id) => assertUuid(id, 'Hay un producto que no es válido.'));
    const products = await db.query(
      `SELECT p.id, p.name, p.unit_of_measure, p.tax_scope, cab.category_9_code AS cabys_code,
              t.percentage::text AS tax_percentage, t.code_hacienda AS tax_code
       FROM products p
       LEFT JOIN cabys cab ON cab.id = p.cabys_id
       LEFT JOIN taxes t ON t.id = p.tax_id
       WHERE p.client_id = $1 AND p.id = ANY($2::uuid[])`,
      [clientId, productIds]
    );
    const byId = new Map(products.rows.map((row) => [row.id, row]));
    const units = haciendaUnitCodes();
    const lines = requestedLines.map((line) => {
      const product = byId.get(line.product_id || line.productId);
      if (!product) throw httpError('Un producto de la compra no existe.', 400);
      if (!['purchases', 'both'].includes(product.tax_scope) || !product.cabys_code) {
        throw httpError(`${product.name} no tiene CABYS de compra. Asígnelo en Productos.`, 400);
      }
      const commercialCode = String(line.commercial_code ?? line.commercialCode ?? '').trim();
      if (!commercialCode || commercialCode.length > 20) {
        throw httpError(`Indique el código comercial de ${product.name}. Admite hasta 20 caracteres.`, 400);
      }
      const computed = computeLine({
        quantity: line.quantity,
        unitPrice: line.unit_price ?? line.unitPrice,
        unit: product.unit_of_measure,
        description: line.description || product.name,
        cabysCode: product.cabys_code,
        taxPercentage: product.tax_percentage,
        taxTariffCode: product.tax_code,
        commercialCode,
      }, units);
      return {
        quantity: computed.quantity,
        unitPrice: computed.unitPrice,
        unit: computed.unit,
        description: computed.description,
        cabysCode: computed.cabysCode,
        taxPercentage: computed.taxRate,
        taxTariffCode: computed.taxTariffCode,
        commercialCode: computed.commercialCode,
      };
    });
    const geo = await db.query(
      `SELECT p.official_code AS province_code, c.official_code AS canton_code, d.official_code AS district_code
       FROM districts d
       JOIN cantons c ON c.id = d.canton_id
       JOIN provinces p ON p.id = c.province_id
       WHERE d.id = $1 AND c.id = $2 AND p.id = $3`,
      [supplier.district_id ?? supplier.districtId, supplier.canton_id ?? supplier.cantonId, supplier.province_id ?? supplier.provinceId]
    );
    if (!geo.rows[0]) throw httpError('La ubicación del proveedor no coincide.', 400);
    const issuedAt = new Date();
    const numbers = await allocate(db, clientId, settings, '08', issuedAt);
    const id = crypto.randomUUID();
    const payload = {
      documentType: '08',
      issuer: {
        idType,
        identification: supplier.identification,
        name: supplier.name,
        email: String(supplier.email || '').trim() || settings.issuer_email,
        phone: supplier.phone,
        provinceCode: geo.rows[0].province_code,
        cantonCode: geo.rows[0].canton_code,
        districtCode: geo.rows[0].district_code,
        address: supplier.address,
        neighborhood: barrio,
      },
      receiver: issuerFromSettings(settings),
      receiverActivityCode: settings.activity_code,
      activityCode: emitterActivity,
      saleCondition,
      saleConditionOther: body.sale_condition_other ?? body.saleConditionOther,
      creditTermDays: body.credit_term_days ?? body.creditTermDays,
      paymentCode,
      paymentOther: body.payment_other ?? body.paymentOther,
      lines,
      supplierName: supplier.name,
      reference: {
        documentType: referenceType,
        documentTypeOther: body.reference_other ?? body.referenceOther,
        number: referenceNumber,
        issuedAt: referenceDate,
        code: '04',
        reason,
      },
    };
    await insertDocument(db, {
      id,
      clientId,
      sourceKind: 'purchase',
      sourceId: receiptId || id,
      parentDocumentId: null,
      clientRequestId: requestId,
      documentType: '08',
      clave: numbers.clave,
      consecutive: numbers.consecutive,
      consultClave: numbers.clave,
      situation: settings.situation,
      issuedAt,
      receiverName: supplier.name,
      receiverEmail: supplier.email || null,
      totalAmount: 0,
      payload,
      userId,
    });
    return { id };
  });
  return processDocument(clientId, prepared.existingId || prepared.id);
}

module.exports = {
  listPurchases,
  listSelectionPurchases,
  previewReceptor,
  emitReceptor,
  emitFec,
  parseSupplierXml,
  xmlDateTimeCostaRica,
};
