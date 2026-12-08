const { pool } = require('../db');

const NAME_MAX = 80;

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function normalizeName(value) {
  const name = String(value || '').trim();
  if (!name || name.length > NAME_MAX) {
    httpError('El nombre del puesto es obligatorio y tiene hasta 80 caracteres.', 400);
  }
  return name;
}

function normalizeSortOrder(value, { required = false } = {}) {
  if (value === undefined || value === null || String(value).trim() === '') {
    if (required) httpError('El orden es obligatorio.', 400);
    return undefined;
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 9999) {
    httpError('El orden debe ser un entero entre 0 y 9999.', 400);
  }
  return n;
}

function normalizeActiveFilter(value) {
  const v = String(value || '').trim().toLowerCase();
  if (!v || v === 'true') return 'true';
  if (v === 'false') return 'false';
  if (v === 'all') return 'all';
  httpError('El filtro active debe ser true, false o all.', 400);
}

async function listJobPositions({ active = 'true' } = {}) {
  const filter = normalizeActiveFilter(active);
  const res = await pool.query(
    `SELECT id, name, sort_order, is_active, created_at, updated_at
     FROM job_positions
     WHERE ($1 = 'all' OR ($1 = 'true' AND is_active) OR ($1 = 'false' AND NOT is_active))
     ORDER BY sort_order ASC, lower(name) ASC`,
    [filter]
  );
  return res.rows;
}

async function createJobPosition({ userId, name, sortOrder }) {
  const cleanName = normalizeName(name);
  let order = normalizeSortOrder(sortOrder);
  if (order === undefined) {
    const max = await pool.query(`SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order FROM job_positions`);
    order = Number(max.rows[0].next_order);
  }
  try {
    const res = await pool.query(
      `INSERT INTO job_positions (name, sort_order, created_by_user_id, updated_by_user_id)
       VALUES ($1, $2, $3, $3)
       RETURNING id, name, sort_order, is_active, created_at, updated_at`,
      [cleanName, order, userId || null]
    );
    return res.rows[0];
  } catch (e) {
    if (e.code === '23505') httpError('Ya existe un puesto con ese nombre.', 409);
    throw e;
  }
}

async function updateJobPosition({ positionId, userId, name, sortOrder }) {
  const current = await pool.query(
    `SELECT id, name, sort_order, is_active FROM job_positions WHERE id = $1`,
    [positionId]
  );
  if (!current.rows[0]) return null;
  const cleanName = name === undefined ? current.rows[0].name : normalizeName(name);
  const order = sortOrder === undefined ? current.rows[0].sort_order : normalizeSortOrder(sortOrder, { required: true });
  try {
    const res = await pool.query(
      `UPDATE job_positions
       SET name = $2,
           sort_order = $3,
           updated_by_user_id = $4,
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, name, sort_order, is_active, created_at, updated_at`,
      [positionId, cleanName, order, userId || null]
    );
    return res.rows[0] || null;
  } catch (e) {
    if (e.code === '23505') httpError('Ya existe un puesto con ese nombre.', 409);
    throw e;
  }
}

async function setJobPositionActive({ positionId, userId, isActive }) {
  const res = await pool.query(
    `UPDATE job_positions
     SET is_active = $2,
         updated_by_user_id = $3,
         updated_at = NOW()
     WHERE id = $1
     RETURNING id, name, sort_order, is_active, created_at, updated_at`,
    [positionId, !!isActive, userId || null]
  );
  return res.rows[0] || null;
}

module.exports = {
  listJobPositions,
  createJobPosition,
  updateJobPosition,
  setJobPositionActive,
};
