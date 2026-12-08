const { withTenantTransaction } = require('../db/tenantTxn');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

function assertUuid(value, message) {
  const id = String(value || '').trim();
  if (!UUID_RE.test(id)) httpError(message, 400);
  return id;
}

function parseDate(value, label) {
  const raw = String(value || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) httpError(`${label} no es válida.`, 400);
  const [year, month, day] = raw.split('-').map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    httpError(`${label} no es válida.`, 400);
  }
  return raw;
}

function monthBounds(month) {
  const raw = String(month || '').trim();
  if (!/^\d{4}-\d{2}$/.test(raw)) httpError('Elija el mes del historial.', 400);
  const year = Number(raw.slice(0, 4));
  const monthNumber = Number(raw.slice(5, 7));
  if (monthNumber < 1 || monthNumber > 12) httpError('Elija el mes del historial.', 400);
  const last = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const mm = String(monthNumber).padStart(2, '0');
  return {
    from: `${year}-${mm}-01`,
    to: `${year}-${mm}-${String(last).padStart(2, '0')}`,
  };
}

function optionalText(value, label, max) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (text.length > max) httpError(`${label} no puede pasar de ${max} caracteres.`, 400);
  return text;
}

function moneyFields(body) {
  const currency = String(body?.currency ?? 'CRC').trim().toUpperCase();
  if (currency !== 'CRC' && currency !== 'USD') httpError('La moneda debe ser colones o dólares.', 400);
  const amountInput = Number(body?.amount_input);
  if (!Number.isFinite(amountInput) || amountInput < 0) httpError('Indique un monto válido.', 400);
  if (currency === 'CRC') {
    const amount = round2(amountInput);
    return {
      currency,
      fx_rate: null,
      amount_input: amount,
      amount,
      amount_crc: amount,
      amount_usd: null,
    };
  }
  const fx = Number(body?.fx_rate);
  if (!Number.isFinite(fx) || fx <= 0) httpError('En dólares, el tipo de cambio es obligatorio.', 400);
  const input = round2(amountInput);
  return {
    currency,
    fx_rate: fx,
    amount_input: input,
    amount_usd: input,
    amount_crc: round2(input * fx),
    amount: round2(input * fx),
  };
}

function mapRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    exp_date: row.exp_date,
    category_id: row.category_id,
    category: row.category,
    description: row.description,
    supplier_name: row.supplier_name,
    invoice_number: row.invoice_number,
    currency: row.currency,
    fx_rate: row.fx_rate != null ? Number(row.fx_rate) : null,
    amount_input: row.amount_input != null ? Number(row.amount_input) : null,
    amount_crc: row.amount_crc != null ? Number(row.amount_crc) : null,
    amount_usd: row.amount_usd != null ? Number(row.amount_usd) : null,
    is_active: row.is_active === true,
    origin: 'association',
  };
}

async function listCategories(db, clientId) {
  const rows = await db.query(
    `SELECT id, name
     FROM expense_categories
     WHERE client_id = $1
       AND status = 'activo'
     ORDER BY name_norm`,
    [clientId]
  );
  return rows.rows;
}

async function listHistory({ clientId, month, categoryId, includeInactive, limit, offset }) {
  const bounds = monthBounds(month);
  const category = categoryId ? assertUuid(categoryId, 'La categoría no es válida.') : null;
  const pageSize = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const pageOffset = Math.max(Number(offset) || 0, 0);
  return withTenantTransaction(clientId, async (db) => {
    const categories = await listCategories(db, clientId);
    const params = [clientId, bounds.from, bounds.to];
    let categorySql = '';
    if (category) {
      params.push(category);
      categorySql = `AND a.category_id = $${params.length}`;
    }
    const activeSql = includeInactive ? '' : 'AND a.is_active = true';
    const fromSql = `
       FROM association_expenses a
       JOIN expense_categories ec ON ec.id = a.category_id AND ec.client_id = a.client_id
       WHERE a.client_id = $1
         AND a.exp_date BETWEEN $2::date AND $3::date
         ${categorySql}
         ${activeSql}`;
    const totalRes = await db.query(`SELECT COUNT(*)::int AS total ${fromSql}`, params);
    const limPos = params.length + 1;
    const offPos = params.length + 2;
    const listed = await db.query(
      `SELECT a.id,
              a.exp_date::text AS exp_date,
              a.category_id,
              ec.name AS category,
              a.description,
              a.supplier_name,
              a.invoice_number,
              a.currency,
              a.fx_rate::text AS fx_rate,
              a.amount_input::text AS amount_input,
              a.amount_crc::text AS amount_crc,
              a.amount_usd::text AS amount_usd,
              a.is_active
       ${fromSql}
       ORDER BY a.exp_date DESC, ec.name, a.id
       LIMIT $${limPos} OFFSET $${offPos}`,
      [...params, pageSize, pageOffset]
    );
    const total = await db.query(
      `SELECT COALESCE(SUM(a.amount_crc), 0)::text AS total_crc
       FROM association_expenses a
       WHERE a.client_id = $1
         AND a.exp_date BETWEEN $2::date AND $3::date
         AND a.is_active = true
         ${category ? 'AND a.category_id = $4' : ''}`,
      category ? [clientId, bounds.from, bounds.to, category] : [clientId, bounds.from, bounds.to]
    );
    return {
      month,
      from: bounds.from,
      to: bounds.to,
      total_crc: Number(total.rows[0]?.total_crc || 0),
      row_total: totalRes.rows[0]?.total ?? 0,
      limit: pageSize,
      offset: pageOffset,
      categories,
      rows: listed.rows.map(mapRow),
    };
  });
}

async function getExpense({ clientId, id }) {
  const expenseId = assertUuid(id, 'El gasto no es válido.');
  return withTenantTransaction(clientId, async (db) => {
    const rows = await db.query(
      `SELECT a.id,
              a.exp_date::text AS exp_date,
              a.category_id,
              ec.name AS category,
              a.description,
              a.supplier_name,
              a.invoice_number,
              a.currency,
              a.fx_rate::text AS fx_rate,
              a.amount_input::text AS amount_input,
              a.amount_crc::text AS amount_crc,
              a.amount_usd::text AS amount_usd,
              a.is_active,
              'association'::text AS origin,
              NULL::text AS origin_detail
       FROM association_expenses a
       JOIN expense_categories ec ON ec.id = a.category_id AND ec.client_id = a.client_id
       WHERE a.id = $1
         AND a.client_id = $2`,
      [expenseId, clientId]
    );
    return mapRow(rows.rows[0]);
  });
}

async function createExpense({ clientId, userId, body }) {
  const categoryId = assertUuid(body?.category_id ?? body?.categoryId, 'Elija la categoría.');
  const expDate = parseDate(body?.exp_date ?? body?.expDate, 'La fecha');
  const description = optionalText(body?.description, 'La descripción', 500);
  const supplier = optionalText(body?.supplier_name ?? body?.supplierName, 'El proveedor', 120);
  const invoice = optionalText(body?.invoice_number ?? body?.invoiceNumber, 'La factura', 40);
  const money = moneyFields(body);
  return withTenantTransaction(clientId, async (db) => {
    const category = await db.query(
      `SELECT id
       FROM expense_categories
       WHERE id = $1
         AND client_id = $2
         AND status = 'activo'`,
      [categoryId, clientId]
    );
    if (!category.rows[0]) httpError('Elija una categoría activa.', 400);
    const inserted = await db.query(
      `INSERT INTO association_expenses (
         client_id, category_id, exp_date, description, supplier_name, invoice_number,
         currency, fx_rate, amount_input, amount, amount_crc, amount_usd,
         created_by_user_id, updated_by_user_id
       )
       VALUES (
         $1, $2, $3::date, $4, $5, $6,
         $7, $8, $9, $10, $11, $12,
         $13, $13
       )
       RETURNING id`,
      [
        clientId,
        categoryId,
        expDate,
        description,
        supplier,
        invoice,
        money.currency,
        money.fx_rate,
        money.amount_input,
        money.amount,
        money.amount_crc,
        money.amount_usd,
        userId || null,
      ]
    );
    const saved = await db.query(
      `SELECT a.id,
              a.exp_date::text AS exp_date,
              a.category_id,
              ec.name AS category,
              a.description,
              a.supplier_name,
              a.invoice_number,
              a.currency,
              a.fx_rate::text AS fx_rate,
              a.amount_input::text AS amount_input,
              a.amount_crc::text AS amount_crc,
              a.amount_usd::text AS amount_usd,
              a.is_active,
              'association'::text AS origin,
              NULL::text AS origin_detail
       FROM association_expenses a
       JOIN expense_categories ec ON ec.id = a.category_id AND ec.client_id = a.client_id
       WHERE a.id = $1
         AND a.client_id = $2`,
      [inserted.rows[0].id, clientId]
    );
    return mapRow(saved.rows[0]);
  });
}

async function updateExpense({ clientId, userId, id, body }) {
  const expenseId = assertUuid(id, 'El gasto no es válido.');
  const categoryId = assertUuid(body?.category_id ?? body?.categoryId, 'Elija la categoría.');
  const expDate = parseDate(body?.exp_date ?? body?.expDate, 'La fecha');
  const description = optionalText(body?.description, 'La descripción', 500);
  const supplier = optionalText(body?.supplier_name ?? body?.supplierName, 'El proveedor', 120);
  const invoice = optionalText(body?.invoice_number ?? body?.invoiceNumber, 'La factura', 40);
  const money = moneyFields(body);
  return withTenantTransaction(clientId, async (db) => {
    const current = await db.query(
      `SELECT id
       FROM association_expenses
       WHERE id = $1
         AND client_id = $2
       FOR UPDATE`,
      [expenseId, clientId]
    );
    if (!current.rows[0]) return null;
    const category = await db.query(
      `SELECT id
       FROM expense_categories
       WHERE id = $1
         AND client_id = $2
         AND status = 'activo'`,
      [categoryId, clientId]
    );
    if (!category.rows[0]) httpError('Elija una categoría activa.', 400);
    await db.query(
      `UPDATE association_expenses
       SET category_id = $3,
           exp_date = $4::date,
           description = $5,
           supplier_name = $6,
           invoice_number = $7,
           currency = $8,
           fx_rate = $9,
           amount_input = $10,
           amount = $11,
           amount_crc = $12,
           amount_usd = $13,
           updated_by_user_id = $14,
           updated_at = now()
       WHERE id = $1
         AND client_id = $2`,
      [
        expenseId,
        clientId,
        categoryId,
        expDate,
        description,
        supplier,
        invoice,
        money.currency,
        money.fx_rate,
        money.amount_input,
        money.amount,
        money.amount_crc,
        money.amount_usd,
        userId || null,
      ]
    );
    const saved = await db.query(
      `SELECT a.id,
              a.exp_date::text AS exp_date,
              a.category_id,
              ec.name AS category,
              a.description,
              a.supplier_name,
              a.invoice_number,
              a.currency,
              a.fx_rate::text AS fx_rate,
              a.amount_input::text AS amount_input,
              a.amount_crc::text AS amount_crc,
              a.amount_usd::text AS amount_usd,
              a.is_active,
              'association'::text AS origin,
              NULL::text AS origin_detail
       FROM association_expenses a
       JOIN expense_categories ec ON ec.id = a.category_id AND ec.client_id = a.client_id
       WHERE a.id = $1
         AND a.client_id = $2`,
      [expenseId, clientId]
    );
    return mapRow(saved.rows[0]);
  });
}

async function setExpenseActive({ clientId, userId, id, isActive }) {
  const expenseId = assertUuid(id, 'El gasto no es válido.');
  if (typeof isActive !== 'boolean') httpError('Indique si el gasto queda activo.', 400);
  return withTenantTransaction(clientId, async (db) => {
    const updated = await db.query(
      `UPDATE association_expenses
       SET is_active = $3,
           updated_by_user_id = $4,
           updated_at = now()
       WHERE id = $1
         AND client_id = $2
       RETURNING id`,
      [expenseId, clientId, isActive, userId || null]
    );
    if (!updated.rows[0]) return null;
    const saved = await db.query(
      `SELECT a.id,
              a.exp_date::text AS exp_date,
              a.category_id,
              ec.name AS category,
              a.description,
              a.supplier_name,
              a.invoice_number,
              a.currency,
              a.fx_rate::text AS fx_rate,
              a.amount_input::text AS amount_input,
              a.amount_crc::text AS amount_crc,
              a.amount_usd::text AS amount_usd,
              a.is_active,
              'association'::text AS origin,
              NULL::text AS origin_detail
       FROM association_expenses a
       JOIN expense_categories ec ON ec.id = a.category_id AND ec.client_id = a.client_id
       WHERE a.id = $1
         AND a.client_id = $2`,
      [expenseId, clientId]
    );
    return mapRow(saved.rows[0]);
  });
}

module.exports = {
  listHistory,
  getExpense,
  createExpense,
  updateExpense,
  setExpenseActive,
};
