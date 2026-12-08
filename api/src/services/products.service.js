const { pool } = require('../db');
const fiscalCatalog = require('./fiscal-catalog.service');

const SCOPES = new Set(['none', 'sales', 'purchases', 'both']);

const PRODUCT_SELECT = `
  SELECT p.id,
         p.code,
         p.name,
         p.description,
         p.unit_of_measure,
         p.is_active,
         p.tax_scope,
         p.cabys_id,
         c.category_9_code AS cabys_code,
         c.category_9_name AS cabys_name,
         p.tax_id,
         t.name AS tax_name,
         t.percentage::text AS tax_percentage,
         p.list_tax_id,
         lt.name AS list_tax_name,
         lt.percentage::text AS list_tax_percentage,
         p.mag_decree_category_id,
         m.name AS mag_category_name
  FROM products p
  LEFT JOIN cabys c ON c.id = p.cabys_id
  LEFT JOIN taxes t ON t.id = p.tax_id
  LEFT JOIN taxes lt ON lt.id = p.list_tax_id
  LEFT JOIN mag_decree_categories m ON m.id = p.mag_decree_category_id
`;

function httpError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function cleanText(value, max) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (text.length > max) throw httpError(`El texto no puede pasar de ${max} caracteres.`, 400);
  return text;
}

function normalizeCode(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (!/^\d+$/.test(raw)) throw httpError('El código interno solo puede tener números.', 400);
  const number = Number(raw);
  if (!Number.isSafeInteger(number) || number < 1) {
    throw httpError('El código interno debe ser mayor que 0.', 400);
  }
  return String(number);
}

async function nextCode(clientId) {
  const res = await pool.query(
    `SELECT COALESCE(MAX(code::bigint), 0) + 1 AS next_code
     FROM products
     WHERE client_id = $1`,
    [clientId]
  );
  return String(res.rows[0].next_code);
}

async function getProduct(clientId, id) {
  const res = await pool.query(
    `${PRODUCT_SELECT}
     WHERE p.client_id = $1
       AND p.id = $2`,
    [clientId, id]
  );
  return res.rows[0] || null;
}

async function listProducts({ clientId, q, status, missingCabys }) {
  const text = String(q || '').trim();
  const like = text ? `%${text.toLowerCase()}%` : null;
  const active = status === 'inactive' ? false : status === 'all' ? null : true;
  const res = await pool.query(
    `${PRODUCT_SELECT}
     WHERE p.client_id = $1
       AND ($2::boolean IS NULL OR p.is_active = $2)
       AND ($3::text IS NULL OR lower(p.code) LIKE $3 OR lower(p.name) LIKE $3)
       AND ($4::boolean = false OR p.cabys_id IS NULL)
     ORDER BY p.code::bigint, p.name`,
    [clientId, active, like, missingCabys === true]
  );
  return res.rows;
}

async function assertUnique({ clientId, code, name, excludeId }) {
  const codeHit = await pool.query(
    `SELECT id
     FROM products
     WHERE client_id = $1
       AND code = $2
       AND ($3::uuid IS NULL OR id <> $3)
     LIMIT 1`,
    [clientId, code, excludeId]
  );
  if (codeHit.rows[0]) throw httpError('Ese código interno ya está usado.', 409);

  const nameHit = await pool.query(
    `SELECT id
     FROM products
     WHERE client_id = $1
       AND lower(trim(name)) = lower(trim($2))
       AND ($3::uuid IS NULL OR id <> $3)
     LIMIT 1`,
    [clientId, name, excludeId]
  );
  if (nameHit.rows[0]) throw httpError('Ya existe un producto con ese nombre.', 409);
}

async function buildFields(body) {
  const name = cleanText(body?.name, 120);
  if (!name) throw httpError('El nombre es obligatorio.', 400);
  const description = cleanText(body?.description, 2000);
  const unit = cleanText(body?.unit_of_measure || 'kg', 32);
  if (!unit) throw httpError('La unidad de medida es obligatoria.', 400);
  const taxScope = String(body?.tax_scope || '').trim();
  if (!SCOPES.has(taxScope)) throw httpError('Seleccione el alcance del impuesto.', 400);

  let cabysId = null;
  let taxId = null;
  let listTaxId = null;
  if (taxScope !== 'none') {
    if (!body?.cabys_id) throw httpError('Seleccione el código CABYS.', 400);
    const suggestion = await fiscalCatalog.getCabysSuggestion(body.cabys_id);
    cabysId = suggestion.cabys.id;
    taxId = suggestion.tax.id;
    if (body.list_tax_id) {
      const listTax = await fiscalCatalog.getTaxById(body.list_tax_id);
      if (!listTax) throw httpError('El impuesto de lista no está vigente.', 400);
      listTaxId = listTax.id;
    } else if (taxScope === 'sales' || taxScope === 'both') {
      listTaxId = taxId;
    }
  }

  let magId = null;
  if (body?.mag_decree_category_id) {
    const category = await fiscalCatalog.getMagCategory(body.mag_decree_category_id);
    if (!category) throw httpError('La categoría del MAG no existe.', 400);
    magId = category.id;
  }

  return {
    name,
    description,
    unit,
    isActive: body?.is_active !== false,
    taxScope,
    cabysId,
    taxId,
    listTaxId,
    magId,
  };
}

async function createProduct({ clientId, body }) {
  const fields = await buildFields(body);
  const code = normalizeCode(body?.code) || (await nextCode(clientId));
  await assertUnique({ clientId, code, name: fields.name, excludeId: null });
  const res = await pool.query(
    `INSERT INTO products (
       client_id, code, name, description, unit_of_measure, is_active,
       tax_scope, cabys_id, tax_id, list_tax_id, mag_decree_category_id
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id`,
    [
      clientId,
      code,
      fields.name,
      fields.description,
      fields.unit,
      fields.isActive,
      fields.taxScope,
      fields.cabysId,
      fields.taxId,
      fields.listTaxId,
      fields.magId,
    ]
  );
  return getProduct(clientId, res.rows[0].id);
}

async function updateProduct({ clientId, id, body }) {
  const current = await getProduct(clientId, id);
  if (!current) return null;
  const fields = await buildFields(body);
  const code = normalizeCode(body?.code) || current.code;
  await assertUnique({ clientId, code, name: fields.name, excludeId: id });
  await pool.query(
    `UPDATE products
     SET code = $3,
         name = $4,
         description = $5,
         unit_of_measure = $6,
         is_active = $7,
         tax_scope = $8,
         cabys_id = $9,
         tax_id = $10,
         list_tax_id = $11,
         mag_decree_category_id = $12,
         updated_at = now()
     WHERE client_id = $1
       AND id = $2`,
    [
      clientId,
      id,
      code,
      fields.name,
      fields.description,
      fields.unit,
      fields.isActive,
      fields.taxScope,
      fields.cabysId,
      fields.taxId,
      fields.listTaxId,
      fields.magId,
    ]
  );
  return getProduct(clientId, id);
}

module.exports = {
  listProducts,
  nextCode,
  createProduct,
  updateProduct,
};
