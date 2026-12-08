'use strict';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function readRequestId(body) {
  const raw = String(body?.client_request_id ?? body?.clientRequestId ?? '').trim();
  if (!raw) return null;
  if (!UUID_RE.test(raw)) httpError('El identificador del envío no es válido.', 400);
  return raw.toLowerCase();
}

async function beginClientRequest(db, clientId, requestId) {
  if (!requestId) return null;
  await db.query(
    `SELECT pg_advisory_xact_lock(hashtext('client-write'), hashtext($1))`,
    [requestId]
  );
  const found = await db.query(
    `SELECT response
     FROM client_write_receipts
     WHERE client_id = $1 AND request_id = $2`,
    [clientId, requestId]
  );
  return found.rows[0] ? found.rows[0].response : null;
}

async function finishClientRequest(db, clientId, requestId, resource, response) {
  if (!requestId) return;
  await db.query(
    `INSERT INTO client_write_receipts (client_id, request_id, resource, response)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [clientId, requestId, resource, JSON.stringify(response)]
  );
}

module.exports = {
  readRequestId,
  beginClientRequest,
  finishClientRequest,
};
