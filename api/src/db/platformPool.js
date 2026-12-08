'use strict';

const { basePool } = require('./poolProxy');

function isBegin(text) {
  return String(text || '').trim().split(/\s+/)[0].toUpperCase() === 'BEGIN';
}

/**
 * Conexión propia, fuera de la transacción del request.
 * app.platform=on solo vive aquí: login, sesiones, cron y superadministrador.
 * No se enciende en la conexión con la que una empresa lee sus datos.
 */
async function connect() {
  const client = await basePool.connect();
  await client.query('BEGIN');
  await client.query(`SELECT set_config('app.platform', 'on', true)`);
  return {
    query(text, params) {
      if (isBegin(text)) return Promise.resolve({ rows: [], rowCount: 0 });
      return client.query(text, params);
    },
    release() {
      return client.release();
    },
  };
}

async function query(text, params) {
  const client = await basePool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.platform', 'on', true)`);
    const result = await client.query(text, params);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { query, connect };
