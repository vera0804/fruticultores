const { pool } = require('../db');

function httpError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

const TAX_BY_PERCENT = {
  0: '01',
  0.5: '09',
  1: '02',
  2: '03',
  4: '04',
  8: '07',
  13: '08',
};

const TAX_COLUMNS = `id, name, percentage::text AS percentage, code_hacienda`;

async function findTaxByCode(code) {
  const res = await pool.query(
    `SELECT ${TAX_COLUMNS}
     FROM taxes
     WHERE is_active = true
       AND code_hacienda = $1
     LIMIT 1`,
    [code]
  );
  return res.rows[0] || null;
}

async function resolveTaxCode(taxCode) {
  const raw = String(taxCode || '').trim();
  const folded = raw.toLowerCase();
  if (!raw || folded === 'na' || folded === 'n/a' || folded === 'n.a.') {
    throw httpError('Este código CABYS no tiene tarifa de IVA. Elija otro código.', 400);
  }

  const direct = await findTaxByCode(raw);
  if (direct) return direct;

  if (folded === 'exento') {
    const exempt = await findTaxByCode('10');
    if (exempt) return exempt;
  }

  const numeric = folded.replace('%', '').replace(',', '.').trim();
  if (/^\d+(\.\d+)?$/.test(numeric)) {
    const mapped = TAX_BY_PERCENT[Number(numeric)];
    if (mapped) {
      const known = await findTaxByCode(mapped);
      if (known) return known;
    }
    const byPercent = await pool.query(
      `SELECT ${TAX_COLUMNS}
       FROM taxes
       WHERE is_active = true
         AND percentage = $1::numeric
       ORDER BY code_hacienda
       LIMIT 1`,
      [numeric]
    );
    if (byPercent.rows[0]) return byPercent.rows[0];
  }

  throw httpError(`No hay una tarifa de impuesto para el CABYS (${raw}).`, 400);
}

async function getCabysSuggestion(cabysId) {
  const res = await pool.query(
    `SELECT id, category_9_code AS code, category_9_name AS name, tax_code
     FROM cabys
     WHERE id = $1
       AND is_active = true
     LIMIT 1`,
    [cabysId]
  );
  const cabys = res.rows[0];
  if (!cabys) throw httpError('Seleccione un código CABYS vigente.', 400);
  const tax = await resolveTaxCode(cabys.tax_code);
  return { cabys, tax };
}

async function searchCabys(query) {
  const text = String(query || '').trim();
  if (text.length < 2) return [];
  const like = `%${text}%`;
  const res = await pool.query(
    `SELECT id, category_9_code AS code, category_9_name AS name, tax_code
     FROM cabys
     WHERE is_active = true
       AND (
         category_9_code ILIKE $1
         OR category_9_name ILIKE $1
       )
     ORDER BY category_9_code
     LIMIT 20`,
    [like]
  );
  return res.rows;
}

async function listTaxes() {
  const res = await pool.query(
    `SELECT ${TAX_COLUMNS}
     FROM taxes
     WHERE is_active = true
     ORDER BY percentage, code_hacienda`
  );
  return res.rows;
}

async function getTaxById(id) {
  const res = await pool.query(
    `SELECT ${TAX_COLUMNS}
     FROM taxes
     WHERE id = $1
       AND is_active = true
     LIMIT 1`,
    [id]
  );
  return res.rows[0] || null;
}

async function listMagCategories() {
  const res = await pool.query(
    `SELECT id, name, description, sort_order
     FROM mag_decree_categories
     ORDER BY sort_order, id`
  );
  return res.rows;
}

async function getMagCategory(id) {
  const res = await pool.query(
    `SELECT id, name
     FROM mag_decree_categories
     WHERE id = $1
     LIMIT 1`,
    [id]
  );
  return res.rows[0] || null;
}

async function searchMagAnnex(categoryId, query) {
  const text = String(query || '').trim();
  if (!categoryId || text.length < 2) return [];
  const like = `%${text}%`;
  const res = await pool.query(
    `SELECT id, item_number, name
     FROM mag_decree_annex_items
     WHERE category_id = $1
       AND name ILIKE $2
     ORDER BY item_number
     LIMIT 20`,
    [categoryId, like]
  );
  return res.rows;
}

async function searchEconomicActivities(query) {
  const text = String(query || '').trim().replace(/[\\%_]/g, '');
  if (text.length < 2) return [];
  const like = `%${text.replace(/,/g, '.')}%`;
  const res = await pool.query(
    `SELECT id,
            replace(tribu_code, ',', '.') AS code,
            tribu_name AS name,
            atv_code,
            atv_name
     FROM economic_activities
     WHERE is_active = true
       AND (
         replace(tribu_code, ',', '.') ILIKE $1
         OR atv_code ILIKE $1
         OR public.unaccent(tribu_name) ILIKE public.unaccent($1)
         OR public.unaccent(atv_name) ILIKE public.unaccent($1)
       )
     ORDER BY replace(tribu_code, ',', '.'), tribu_name, atv_name
     LIMIT 20`,
    [like]
  );
  return res.rows;
}

module.exports = {
  getCabysSuggestion,
  searchCabys,
  searchEconomicActivities,
  listTaxes,
  getTaxById,
  listMagCategories,
  getMagCategory,
  searchMagAnnex,
};
