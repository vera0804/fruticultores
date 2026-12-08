const { pool } = require('../db');

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function normalizeName(value) {
  const name = String(value || '').trim();
  if (!name) httpError('El nombre de la fruta es obligatorio.', 400);
  if (name.length > 80) httpError('El nombre de la fruta admite hasta 80 caracteres.', 400);
  return name;
}

function normalizeMode(value) {
  const mode = String(value || '').trim();
  if (mode !== 'calibers' && mode !== 'kilos' && mode !== 'units' && mode !== 'boxes') {
    httpError('Indique si la fruta se clasifica por calibres o se guarda por kilogramos, unidades o cajas.', 400);
  }
  return mode;
}

function normalizePriceUnit(value) {
  const unit = String(value || '').trim();
  if (unit !== 'kg' && unit !== 'unit' && unit !== 'box') {
    httpError('Indique si el precio es por kilogramo, por unidad o por caja.', 400);
  }
  return unit;
}

function rethrowFruitTypeError(error) {
  if (error.status) throw error;
  if (error.code === '23505') httpError('Ya existe una fruta con ese nombre.', 409);
  const message = String(error?.message || '').split('\n')[0].replace(/^ERROR:\s*/, '');
  if (message.includes('no pertenece') || message.includes('clasifica por calibres')) {
    httpError(message, 400);
  }
  throw error;
}

const LIST_SQL = `
  SELECT t.id,
         t.name,
         t.storage_mode,
         t.price_unit,
         t.is_system,
         t.is_active,
         (
           t.is_system
           OR EXISTS (
             SELECT 1
             FROM fruit_lots l
             WHERE l.fruit_type_id = t.id
               AND l.client_id = t.client_id
           )
           OR EXISTS (
             SELECT 1
             FROM caliber_periods p
             WHERE p.fruit_type_id = t.id
               AND p.client_id = t.client_id
           )
         ) AS mode_locked,
         (
           t.is_system
           OR EXISTS (
             SELECT 1
             FROM caliber_periods p
             JOIN calibers c ON c.period_id = p.id AND c.client_id = p.client_id
             WHERE p.fruit_type_id = t.id
               AND p.client_id = t.client_id
               AND c.price_per_kg IS NOT NULL
           )
         ) AS price_locked
  FROM fruit_types t
`;

async function listFruitTypes({ clientId, active = 'all', storageMode = null } = {}) {
  const normalized = String(active || 'all').toLowerCase();
  const activeFilter = normalized === 'true' || normalized === 'false' ? normalized : 'all';
  const mode = storageMode ? normalizeMode(storageMode) : null;
  const res = await pool.query(
    `${LIST_SQL}
     WHERE t.client_id = $1
       AND ($2::text = 'all' OR ($2::text = 'true' AND t.is_active = true) OR ($2::text = 'false' AND t.is_active = false))
       AND ($3::text IS NULL OR t.storage_mode = $3)
     ORDER BY t.is_system DESC, lower(t.name) ASC`,
    [clientId, activeFilter, mode]
  );
  return res.rows;
}

async function createFruitType({ clientId, userId, name, storageMode, priceUnit }) {
  const cleanName = normalizeName(name);
  const mode = normalizeMode(storageMode);
  const unit = normalizePriceUnit(priceUnit);
  try {
    const res = await pool.query(
      `INSERT INTO fruit_types (
         client_id, name, storage_mode, price_unit, is_system, created_by_user_id, updated_by_user_id
       )
       VALUES ($1, $2, $3, $4, false, $5, $5)
       RETURNING id`,
      [clientId, cleanName, mode, unit, userId || null]
    );
    const listed = await listFruitTypes({ clientId });
    return listed.find((row) => row.id === res.rows[0].id) || res.rows[0];
  } catch (error) {
    rethrowFruitTypeError(error);
  }
}

async function updateFruitType({ clientId, id, userId, name, storageMode, priceUnit }) {
  const current = await pool.query(
    `SELECT id, is_system, storage_mode, price_unit
     FROM fruit_types
     WHERE id = $1 AND client_id = $2`,
    [id, clientId]
  );
  if (!current.rows[0]) httpError('La fruta no existe.', 404);
  if (current.rows[0].is_system === true) {
    httpError('Aguacate es la fruta base y no se modifica.', 409);
  }
  const cleanName = normalizeName(name);
  const mode = normalizeMode(storageMode);
  const unit = normalizePriceUnit(priceUnit);
  if (unit !== current.rows[0].price_unit) {
    const priced = await pool.query(
      `SELECT 1
       FROM caliber_periods p
       JOIN calibers c ON c.period_id = p.id AND c.client_id = p.client_id
       WHERE p.fruit_type_id = $1
         AND p.client_id = $2
         AND c.price_per_kg IS NOT NULL
       LIMIT 1`,
      [id, clientId]
    );
    if (priced.rows[0]) {
      httpError('La unidad del precio no cambia porque ya hay precios guardados.', 409);
    }
  }
  if (mode !== current.rows[0].storage_mode) {
    const used = await pool.query(
      `SELECT 1
       WHERE EXISTS (
         SELECT 1 FROM fruit_lots WHERE fruit_type_id = $1 AND client_id = $2
       )
       OR EXISTS (
         SELECT 1 FROM caliber_periods WHERE fruit_type_id = $1 AND client_id = $2
       )`,
      [id, clientId]
    );
    if (used.rows[0]) {
      httpError('El modo no cambia porque esta fruta ya tiene lotes o calibres.', 409);
    }
  }
  try {
    const res = await pool.query(
      `UPDATE fruit_types
       SET name = $3,
           storage_mode = $4,
           price_unit = $5,
           updated_by_user_id = $6,
           updated_at = now()
       WHERE id = $1 AND client_id = $2
       RETURNING id`,
      [id, clientId, cleanName, mode, unit, userId || null]
    );
    if (!res.rows[0]) httpError('La fruta no existe.', 404);
    const listed = await listFruitTypes({ clientId });
    return listed.find((row) => row.id === id);
  } catch (error) {
    rethrowFruitTypeError(error);
  }
}

async function setFruitTypeActive({ clientId, id, userId, isActive }) {
  const current = await pool.query(
    `SELECT id, is_system
     FROM fruit_types
     WHERE id = $1 AND client_id = $2`,
    [id, clientId]
  );
  if (!current.rows[0]) httpError('La fruta no existe.', 404);
  if (current.rows[0].is_system === true && isActive === false) {
    httpError('Aguacate no se puede inactivar.', 409);
  }
  if (isActive === false) {
    const stock = await pool.query(
      `SELECT 1
       FROM fruit_stock_lines s
       JOIN fruit_lots l ON l.id = s.lot_id AND l.client_id = s.client_id
       WHERE l.client_id = $1
         AND l.fruit_type_id = $2
       LIMIT 1`,
      [clientId, id]
    );
    if (stock.rows[0]) {
      httpError('No se puede inactivar una fruta que todavía tiene existencias.', 409);
    }
  }
  await pool.query(
    `UPDATE fruit_types
     SET is_active = $3, updated_by_user_id = $4, updated_at = now()
     WHERE id = $1 AND client_id = $2`,
    [id, clientId, isActive === true, userId || null]
  );
  const listed = await listFruitTypes({ clientId });
  return listed.find((row) => row.id === id) || null;
}

module.exports = {
  listFruitTypes,
  createFruitType,
  updateFruitType,
  setFruitTypeActive,
};
