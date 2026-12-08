'use strict';

const { pool } = require('../db');
const { withTenantTransaction } = require('../db/tenantTxn');
const bccrExchange = require('./bccr-exchange.service');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function text(value, max) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (raw.length > max) httpError(`El texto no puede pasar de ${max} caracteres.`, 400);
  return raw;
}

function requiredText(value, label, max) {
  const raw = text(value, max);
  if (!raw) httpError(`${label} es obligatorio.`, 400);
  return raw;
}

function upperName(value) {
  return String(value).toLocaleUpperCase('es-CR');
}

function idType(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (raw !== 'fisica' && raw !== 'juridica') {
    httpError('Seleccione si la identificación es física o jurídica.', 400);
  }
  return raw;
}

function identificationDigits(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (!digits || digits.length > 20) {
    httpError('La identificación debe tener entre 1 y 20 dígitos.', 400);
  }
  return digits;
}

function bool(value, fallback = false) {
  if (value == null || value === '') return fallback;
  return value === true || value === 'true' || value === 1 || value === '1';
}

function money(value, label) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    httpError(`${label} debe ser un número mayor o igual que 0, con hasta 2 decimales.`, 400);
  }
  return Number(raw);
}

function boxNetKg(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw) return null;
  const amount = Number(raw);
  if (amount !== 10 && amount !== 15) httpError('Los kilos por caja solo pueden ser 10 o 15.', 400);
  return amount.toFixed(2);
}

function boxShrinkKg(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    httpError('La merma por caja debe ser un número mayor o igual que 0, con hasta 2 decimales.', 400);
  }
  return Number(raw).toFixed(2);
}

function creditDays(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return 0;
  if (!/^\d+$/.test(raw)) httpError('Los días de crédito deben ser un entero entre 0 y 30.', 400);
  const days = Number(raw);
  if (days > 30) httpError('Los días de crédito no pueden ser más de 30.', 400);
  return days;
}

function optionalId(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) httpError('La ubicación no es válida.', 400);
  return id;
}

function round2(amount) {
  return Math.round(amount * 100) / 100;
}

function costaRicaDate() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
}

const CUSTOMER_SELECT = `
  c.id,
  c.code,
  c.name,
  c.id_type,
  c.identification,
  c.contact_same_as_customer,
  c.contact_name,
  c.phone,
  c.mobile,
  c.whatsapp_same_as_mobile,
  c.whatsapp,
  c.email,
  c.other_email,
  c.province_id,
  c.canton_id,
  c.district_id,
  p.name AS province_name,
  ca.name AS canton_name,
  d.name AS district_name,
  c.postal_code,
  c.exact_address,
  c.economic_activity_code,
  c.economic_activity_name,
  c.credit_days,
  c.max_credit_crc::text AS max_credit_crc,
  c.max_credit_usd::text AS max_credit_usd,
  c.credit_exchange_rate_applied::text AS credit_exchange_rate_applied,
  c.block_if_overdue,
  c.observations,
  c.box_net_kg::text AS box_net_kg,
  c.box_shrink_kg::text AS box_shrink_kg,
  c.is_mag_producer,
  c.mag_producer_status,
  c.mag_producer_name,
  to_char(c.mag_producer_checked_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD HH24:MI') AS mag_producer_checked_at,
  c.use_customer_billing_data,
  c.requires_electronic_invoice,
  c.is_active,
  b.name AS billing_name,
  b.id_type AS billing_id_type,
  b.identification AS billing_identification,
  b.email AS billing_email,
  b.phone AS billing_phone,
  b.province_id AS billing_province_id,
  b.canton_id AS billing_canton_id,
  b.district_id AS billing_district_id,
  bp.name AS billing_province_name,
  bc.name AS billing_canton_name,
  bd.name AS billing_district_name,
  b.postal_code AS billing_postal_code,
  b.exact_address AS billing_exact_address
`;

const CUSTOMER_FROM = `
  FROM customers c
  LEFT JOIN provinces p ON p.id = c.province_id
  LEFT JOIN cantons ca ON ca.id = c.canton_id
  LEFT JOIN districts d ON d.id = c.district_id
  LEFT JOIN customer_billing_profiles b
    ON b.customer_id = c.id
   AND b.client_id = c.client_id
   AND b.is_current = true
  LEFT JOIN provinces bp ON bp.id = b.province_id
  LEFT JOIN cantons bc ON bc.id = b.canton_id
  LEFT JOIN districts bd ON bd.id = b.district_id
`;

function mapCustomer(row) {
  if (!row) return null;
  const sameBilling = row.use_customer_billing_data !== false;
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    id_type: row.id_type,
    identification: row.identification,
    contact_same_as_customer: row.contact_same_as_customer === true,
    contact_name: row.contact_name,
    phone: row.phone,
    mobile: row.mobile,
    whatsapp_same_as_mobile: row.whatsapp_same_as_mobile === true,
    whatsapp: row.whatsapp,
    email: row.email,
    other_email: row.other_email,
    province_id: row.province_id,
    canton_id: row.canton_id,
    district_id: row.district_id,
    province_name: row.province_name,
    canton_name: row.canton_name,
    district_name: row.district_name,
    postal_code: row.postal_code,
    exact_address: row.exact_address,
    economic_activity_code: row.economic_activity_code,
    economic_activity_name: row.economic_activity_name,
    credit_days: Number(row.credit_days) || 0,
    max_credit_crc: row.max_credit_crc,
    max_credit_usd: row.max_credit_usd,
    credit_exchange_rate_applied: row.credit_exchange_rate_applied,
    block_if_overdue: row.block_if_overdue === true,
    observations: row.observations,
    box_net_kg: row.box_net_kg,
    box_shrink_kg: row.box_shrink_kg,
    is_mag_producer: row.is_mag_producer === true,
    mag_producer_status: row.mag_producer_status,
    mag_producer_name: row.mag_producer_name,
    mag_producer_checked_at: row.mag_producer_checked_at,
    use_customer_billing_data: sameBilling,
    requires_electronic_invoice: row.requires_electronic_invoice !== false,
    is_active: row.is_active !== false,
    billing: sameBilling || !row.billing_name ? null : {
      name: row.billing_name,
      id_type: row.billing_id_type,
      identification: row.billing_identification,
      email: row.billing_email,
      phone: row.billing_phone,
      province_id: row.billing_province_id,
      canton_id: row.billing_canton_id,
      district_id: row.billing_district_id,
      province_name: row.billing_province_name,
      canton_name: row.billing_canton_name,
      district_name: row.billing_district_name,
      postal_code: row.billing_postal_code,
      exact_address: row.billing_exact_address,
    },
  };
}

async function assertPlace(db, provinceId, cantonId, districtId) {
  if (!provinceId && !cantonId && !districtId) return;
  if (!provinceId || !cantonId || !districtId) {
    httpError('Seleccione provincia, cantón y distrito, o deje la ubicación vacía.', 400);
  }
  const place = await db.query(
    `SELECT d.id
     FROM districts d
     JOIN cantons ca ON ca.id = d.canton_id
     WHERE d.id = $1
       AND ca.id = $2
       AND ca.province_id = $3`,
    [districtId, cantonId, provinceId]
  );
  if (!place.rows[0]) httpError('La provincia, el cantón y el distrito no coinciden.', 400);
}

async function nextCode(db, clientId) {
  const existing = await db.query(
    `SELECT code
     FROM customers
     WHERE client_id = $1
       AND code ~ '^C[0-9]+$'`,
    [clientId]
  );
  let max = 0;
  existing.rows.forEach((row) => {
    const number = Number(String(row.code).slice(1));
    if (number > max) max = number;
  });
  return `C${String(max + 1).padStart(4, '0')}`;
}

async function resolveCredit(body) {
  const source = String(body.credit_source || body.creditSource || 'crc').toLowerCase();
  const crc = money(body.max_credit_crc ?? body.maxCreditCrc, 'El crédito en colones');
  const usd = money(body.max_credit_usd ?? body.maxCreditUsd, 'El crédito en dólares');
  const touched = body.credit_touched === true || body.creditTouched === true;
  const savedRate = Number(String(body.credit_exchange_rate_applied ?? body.creditExchangeRateApplied ?? '').trim());
  if (crc === 0 && usd === 0) {
    return { crc: '0.00', usd: '0.00', rate: null };
  }
  if (!touched && Number.isFinite(savedRate) && savedRate > 0) {
    return { crc: crc.toFixed(2), usd: usd.toFixed(2), rate: savedRate.toFixed(6) };
  }
  let rate;
  try {
    const quote = await bccrExchange.getUsdExchangeRate({ date: costaRicaDate(), kind: 'venta' });
    rate = Number(quote.rate);
  } catch (error) {
    httpError(error.message || 'No se pudo consultar el tipo de cambio del BCCR.', error.status || 503);
  }
  if (!Number.isFinite(rate) || rate <= 0) httpError('El tipo de cambio del BCCR no es válido.', 503);
  if (source === 'usd') {
    return { crc: round2(usd * rate).toFixed(2), usd: usd.toFixed(2), rate: rate.toFixed(6) };
  }
  return { crc: crc.toFixed(2), usd: round2(crc / rate).toFixed(2), rate: rate.toFixed(6) };
}

function readCustomer(body, credit) {
  const type = idType(body.id_type ?? body.idType);
  const name = upperName(requiredText(body.name, 'El nombre', 200));
  const sameContact = bool(body.contact_same_as_customer ?? body.contactSameAsCustomer, true);
  const sameWhatsapp = bool(body.whatsapp_same_as_mobile ?? body.whatsappSameAsMobile, true);
  const mobile = text(body.mobile, 40);
  const sameBilling = bool(body.use_customer_billing_data ?? body.useCustomerBillingData, true);
  const mag = bool(body.is_mag_producer ?? body.isMagProducer, false);
  const magStatus = text(body.mag_producer_status ?? body.magProducerStatus, 80);
  return {
    code: text(body.code, 20),
    name,
    idType: type,
    identification: identificationDigits(body.identification),
    contactSame: sameContact,
    contactName: sameContact ? name : text(body.contact_name ?? body.contactName, 200),
    phone: text(body.phone, 40),
    mobile,
    whatsappSame: sameWhatsapp,
    whatsapp: sameWhatsapp ? mobile : text(body.whatsapp, 40),
    email: text(body.email, 160),
    otherEmail: text(body.other_email ?? body.otherEmail, 160),
    provinceId: optionalId(body.province_id ?? body.provinceId),
    cantonId: optionalId(body.canton_id ?? body.cantonId),
    districtId: optionalId(body.district_id ?? body.districtId),
    postalCode: text(body.postal_code ?? body.postalCode, 20),
    exactAddress: text(body.exact_address ?? body.exactAddress, 300),
    activityCode: text(body.economic_activity_code ?? body.economicActivityCode, 20),
    activityName: text(body.economic_activity_name ?? body.economicActivityName, 200),
    creditDays: creditDays(body.credit_days ?? body.creditDays),
    credit,
    blockIfOverdue: bool(body.block_if_overdue ?? body.blockIfOverdue, false),
    observations: text(body.observations, 1000),
    boxNetKg: boxNetKg(body.box_net_kg ?? body.boxNetKg),
    boxShrinkKg: boxShrinkKg(body.box_shrink_kg ?? body.boxShrinkKg),
    isMagProducer: mag,
    magStatus: mag ? (magStatus || 'Verificación manual') : (magStatus || 'No registrado'),
    magName: text(body.mag_producer_name ?? body.magProducerName, 200),
    magCheckedAt: text(body.mag_producer_checked_at ?? body.magProducerCheckedAt, 40),
    sameBilling,
    requiresElectronicInvoice: bool(body.requires_electronic_invoice ?? body.requiresElectronicInvoice, true),
    billing: sameBilling ? null : readBilling(body.billing || {}),
  };
}

function readBilling(body) {
  return {
    name: requiredText(body.name, 'El nombre de facturación', 200),
    idType: idType(body.id_type ?? body.idType),
    identification: identificationDigits(body.identification),
    email: text(body.email, 160),
    phone: text(body.phone, 40),
    provinceId: optionalId(body.province_id ?? body.provinceId),
    cantonId: optionalId(body.canton_id ?? body.cantonId),
    districtId: optionalId(body.district_id ?? body.districtId),
    postalCode: text(body.postal_code ?? body.postalCode, 20),
    exactAddress: text(body.exact_address ?? body.exactAddress, 300),
  };
}

async function saveBilling(db, clientId, customerId, billing) {
  await assertPlace(db, billing.provinceId, billing.cantonId, billing.districtId);
  const current = await db.query(
    `SELECT id, name, id_type, identification, email, phone, province_id, canton_id, district_id, postal_code, exact_address
     FROM customer_billing_profiles
     WHERE customer_id = $1 AND client_id = $2 AND is_current = true`,
    [customerId, clientId]
  );
  const row = current.rows[0];
  const same = row
    && row.name === billing.name
    && row.id_type === billing.idType
    && row.identification === billing.identification
    && (row.email || null) === billing.email
    && (row.phone || null) === billing.phone
    && (row.province_id || null) === billing.provinceId
    && (row.canton_id || null) === billing.cantonId
    && (row.district_id || null) === billing.districtId
    && (row.postal_code || null) === billing.postalCode
    && (row.exact_address || null) === billing.exactAddress;
  if (same) return;
  if (row) {
    await db.query(
      `UPDATE customer_billing_profiles
       SET is_current = false
       WHERE id = $1 AND client_id = $2`,
      [row.id, clientId]
    );
  }
  await db.query(
    `INSERT INTO customer_billing_profiles (
       client_id, customer_id, is_current, name, id_type, identification,
       email, phone, province_id, canton_id, district_id, postal_code, exact_address
     )
     VALUES ($1, $2, true, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      clientId,
      customerId,
      billing.name,
      billing.idType,
      billing.identification,
      billing.email,
      billing.phone,
      billing.provinceId,
      billing.cantonId,
      billing.districtId,
      billing.postalCode,
      billing.exactAddress,
    ]
  );
}

async function clearBilling(db, clientId, customerId) {
  await db.query(
    `UPDATE customer_billing_profiles
     SET is_current = false
     WHERE customer_id = $1 AND client_id = $2 AND is_current = true`,
    [customerId, clientId]
  );
}

function checkedAt(value, mag) {
  if (!mag) return null;
  if (value && /^\d{4}-\d{2}-\d{2}/.test(value)) return new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}:00-06:00`);
  return new Date();
}

async function listCustomers({ clientId, search, status, limit, offset, detail = false }) {
  const term = String(search || '').trim();
  const state = String(status || 'active').toLowerCase();
  const pageSize = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const pageOffset = Math.max(Number(offset) || 0, 0);
  const params = [clientId];
  let where = 'c.client_id = $1';
  if (state === 'active') where += ' AND c.is_active = true';
  if (state === 'inactive') where += ' AND c.is_active = false';
  if (term) {
    params.push(`%${term}%`);
    where += ` AND (
      c.code ILIKE $${params.length}
      OR c.name ILIKE $${params.length}
      OR c.identification ILIKE $${params.length}
    )`;
  }
  const totalRes = await pool.query(
    `SELECT COUNT(*)::int AS total FROM customers c WHERE ${where}`,
    params
  );
  const rows = detail
    ? await pool.query(
      `SELECT ${CUSTOMER_SELECT},
              COALESCE((
                SELECT json_agg(json_build_object(
                  'name', cc.name,
                  'description', COALESCE(cc.description, ''),
                  'cabys_code', COALESCE(cc.cabys_code, '')
                ) ORDER BY cc.sort_order, cc.name)
                FROM customer_calibers cc
                WHERE cc.customer_id = c.id AND cc.client_id = c.client_id
              ), '[]'::json) AS calibers
       ${CUSTOMER_FROM}
       WHERE ${where}
       ORDER BY c.code ASC, c.name ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, pageOffset]
    )
    : await pool.query(
      `SELECT c.id, c.code, c.name, c.id_type, c.identification, c.is_active, c.is_mag_producer,
              c.requires_electronic_invoice,
              c.box_net_kg::text AS box_net_kg,
              c.box_shrink_kg::text AS box_shrink_kg
       FROM customers c
       WHERE ${where}
       ORDER BY c.code ASC, c.name ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, pageOffset]
    );
  return {
    rows: rows.rows.map((row) => {
      if (!detail) {
        return {
          ...row,
          is_active: row.is_active !== false,
          is_mag_producer: row.is_mag_producer === true,
          requires_electronic_invoice: row.requires_electronic_invoice !== false,
        };
      }
      const customer = mapCustomer(row);
      let calibers = row.calibers;
      if (typeof calibers === 'string') {
        try { calibers = JSON.parse(calibers); } catch { calibers = []; }
      }
      customer.calibers = Array.isArray(calibers) ? calibers : [];
      return customer;
    }),
    total: totalRes.rows[0]?.total ?? 0,
    limit: pageSize,
    offset: pageOffset,
  };
}

function readCalibers(body) {
  if (!Object.prototype.hasOwnProperty.call(body || {}, 'calibers')) return null;
  const raw = body.calibers;
  if (!Array.isArray(raw)) httpError('Los calibres del cliente no son válidos.', 400);
  const seen = new Set();
  const rows = [];
  raw.forEach((row) => {
    const name = String(row?.name || '').trim();
    const description = String(row?.description || '').trim();
    const cabys = String(row?.cabys_code ?? row?.cabysCode ?? '').replace(/\s+/g, '');
    if (!name && !description && !cabys) return;
    if (!name || name.length > 80) httpError('Escriba el nombre del calibre de venta. Máximo 80 caracteres.', 400);
    const key = name.toLocaleLowerCase('es-CR');
    if (seen.has(key)) httpError(`El calibre ${name} está repetido.`, 400);
    seen.add(key);
    if (description.length > 300) httpError(`La descripción de ${name} es demasiado larga.`, 400);
    if (cabys && !/^[0-9]{13}$/.test(cabys)) httpError(`El CABYS de ${name} debe tener 13 dígitos.`, 400);
    const id = String(row?.id || '').trim();
    rows.push({
      id: UUID_RE.test(id) ? id : null,
      name,
      description: description || null,
      cabys: cabys || null,
      sort: rows.length,
    });
  });
  return rows;
}

async function listCustomerCalibers(clientId, customerId) {
  const rows = await pool.query(
    `SELECT id, name, description, cabys_code, sort_order
     FROM customer_calibers
     WHERE customer_id = $1 AND client_id = $2
     ORDER BY sort_order, name`,
    [customerId, clientId]
  );
  return rows.rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description || '',
    cabys_code: row.cabys_code || '',
    sort_order: Number(row.sort_order) || 0,
  }));
}

async function assertCabysCodes(db, rows) {
  const codes = [...new Set(rows.map((row) => row.cabys).filter(Boolean))];
  if (!codes.length) return;
  const found = await db.query(
    `SELECT category_9_code
     FROM cabys
     WHERE is_active = true
       AND category_9_code = ANY($1::text[])`,
    [codes]
  );
  const known = new Set(found.rows.map((row) => row.category_9_code));
  const missing = codes.find((code) => !known.has(code));
  if (missing) httpError(`El CABYS ${missing} no está en el catálogo.`, 400);
}

async function replaceCustomerCalibers(db, clientId, customerId, rows) {
  await assertCabysCodes(db, rows);
  const keep = [];
  for (const row of rows) {
    let id = row.id;
    if (id) {
      const owned = await db.query(
        `SELECT id
         FROM customer_calibers
         WHERE id = $1 AND customer_id = $2 AND client_id = $3`,
        [id, customerId, clientId]
      );
      if (!owned.rows[0]) id = null;
    }
    if (id) {
      await db.query(
        `UPDATE customer_calibers
         SET name = $4,
             description = $5,
             cabys_code = $6,
             sort_order = $7,
             updated_at = now()
         WHERE id = $1 AND customer_id = $2 AND client_id = $3`,
        [id, customerId, clientId, row.name, row.description, row.cabys, row.sort]
      );
      keep.push(id);
    } else {
      const inserted = await db.query(
        `INSERT INTO customer_calibers (
           client_id, customer_id, name, description, cabys_code, sort_order
         )
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [clientId, customerId, row.name, row.description, row.cabys, row.sort]
      );
      keep.push(inserted.rows[0].id);
    }
  }
  await db.query(
    `DELETE FROM customer_calibers
     WHERE customer_id = $1 AND client_id = $2
       AND NOT (id = ANY($3::uuid[]))`,
    [customerId, clientId, keep]
  );
}

async function getCustomer({ clientId, customerId }) {
  if (!UUID_RE.test(String(customerId || ''))) httpError('El cliente no es válido.', 400);
  const rows = await pool.query(
    `SELECT ${CUSTOMER_SELECT}
     ${CUSTOMER_FROM}
     WHERE c.id = $1 AND c.client_id = $2`,
    [customerId, clientId]
  );
  const customer = mapCustomer(rows.rows[0]);
  if (!customer) return null;
  customer.calibers = await listCustomerCalibers(clientId, customerId);
  return customer;
}

async function listAssociateCalibers({ clientId }) {
  const rows = await pool.query(
    `SELECT DISTINCT ON (lower(btrim(c.name)))
            c.name,
            COALESCE(c.description, '') AS description
     FROM calibers c
     JOIN caliber_periods p
       ON p.id = c.period_id
      AND p.client_id = c.client_id
     WHERE c.client_id = $1
       AND c.is_active = true
       AND CURRENT_DATE >= p.starts_on
       AND (p.ends_on IS NULL OR CURRENT_DATE <= p.ends_on)
     ORDER BY lower(btrim(c.name)), c.name`,
    [clientId]
  );
  return rows.rows.map((row) => ({
    name: row.name,
    description: row.description || '',
  }));
}

async function createCustomer({ clientId, body }) {
  const credit = await resolveCredit(body);
  const input = readCustomer(body, credit);
  return withTenantTransaction(clientId, async (db) => {
    await assertPlace(db, input.provinceId, input.cantonId, input.districtId);
    const code = input.code || await nextCode(db, clientId);
    const inserted = await db.query(
      `INSERT INTO customers (
         client_id, code, name, id_type, identification,
         contact_same_as_customer, contact_name, phone, mobile, whatsapp_same_as_mobile, whatsapp,
         email, other_email, province_id, canton_id, district_id, postal_code, exact_address,
         economic_activity_code, economic_activity_name, credit_days,
         max_credit_crc, max_credit_usd, credit_exchange_rate_applied, block_if_overdue, observations,
         is_mag_producer, mag_producer_status, mag_producer_name, mag_producer_checked_at,
         use_customer_billing_data, requires_electronic_invoice, box_net_kg, box_shrink_kg
       )
       VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, $8, $9, $10, $11,
         $12, $13, $14, $15, $16, $17, $18,
         $19, $20, $21,
         $22::numeric, $23::numeric, $24::numeric, $25, $26,
         $27, $28, $29, $30, $31, $32, $33::numeric, $34::numeric
       )
       RETURNING id`,
      [
        clientId, code, input.name, input.idType, input.identification,
        input.contactSame, input.contactName, input.phone, input.mobile, input.whatsappSame, input.whatsapp,
        input.email, input.otherEmail, input.provinceId, input.cantonId, input.districtId, input.postalCode, input.exactAddress,
        input.activityCode, input.activityName, input.creditDays,
        credit.crc, credit.usd, credit.rate, input.blockIfOverdue, input.observations,
        input.isMagProducer, input.magStatus, input.magName, checkedAt(input.magCheckedAt, input.isMagProducer || Boolean(input.magStatus)),
        input.sameBilling, input.requiresElectronicInvoice, input.boxNetKg, input.boxShrinkKg,
      ]
    );
    const id = inserted.rows[0].id;
    if (input.billing) await saveBilling(db, clientId, id, input.billing);
    await replaceCustomerCalibers(db, clientId, id, readCalibers(body) || []);
    return getCustomer({ clientId, customerId: id });
  });
}

async function updateCustomer({ clientId, customerId, body }) {
  if (!UUID_RE.test(String(customerId || ''))) httpError('El cliente no es válido.', 400);
  const bodyKeys = Object.keys(body || {});
  const statusOnly = bodyKeys.length > 0 && bodyKeys.every((key) => key === 'is_active' || key === 'isActive');
  if (statusOnly) {
    const active = bool(body.is_active ?? body.isActive, true);
    await withTenantTransaction(clientId, async (db) => {
      const updated = await db.query(
        `UPDATE customers
         SET is_active = $3, updated_at = now()
         WHERE id = $1 AND client_id = $2`,
        [customerId, clientId, active]
      );
      if (updated.rowCount === 0) httpError('El cliente no existe.', 404);
    });
    return getCustomer({ clientId, customerId });
  }
  const credit = await resolveCredit(body);
  const input = readCustomer(body, credit);
  const code = requiredText(input.code, 'El código', 20);
  return withTenantTransaction(clientId, async (db) => {
    await assertPlace(db, input.provinceId, input.cantonId, input.districtId);
    const updated = await db.query(
      `UPDATE customers
       SET code = $3,
           name = $4,
           id_type = $5,
           identification = $6,
           contact_same_as_customer = $7,
           contact_name = $8,
           phone = $9,
           mobile = $10,
           whatsapp_same_as_mobile = $11,
           whatsapp = $12,
           email = $13,
           other_email = $14,
           province_id = $15,
           canton_id = $16,
           district_id = $17,
           postal_code = $18,
           exact_address = $19,
           economic_activity_code = $20,
           economic_activity_name = $21,
           credit_days = $22,
           max_credit_crc = $23::numeric,
           max_credit_usd = $24::numeric,
           credit_exchange_rate_applied = $25::numeric,
           block_if_overdue = $26,
           observations = $27,
           is_mag_producer = $28,
           mag_producer_status = $29,
           mag_producer_name = $30,
           mag_producer_checked_at = $31,
           use_customer_billing_data = $32,
           requires_electronic_invoice = $33,
           box_net_kg = $34::numeric,
           box_shrink_kg = $35::numeric,
           updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [
        customerId, clientId, code, input.name, input.idType, input.identification,
        input.contactSame, input.contactName, input.phone, input.mobile, input.whatsappSame, input.whatsapp,
        input.email, input.otherEmail, input.provinceId, input.cantonId, input.districtId, input.postalCode, input.exactAddress,
        input.activityCode, input.activityName, input.creditDays,
        credit.crc, credit.usd, credit.rate, input.blockIfOverdue, input.observations,
        input.isMagProducer, input.magStatus, input.magName,
        checkedAt(input.magCheckedAt, input.isMagProducer || Boolean(input.magStatus)),
        input.sameBilling, input.requiresElectronicInvoice, input.boxNetKg, input.boxShrinkKg,
      ]
    );
    if (updated.rowCount === 0) httpError('El cliente no existe.', 404);
    if (input.billing) await saveBilling(db, clientId, customerId, input.billing);
    else await clearBilling(db, clientId, customerId);
    const calibers = readCalibers(body);
    if (calibers) await replaceCustomerCalibers(db, clientId, customerId, calibers);
    return getCustomer({ clientId, customerId });
  });
}

module.exports = {
  listCustomers,
  listAssociateCalibers,
  getCustomer,
  createCustomer,
  updateCustomer,
};
