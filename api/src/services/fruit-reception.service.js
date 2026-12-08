const { pool } = require('../db');
const { withTenantTransaction } = require('../db/tenantTxn');

const TARE_PER_BOX_CENTS = 150;
const WASTE_PER_BOX_CENTS = 50;
const RECEPTION_POSITION_NAME = 'Recepción de Fruta';

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function cents(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw || !/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ''] = raw.split('.');
  return Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
}

function fromCents(amount) {
  const whole = Math.floor(Math.abs(amount) / 100);
  const frac = String(Math.abs(amount) % 100).padStart(2, '0');
  return `${amount < 0 ? '-' : ''}${whole}.${frac}`;
}

function isWeightMode(mode) {
  return mode === 'calibers' || mode === 'kilos';
}

function quantityLabel(mode) {
  if (mode === 'units') return 'unidades';
  if (mode === 'boxes') return 'cajas';
  return 'kg';
}

function parsePositiveAmount(value, label) {
  const amount = cents(value);
  if (amount == null || amount <= 0) httpError(`${label} debe ser un número mayor que 0, con hasta 2 decimales.`, 400);
  if (amount > 99999999999999) httpError(`${label} supera el máximo permitido.`, 400);
  return amount;
}

function parseBoxCount(value) {
  const raw = String(value ?? '').trim();
  if (!/^\d+$/.test(raw)) httpError('El número de cajas debe ser un entero mayor que 0.', 400);
  const count = Number(raw);
  if (count < 1 || count > 10000) httpError('El número de cajas debe estar entre 1 y 10000.', 400);
  return count;
}

function parseReceivedAt(value) {
  const raw = String(value || '').trim();
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/);
  if (!match) httpError('La fecha y la hora de recepción no son válidas.', 400);
  let [, date, hour, minute] = match;
  if (hour === '24') hour = '00';
  const instant = new Date(`${date}T${hour}:${minute}:00-06:00`);
  if (Number.isNaN(instant.getTime())) httpError('La fecha y la hora de recepción no son válidas.', 400);
  if (instant.getTime() > Date.now() + 2 * 60 * 1000) {
    httpError('La fecha y la hora no pueden ser futuras.', 400);
  }
  return { date, time: `${hour}:${minute}`, iso: instant.toISOString() };
}

function parseBoxOwner(body) {
  const value = String(body?.boxOwner ?? body?.box_owner ?? '').trim();
  if (value !== 'asociacion' && value !== 'asociado') {
    httpError('Indique si las cajas son de la Asociación o del asociado.', 400);
  }
  return value;
}

const RECEPTION_SELECT = `
  l.id,
  l.lot_number,
  l.received_at AT TIME ZONE 'America/Costa_Rica' AS received_local,
  to_char(l.received_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD') AS received_date,
  to_char(l.received_at AT TIME ZONE 'America/Costa_Rica', 'HH24:MI') AS received_time,
  l.gross_kg::text AS gross_kg,
  l.box_count,
  l.box_owner,
  l.tare_kg::text AS tare_kg,
  l.waste_kg::text AS waste_kg,
  l.received_kg::text AS received_kg,
  l.return_qty::text AS return_qty,
  l.return_reason,
  l.return_note,
  t.id AS fruit_type_id,
  t.name AS fruit_name,
  t.storage_mode,
  a.id AS associate_id,
  COALESCE(NULLIF(TRIM(a.full_name), ''), NULLIF(TRIM(a.legal_name), ''), 'No asociado') AS associate_name,
  NULLIF(btrim(a.associate_number), '') AS associate_number,
  COALESCE(a.national_id, a.legal_id) AS associate_id_number,
  a.not_associate,
  w.id AS responsible_worker_id,
  concat_ws(' ', w.first_name, w.last_name_1, w.last_name_2) AS responsible_name,
  c.name AS organization_name,
  l.voided_at,
  (
    l.voided_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM fruit_selection_draft_lines d
      WHERE d.lot_id = l.id AND d.client_id = l.client_id
    )
    AND NOT EXISTS (
      SELECT 1 FROM fruit_selection_receipts r
      WHERE r.lot_id = l.id AND r.client_id = l.client_id AND r.voided_at IS NULL
    )
    AND NOT EXISTS (
      SELECT 1 FROM fruit_stock_lines s
      WHERE s.lot_id = l.id AND s.client_id = l.client_id AND s.caliber_id IS NOT NULL
    )
    AND NOT EXISTS (
      SELECT 1
      FROM fruit_pick_list_lines pl
      JOIN fruit_pick_lists p ON p.id = pl.pick_list_id AND p.client_id = pl.client_id
      WHERE pl.lot_id = l.id AND pl.client_id = l.client_id AND p.status <> 'voided'
    )
  ) AS can_change,
  CASE
    WHEN l.voided_at IS NOT NULL THEN 'anulado'
    WHEN t.storage_mode <> 'calibers' THEN NULL
    WHEN EXISTS (
      SELECT 1 FROM fruit_stock_lines s
      WHERE s.lot_id = l.id AND s.client_id = l.client_id AND s.caliber_id IS NOT NULL
    ) THEN 'clasificado'
    ELSE 'sin_clasificar'
  END AS stock_status
`;

function mapReception(row) {
  if (!row) return null;
  return {
    ...row,
    quantity_label: quantityLabel(row.storage_mode),
    weight_mode: isWeightMode(row.storage_mode),
  };
}

async function listReceptions({ clientId, limit, offset, date, code, fruitId, associate, responsible, status }) {
  const pageSize = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const pageOffset = Math.max(Number(offset) || 0, 0);
  const params = [clientId];
  let extra = '';
  const day = String(date || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    params.push(day);
    extra += ` AND (l.received_at AT TIME ZONE 'America/Costa_Rica')::date = $${params.length}::date`;
  }
  const lotCode = String(code || '').trim().replace(/[\\%_]/g, '\\$&');
  if (lotCode) {
    params.push(`%${lotCode}%`);
    extra += ` AND l.lot_number ILIKE $${params.length} ESCAPE '\\'`;
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(fruitId || ''))) {
    params.push(fruitId);
    extra += ` AND l.fruit_type_id = $${params.length}::uuid`;
  }
  const associateTerm = String(associate || '').trim().replace(/[\\%_]/g, '\\$&');
  if (associateTerm) {
    params.push(`%${associateTerm}%`);
    extra += ` AND (
      COALESCE(NULLIF(TRIM(a.full_name), ''), NULLIF(TRIM(a.legal_name), ''), 'No asociado') ILIKE $${params.length} ESCAPE '\\'
      OR COALESCE(a.national_id, a.legal_id, '') ILIKE $${params.length} ESCAPE '\\'
      OR COALESCE(a.associate_number, '') ILIKE $${params.length} ESCAPE '\\'
    )`;
  }
  const responsibleTerm = String(responsible || '').trim().replace(/[\\%_]/g, '\\$&');
  if (responsibleTerm) {
    params.push(`%${responsibleTerm}%`);
    extra += ` AND concat_ws(' ', w.first_name, w.last_name_1, w.last_name_2) ILIKE $${params.length} ESCAPE '\\'`;
  }
  const allowedStatus = new Set(['anulado', 'clasificado', 'sin_clasificar']);
  if (allowedStatus.has(String(status || ''))) {
    params.push(status);
    extra += ` AND (
      CASE
        WHEN l.voided_at IS NOT NULL THEN 'anulado'
        WHEN t.storage_mode <> 'calibers' THEN NULL
        WHEN EXISTS (
          SELECT 1 FROM fruit_stock_lines s
          WHERE s.lot_id = l.id AND s.client_id = l.client_id AND s.caliber_id IS NOT NULL
        ) THEN 'clasificado'
        ELSE 'sin_clasificar'
      END
    ) = $${params.length}`;
  }
  const fromSql = `
     FROM fruit_lots l
     JOIN fruit_types t ON t.id = l.fruit_type_id AND t.client_id = l.client_id
     JOIN associates a ON a.id = l.associate_id AND a.client_id = l.client_id
     JOIN workers w ON w.id = l.responsible_worker_id AND w.client_id = l.client_id
     JOIN clients c ON c.id = l.client_id
     WHERE l.client_id = $1
       AND l.received_at IS NOT NULL
       ${extra}`;
  const totalRes = await pool.query(`SELECT COUNT(*)::int AS total ${fromSql}`, params);
  const res = await pool.query(
    `SELECT ${RECEPTION_SELECT}
     ${fromSql}
     ORDER BY l.received_at DESC, l.lot_number DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, pageSize, pageOffset]
  );
  return {
    rows: res.rows.map(mapReception),
    total: totalRes.rows[0]?.total ?? 0,
    limit: pageSize,
    offset: pageOffset,
  };
}

async function getReception({ clientId, receptionId }) {
  const res = await pool.query(
    `SELECT ${RECEPTION_SELECT}
     FROM fruit_lots l
     JOIN fruit_types t ON t.id = l.fruit_type_id AND t.client_id = l.client_id
     JOIN associates a ON a.id = l.associate_id AND a.client_id = l.client_id
     JOIN workers w ON w.id = l.responsible_worker_id AND w.client_id = l.client_id
     JOIN clients c ON c.id = l.client_id
     WHERE l.client_id = $1
       AND l.id = $2
       AND l.received_at IS NOT NULL`,
    [clientId, receptionId]
  );
  return mapReception(res.rows[0]);
}

function parseClientRequestId(body) {
  const raw = String(body?.client_request_id ?? body?.clientRequestId ?? '').trim();
  if (!raw) return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(raw)) {
    httpError('El identificador de la recepción no es válido.', 400);
  }
  return raw.toLowerCase();
}

async function findReceptionByRequestId(clientId, requestId) {
  return withTenantTransaction(clientId, async (db) => {
    const found = await db.query(
      `SELECT id
       FROM fruit_lots
       WHERE client_id = $1 AND client_request_id = $2`,
      [clientId, requestId]
    );
    if (!found.rows[0]) return null;
    return readReception(db, clientId, found.rows[0].id);
  });
}

async function nextLotNumber(db, clientId, date, time) {
  await db.query(
    `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
    ['fruit-reception', String(clientId)]
  );
  const base = `R${date.replace(/-/g, '')}${time.replace(':', '')}`;
  for (let n = 0; n < 50; n += 1) {
    const code = n === 0 ? base : `${base}-${n}`;
    const exists = await db.query(
      `SELECT 1 FROM fruit_lots WHERE client_id = $1 AND lower(lot_number) = lower($2)`,
      [clientId, code]
    );
    if (!exists.rows[0]) return code;
  }
  httpError('No se pudo asignar el número de recepción.', 409);
}

async function buildReceptionFields(db, clientId, body) {
  const fruitTypeId = String(body?.fruitTypeId ?? body?.fruit_type_id ?? '').trim();
  const associateId = String(body?.associateId ?? body?.associate_id ?? '').trim();
  const workerId = String(body?.responsibleWorkerId ?? body?.responsible_worker_id ?? '').trim();
  if (!fruitTypeId) httpError('Seleccione la fruta.', 400);
  if (!associateId) httpError('Seleccione el asociado.', 400);
  if (!workerId) httpError('Seleccione el responsable.', 400);
  const when = parseReceivedAt(body?.receivedAt ?? body?.received_at);
  const boxCount = parseBoxCount(body?.boxCount ?? body?.box_count);
  const boxOwner = parseBoxOwner(body);
  const fruit = await db.query(
    `SELECT id, storage_mode
     FROM fruit_types
     WHERE id = $1 AND client_id = $2 AND is_active = true`,
    [fruitTypeId, clientId]
  );
  if (!fruit.rows[0]) httpError('Seleccione una fruta activa.', 400);
  const mode = fruit.rows[0].storage_mode;
  const associate = await db.query(
    `SELECT id FROM associates WHERE id = $1 AND client_id = $2 AND is_active = true`,
    [associateId, clientId]
  );
  if (!associate.rows[0]) httpError('Seleccione un asociado activo.', 400);
  const worker = await db.query(
    `SELECT w.id
     FROM workers w
     WHERE w.id = $1
       AND w.client_id = $2
       AND w.is_active = true
       AND EXISTS (
         SELECT 1
         FROM worker_job_positions wp
         JOIN job_positions p ON p.id = wp.job_position_id
         WHERE wp.worker_id = w.id
           AND wp.client_id = w.client_id
           AND lower(btrim(p.name)) = lower(btrim($3))
       )`,
    [workerId, clientId, RECEPTION_POSITION_NAME]
  );
  if (!worker.rows[0]) {
    httpError('El responsable debe ser un trabajador activo con el puesto Recepción de Fruta.', 400);
  }
  let gross = null;
  let tare = null;
  let waste = null;
  let receivedCents;
  let inventoryCents;
  if (isWeightMode(mode)) {
    receivedCents = parsePositiveAmount(body?.grossKg ?? body?.gross_kg, 'El peso bruto');
    const tareCents = boxCount * TARE_PER_BOX_CENTS;
    const wasteCents = boxCount * WASTE_PER_BOX_CENTS;
    const net = receivedCents - tareCents - wasteCents;
    if (net <= 0) {
      httpError('El peso neto debe ser mayor que 0. Revise el peso bruto y el número de cajas.', 400);
    }
    gross = fromCents(receivedCents);
    tare = fromCents(tareCents);
    waste = fromCents(wasteCents);
    inventoryCents = receivedCents - tareCents;
    receivedCents = net;
  } else if (mode === 'boxes') {
    receivedCents = boxCount * 100;
    inventoryCents = receivedCents;
  } else {
    receivedCents = parsePositiveAmount(body?.quantity ?? body?.received_kg, 'Las unidades');
    inventoryCents = receivedCents;
  }
  return {
    fruitTypeId,
    associateId,
    workerId,
    when,
    boxCount,
    boxOwner,
    gross,
    tare,
    waste,
    received: fromCents(receivedCents),
    inventory: fromCents(inventoryCents),
  };
}

async function assertReceptionMutable(db, clientId, lotId) {
  const current = await db.query(
    `SELECT id, voided_at
     FROM fruit_lots
     WHERE id = $1 AND client_id = $2 AND received_at IS NOT NULL
     FOR UPDATE`,
    [lotId, clientId]
  );
  if (!current.rows[0]) httpError('La recepción no existe.', 404);
  if (current.rows[0].voided_at) httpError('Esta recepción ya está anulada.', 409);
  const blocked = await db.query(
    `SELECT 1
     WHERE EXISTS (
         SELECT 1 FROM fruit_selection_draft_lines d
         WHERE d.lot_id = $1 AND d.client_id = $2
       )
        OR EXISTS (
         SELECT 1 FROM fruit_selection_receipts r
         WHERE r.lot_id = $1 AND r.client_id = $2 AND r.voided_at IS NULL
       )
        OR EXISTS (
         SELECT 1 FROM fruit_stock_lines s
         WHERE s.lot_id = $1 AND s.client_id = $2 AND s.caliber_id IS NOT NULL
       )
        OR EXISTS (
         SELECT 1
         FROM fruit_pick_list_lines pl
         JOIN fruit_pick_lists p ON p.id = pl.pick_list_id AND p.client_id = pl.client_id
         WHERE pl.lot_id = $1 AND pl.client_id = $2 AND p.status <> 'voided'
       )`,
    [lotId, clientId]
  );
  if (blocked.rows[0]) {
    httpError('Esta recepción ya está en selección o en un alistado. Anule esa etapa antes de cambiarla.', 409);
  }
}

async function replaceReceptionStock(db, clientId, lotId, userId, kilos, boxCount) {
  await db.query(
    `DELETE FROM fruit_stock_lines WHERE lot_id = $1 AND client_id = $2`,
    [lotId, clientId]
  );
  await db.query(
    `DELETE FROM fruit_lot_boxes WHERE lot_id = $1 AND client_id = $2`,
    [lotId, clientId]
  );
  await db.query(
    `INSERT INTO fruit_stock_lines (
       client_id, lot_id, location_kind, cold_room_id, caliber_id, kilos,
       created_by_user_id, updated_by_user_id
     )
     VALUES ($1, $2, 'boxes', NULL, NULL, $3::numeric, $4, $4)`,
    [clientId, lotId, kilos, userId || null]
  );
  await db.query(
    `INSERT INTO fruit_lot_boxes (client_id, lot_id, box_number, location_kind, cold_room_id)
     SELECT $1, $2, n, 'boxes', NULL
     FROM generate_series(1, $3) AS n`,
    [clientId, lotId, boxCount]
  );
}

async function readReception(db, clientId, lotId) {
  const saved = await db.query(
    `SELECT ${RECEPTION_SELECT}
     FROM fruit_lots l
     JOIN fruit_types t ON t.id = l.fruit_type_id AND t.client_id = l.client_id
     JOIN associates a ON a.id = l.associate_id AND a.client_id = l.client_id
     JOIN workers w ON w.id = l.responsible_worker_id AND w.client_id = l.client_id
     JOIN clients c ON c.id = l.client_id
     WHERE l.client_id = $1 AND l.id = $2`,
    [clientId, lotId]
  );
  return mapReception(saved.rows[0]);
}

async function createReception({ clientId, userId, body }) {
  const requestId = parseClientRequestId(body);
  if (requestId) {
    const existing = await findReceptionByRequestId(clientId, requestId);
    if (existing) return existing;
  }
  try {
    return await withTenantTransaction(clientId, async (db) => {
      if (requestId) {
        const again = await db.query(
          `SELECT id
           FROM fruit_lots
           WHERE client_id = $1 AND client_request_id = $2`,
          [clientId, requestId]
        );
        if (again.rows[0]) return readReception(db, clientId, again.rows[0].id);
      }
      const fields = await buildReceptionFields(db, clientId, body);
      const lotNumber = await nextLotNumber(db, clientId, fields.when.date, fields.when.time);
      const inserted = await db.query(
        `INSERT INTO fruit_lots (
           client_id, fruit_type_id, lot_number, associate_id, received_on, received_at,
           received_kg, gross_kg, box_count, tare_kg, waste_kg, responsible_worker_id,
           return_qty, return_reason, return_note, created_by_user_id, updated_by_user_id,
           client_request_id, box_owner
         )
         VALUES (
           $1, $2, $3, $4, $5::date, $6::timestamptz,
           $7::numeric, $8::numeric, $9, $10::numeric, $11::numeric, $12,
           $13::numeric, $14, $15, $16, $16, $17, $18
         )
         RETURNING id`,
        [
          clientId,
          fields.fruitTypeId,
          lotNumber,
          fields.associateId,
          fields.when.date,
          fields.when.iso,
          fields.received,
          fields.gross,
          fields.boxCount,
          fields.tare,
          fields.waste,
          fields.workerId,
          null,
          null,
          null,
          userId || null,
          requestId,
          fields.boxOwner,
        ]
      );
      await replaceReceptionStock(db, clientId, inserted.rows[0].id, userId, fields.inventory, fields.boxCount);
      return readReception(db, clientId, inserted.rows[0].id);
    });
  } catch (error) {
    if (error.code === '23505' && requestId) {
      const existing = await findReceptionByRequestId(clientId, requestId);
      if (existing) return existing;
    }
    throw error;
  }
}

async function updateReception({ clientId, userId, receptionId, body }) {
  return withTenantTransaction(clientId, async (db) => {
    await assertReceptionMutable(db, clientId, receptionId);
    const fields = await buildReceptionFields(db, clientId, body);
    await db.query(
      `UPDATE fruit_lots
       SET fruit_type_id = $3,
           associate_id = $4,
           received_on = $5::date,
           received_at = $6::timestamptz,
           received_kg = $7::numeric,
           gross_kg = $8::numeric,
           box_count = $9,
           tare_kg = $10::numeric,
           waste_kg = $11::numeric,
           responsible_worker_id = $12,
           return_qty = $13::numeric,
           return_reason = $14,
           return_note = $15,
           updated_by_user_id = $16,
           box_owner = $17,
           updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [
        receptionId,
        clientId,
        fields.fruitTypeId,
        fields.associateId,
        fields.when.date,
        fields.when.iso,
        fields.received,
        fields.gross,
        fields.boxCount,
        fields.tare,
        fields.waste,
        fields.workerId,
        null,
        null,
        null,
        userId || null,
        fields.boxOwner,
      ]
    );
    await replaceReceptionStock(db, clientId, receptionId, userId, fields.inventory, fields.boxCount);
    return readReception(db, clientId, receptionId);
  });
}

async function voidReception({ clientId, userId, receptionId }) {
  return withTenantTransaction(clientId, async (db) => {
    await assertReceptionMutable(db, clientId, receptionId);
    await db.query(
      `DELETE FROM fruit_stock_lines WHERE lot_id = $1 AND client_id = $2`,
      [receptionId, clientId]
    );
    await db.query(
      `DELETE FROM fruit_lot_boxes WHERE lot_id = $1 AND client_id = $2`,
      [receptionId, clientId]
    );
    await db.query(
      `DELETE FROM fruit_selection_draft_lines WHERE lot_id = $1 AND client_id = $2`,
      [receptionId, clientId]
    );
    await db.query(
      `UPDATE fruit_lots
       SET voided_at = now(), updated_by_user_id = $3, updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [receptionId, clientId, userId || null]
    );
    return readReception(db, clientId, receptionId);
  });
}

module.exports = {
  listReceptions,
  getReception,
  createReception,
  updateReception,
  voidReception,
};
