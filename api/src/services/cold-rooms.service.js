const { pool } = require('../db');

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function normalizeName(value) {
  const name = String(value || '').trim();
  if (!name) httpError('El nombre de la cámara es obligatorio.', 400);
  if (name.length > 80) httpError('El nombre de la cámara admite hasta 80 caracteres.', 400);
  return name;
}

function rethrowColdRoomError(error) {
  if (error.status) throw error;
  if (error.code === '23505') httpError('Ya existe una cámara con ese nombre.', 409);
  const message = String(error?.message || '').split('\n')[0].replace(/^ERROR:\s*/, '');
  if (message.includes('no pertenece')) httpError(message, 400);
  throw error;
}

async function listColdRooms({ clientId, active = 'all' } = {}) {
  const normalized = String(active || 'all').toLowerCase();
  const activeFilter = normalized === 'true' ? true : normalized === 'false' ? false : 'all';
  const res = await pool.query(
    `SELECT id, name, is_active, created_at, updated_at
     FROM cold_rooms
     WHERE client_id = $1
       AND ($2::text = 'all' OR is_active = $2::boolean)
     ORDER BY is_active DESC, lower(name) ASC`,
    [clientId, activeFilter]
  );
  return res.rows;
}

async function createColdRoom({ clientId, userId, name }) {
  const cleanName = normalizeName(name);
  try {
    const res = await pool.query(
      `INSERT INTO cold_rooms (client_id, name, created_by_user_id, updated_by_user_id)
       VALUES ($1, $2, $3, $3)
       RETURNING id, name, is_active, created_at, updated_at`,
      [clientId, cleanName, userId || null]
    );
    return res.rows[0];
  } catch (error) {
    rethrowColdRoomError(error);
  }
}

async function updateColdRoom({ clientId, id, userId, name }) {
  const cleanName = normalizeName(name);
  try {
    const res = await pool.query(
      `UPDATE cold_rooms
       SET name = $3, updated_by_user_id = $4, updated_at = now()
       WHERE id = $1 AND client_id = $2
       RETURNING id, name, is_active, created_at, updated_at`,
      [id, clientId, cleanName, userId || null]
    );
    if (!res.rows[0]) httpError('La cámara no existe.', 404);
    return res.rows[0];
  } catch (error) {
    rethrowColdRoomError(error);
  }
}

async function setColdRoomActive({ clientId, id, userId, isActive }) {
  if (isActive === false) {
    const stock = await pool.query(
      `SELECT 1
       FROM fruit_stock_lines
       WHERE client_id = $1
         AND cold_room_id = $2
       LIMIT 1`,
      [clientId, id]
    );
    if (stock.rows[0]) {
      httpError('No se puede inactivar una cámara que todavía tiene fruta.', 409);
    }
  }
  const res = await pool.query(
    `UPDATE cold_rooms
     SET is_active = $3, updated_by_user_id = $4, updated_at = now()
     WHERE id = $1 AND client_id = $2
     RETURNING id, name, is_active, created_at, updated_at`,
    [id, clientId, isActive === true, userId || null]
  );
  if (!res.rows[0]) httpError('La cámara no existe.', 404);
  return res.rows[0];
}

module.exports = {
  listColdRooms,
  createColdRoom,
  updateColdRoom,
  setColdRoomActive,
};
