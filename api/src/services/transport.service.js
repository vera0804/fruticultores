const { withTenantTransaction } = require('../db/tenantTxn');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function assertUuid(value, message) {
  const id = String(value || '').trim();
  if (!UUID_RE.test(id)) httpError(message, 400);
  return id;
}

function cleanText(value, { required, field, max }) {
  const text = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!text) {
    if (required) httpError(`Indique ${field}.`, 400);
    return null;
  }
  if (text.length > max) httpError(`${field} admite hasta ${max} caracteres.`, 400);
  return text;
}

function readDate(value, field, required) {
  const raw = String(value ?? '').trim();
  if (!raw) {
    if (required) httpError(`Indique ${field}.`, 400);
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) httpError(`${field} no es válida.`, 400);
  const [year, month, day] = raw.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    httpError(`${field} no es válida.`, 400);
  }
  return raw;
}

function readPlate(value) {
  const plate = cleanText(value, { required: true, field: 'la placa', max: 20 });
  return plate.toUpperCase();
}

function readYear(value) {
  const raw = String(value ?? '').trim();
  if (!/^\d{4}$/.test(raw)) httpError('El año debe tener 4 dígitos.', 400);
  const year = Number(raw);
  if (year < 1970 || year > 2100) httpError('El año debe estar entre 1970 y 2100.', 400);
  return year;
}

async function nextGuideNumber(db, clientId) {
  await db.query(
    `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
    ['transport-guide', String(clientId)]
  );
  const stamp = await db.query(
    `SELECT to_char(now() AT TIME ZONE 'America/Costa_Rica', 'YYYYMMDDHH24MI') AS stamp`
  );
  const base = `GT${stamp.rows[0].stamp}`;
  for (let n = 0; n < 50; n += 1) {
    const code = n === 0 ? base : `${base}-${n}`;
    const exists = await db.query(
      `SELECT 1
       FROM transport_guides
       WHERE client_id = $1 AND lower(guide_number) = lower($2)`,
      [clientId, code]
    );
    if (!exists.rows[0]) return code;
  }
  httpError('No se pudo asignar el número de guía.', 409);
}

async function readDriver(db, clientId, driverId) {
  const id = assertUuid(driverId, 'Seleccione el chofer.');
  const row = await db.query(
    `SELECT w.id,
            concat_ws(' ', w.first_name, w.last_name_1, w.last_name_2) AS name,
            w.is_active
     FROM workers w
     WHERE w.id = $1
       AND w.client_id = $2
       AND EXISTS (
         SELECT 1
         FROM worker_job_positions wp
         JOIN job_positions p ON p.id = wp.job_position_id
         WHERE wp.worker_id = w.id
           AND wp.client_id = w.client_id
           AND lower(btrim(p.name)) = 'chofer'
       )`,
    [id, clientId]
  );
  if (!row.rows[0]) httpError('Seleccione un trabajador con puesto de chofer.', 400);
  if (row.rows[0].is_active !== true) httpError('Ese chofer está inactivo.', 400);
  return row.rows[0];
}

async function readUnit(db, clientId, unitId, { allowInactiveId = null } = {}) {
  const id = assertUuid(unitId, 'Seleccione la unidad.');
  const row = await db.query(
    `SELECT id, plate, alias, is_active
     FROM transport_units
     WHERE id = $1 AND client_id = $2`,
    [id, clientId]
  );
  if (!row.rows[0]) httpError('Seleccione la unidad de transporte.', 400);
  if (row.rows[0].is_active !== true && row.rows[0].id !== allowInactiveId) {
    httpError('Esa unidad está inactiva.', 400);
  }
  return row.rows[0];
}

const PICK_TOTALS = `
  CASE
    WHEN EXISTS (
      SELECT 1 FROM fruit_pick_list_packs pk
      WHERE pk.pick_list_id = p.id AND pk.client_id = p.client_id
    ) THEN (
      SELECT COALESCE(SUM(pk.box_count), 0)
      FROM fruit_pick_list_packs pk
      WHERE pk.pick_list_id = p.id AND pk.client_id = p.client_id
    )
    ELSE (
      SELECT COALESCE(SUM(l.box_count), 0)
      FROM fruit_pick_list_lines l
      WHERE l.pick_list_id = p.id AND l.client_id = p.client_id
    )
  END::int AS box_count,
  CASE
    WHEN EXISTS (
      SELECT 1 FROM fruit_pick_list_packs pk
      WHERE pk.pick_list_id = p.id AND pk.client_id = p.client_id
    ) THEN (
      SELECT COALESCE(SUM(pk.gross_kg), 0)
      FROM fruit_pick_list_packs pk
      WHERE pk.pick_list_id = p.id AND pk.client_id = p.client_id
    )
    ELSE (
      SELECT COALESCE(SUM(l.gross_kg), 0)
      FROM fruit_pick_list_lines l
      WHERE l.pick_list_id = p.id AND l.client_id = p.client_id
    )
  END::text AS gross_kg
`;

async function loadPickSnapshot(db, clientId, pickId) {
  const id = assertUuid(pickId, 'Seleccione el alistado.');
  const row = await db.query(
    `SELECT p.id,
            p.pick_number,
            p.customer_id,
            p.customer_name,
            p.status,
            p.purchase_order_on::text AS purchase_order_on,
            p.purchase_order_number,
            ${PICK_TOTALS}
     FROM fruit_pick_lists p
     WHERE p.id = $1 AND p.client_id = $2
     FOR UPDATE`,
    [id, clientId]
  );
  const pick = row.rows[0];
  if (!pick || pick.status !== 'ready') {
    httpError('Solo se puede incluir un alistado finalizado.', 400);
  }
  const boxes = Number(pick.box_count);
  const gross = Number(pick.gross_kg);
  if (!Number.isInteger(boxes) || boxes < 1 || !(gross > 0)) {
    httpError(`El alistado ${pick.pick_number} no tiene cajas ni peso bruto.`, 400);
  }
  return pick;
}

async function loadCaliberDetails(db, clientId, pickIds) {
  const ids = [...new Set(pickIds.filter(Boolean).map((id) => String(id)))];
  const byPick = new Map();
  if (!ids.length) return byPick;
  const packs = await db.query(
    `SELECT pick_list_id::text AS pick_list_id,
            caliber_name,
            box_count
     FROM fruit_pick_list_packs
     WHERE client_id = $1
       AND pick_list_id = ANY($2::uuid[])
       AND box_count >= 1
     ORDER BY sort_order, caliber_name`,
    [clientId, ids]
  );
  for (const row of packs.rows) {
    const list = byPick.get(row.pick_list_id) || [];
    list.push({ caliber_name: row.caliber_name, box_count: Number(row.box_count) });
    byPick.set(row.pick_list_id, list);
  }
  const missing = ids.filter((id) => !byPick.has(id));
  if (!missing.length) return byPick;
  const lines = await db.query(
    `SELECT pick_list_id::text AS pick_list_id,
            caliber_name,
            SUM(box_count)::int AS box_count
     FROM fruit_pick_list_lines
     WHERE client_id = $1
       AND pick_list_id = ANY($2::uuid[])
       AND box_count >= 1
     GROUP BY pick_list_id, caliber_name
     ORDER BY caliber_name`,
    [clientId, missing]
  );
  for (const row of lines.rows) {
    const list = byPick.get(row.pick_list_id) || [];
    list.push({ caliber_name: row.caliber_name, box_count: Number(row.box_count) });
    byPick.set(row.pick_list_id, list);
  }
  return byPick;
}

async function assertPickFree(db, clientId, pickId, guideId) {
  const taken = await db.query(
    `SELECT g.guide_number
     FROM transport_guide_lines l
     JOIN transport_guides g ON g.id = l.guide_id AND g.client_id = l.client_id
     WHERE l.pick_list_id = $1
       AND l.client_id = $2
       AND g.voided_at IS NULL
       AND ($3::uuid IS NULL OR g.id <> $3)
     LIMIT 1`,
    [pickId, clientId, guideId]
  );
  if (taken.rows[0]) {
    httpError(`Ese alistado ya está en la guía ${taken.rows[0].guide_number}.`, 409);
  }
}

async function replaceGuideLines(db, clientId, guideId, bodyLines) {
  if (!Array.isArray(bodyLines) || bodyLines.length === 0) {
    httpError('Agregue al menos un pedido.', 400);
  }
  const seen = new Set();
  const pickIds = [];
  bodyLines.forEach((line) => {
    const pickId = String(line?.pickListId ?? line?.pick_list_id ?? '').trim();
    if (!pickId) return;
    if (seen.has(pickId)) httpError('Un alistado no puede repetirse en la misma guía.', 400);
    seen.add(pickId);
    pickIds.push(pickId);
  });
  if (!pickIds.length) httpError('Agregue al menos un pedido.', 400);
  pickIds.sort((a, b) => a.localeCompare(b));
  const snapshots = [];
  for (const pickId of pickIds) {
    const pick = await loadPickSnapshot(db, clientId, pickId);
    await assertPickFree(db, clientId, pick.id, guideId);
    snapshots.push(pick);
  }
  await db.query(
    `DELETE FROM transport_guide_lines WHERE guide_id = $1 AND client_id = $2`,
    [guideId, clientId]
  );
  for (let index = 0; index < snapshots.length; index += 1) {
    const pick = snapshots[index];
    await db.query(
      `INSERT INTO transport_guide_lines (
         client_id, guide_id, pick_list_id, pick_number, customer_id, customer_name,
         purchase_order_on, purchase_order_number, box_count, gross_kg,
         received_on, received_by_name, received_form, return_justification, sort_order
       )
       VALUES (
         $1, $2, $3, $4, $5, $6,
         $7::date, $8, $9, $10::numeric,
         NULL, NULL, NULL, NULL, $11
       )`,
      [
        clientId,
        guideId,
        pick.id,
        pick.pick_number,
        pick.customer_id,
        pick.customer_name,
        pick.purchase_order_on,
        pick.purchase_order_number,
        pick.box_count,
        pick.gross_kg,
        index,
      ]
    );
  }
}

async function loadGuide(db, clientId, guideId) {
  const header = await db.query(
    `SELECT id,
            guide_number,
            departure_on::text AS departure_on,
            driver_id,
            driver_name,
            unit_id,
            unit_plate,
            unit_alias,
            voided_at IS NOT NULL AS voided,
            to_char(created_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD HH24:MI') AS created_label
     FROM transport_guides
     WHERE id = $1 AND client_id = $2`,
    [guideId, clientId]
  );
  if (!header.rows[0]) return null;
  const lines = await db.query(
    `SELECT id,
            pick_list_id,
            pick_number,
            customer_id,
            customer_name,
            purchase_order_on::text AS purchase_order_on,
            purchase_order_number,
            box_count,
            gross_kg::text AS gross_kg,
            received_on::text AS received_on,
            received_by_name,
            received_form,
            return_justification,
            sort_order
     FROM transport_guide_lines
     WHERE guide_id = $1 AND client_id = $2
     ORDER BY sort_order, customer_name, pick_number`,
    [guideId, clientId]
  );
  const calibers = await loadCaliberDetails(db, clientId, lines.rows.map((line) => line.pick_list_id));
  return {
    ...header.rows[0],
    lines: lines.rows.map((line) => ({
      ...line,
      calibers: calibers.get(String(line.pick_list_id)) || [],
    })),
  };
}

function listState(row) {
  if (row.voided === true) return 'voided';
  const total = Number(row.line_count) || 0;
  const delivered = Number(row.delivered_count) || 0;
  const returned = Number(row.returned_count) || 0;
  const pending = total - delivered - returned;
  if (total === 0 || pending === total) return 'pending';
  if (pending > 0) return 'partial';
  if (returned === total) return 'returned';
  if (returned > 0) return 'mixed';
  return 'delivered';
}

async function listUnits({ clientId }) {
  return withTenantTransaction(clientId, async (db) => {
    const rows = await db.query(
      `SELECT id, plate, model, model_year, alias, is_active
       FROM transport_units
       WHERE client_id = $1
       ORDER BY is_active DESC, plate`,
      [clientId]
    );
    return rows.rows;
  });
}

async function saveUnit({ clientId, userId, unitId, body }) {
  const plate = readPlate(body?.plate);
  const model = cleanText(body?.model, { required: true, field: 'el modelo', max: 60 });
  const year = readYear(body?.modelYear ?? body?.model_year);
  const alias = cleanText(body?.alias, { field: 'El alias', max: 40 });
  return withTenantTransaction(clientId, async (db) => {
    if (!unitId) {
      const inserted = await db.query(
        `INSERT INTO transport_units (
           client_id, plate, model, model_year, alias, created_by_user_id, updated_by_user_id
         )
         VALUES ($1, $2, $3, $4, $5, $6, $6)
         RETURNING id, plate, model, model_year, alias, is_active`,
        [clientId, plate, model, year, alias, userId || null]
      );
      return inserted.rows[0];
    }
    const id = assertUuid(unitId, 'La unidad no es válida.');
    const updated = await db.query(
      `UPDATE transport_units
       SET plate = $3,
           model = $4,
           model_year = $5,
           alias = $6,
           updated_by_user_id = $7,
           updated_at = now()
       WHERE id = $1 AND client_id = $2
       RETURNING id, plate, model, model_year, alias, is_active`,
      [id, clientId, plate, model, year, alias, userId || null]
    );
    if (!updated.rows[0]) httpError('La unidad no existe.', 404);
    return updated.rows[0];
  });
}

async function setUnitActive({ clientId, userId, unitId, isActive }) {
  const id = assertUuid(unitId, 'La unidad no es válida.');
  if (typeof isActive !== 'boolean') httpError('Indique si la unidad queda activa.', 400);
  return withTenantTransaction(clientId, async (db) => {
    const updated = await db.query(
      `UPDATE transport_units
       SET is_active = $3,
           updated_by_user_id = $4,
           updated_at = now()
       WHERE id = $1 AND client_id = $2
       RETURNING id, plate, model, model_year, alias, is_active`,
      [id, clientId, isActive, userId || null]
    );
    if (!updated.rows[0]) httpError('La unidad no existe.', 404);
    return updated.rows[0];
  });
}

async function listDrivers({ clientId }) {
  return withTenantTransaction(clientId, async (db) => {
    const rows = await db.query(
      `SELECT w.id,
              concat_ws(' ', w.first_name, w.last_name_1, w.last_name_2) AS name
       FROM workers w
       WHERE w.client_id = $1
         AND w.is_active = true
         AND EXISTS (
           SELECT 1
           FROM worker_job_positions wp
           JOIN job_positions p ON p.id = wp.job_position_id
           WHERE wp.worker_id = w.id
             AND wp.client_id = w.client_id
             AND lower(btrim(p.name)) = 'chofer'
         )
       ORDER BY w.first_name, w.last_name_1, w.last_name_2`,
      [clientId]
    );
    return rows.rows;
  });
}

async function listAvailablePicks({ clientId, guideId }) {
  const currentId = guideId ? assertUuid(guideId, 'La guía no es válida.') : null;
  return withTenantTransaction(clientId, async (db) => {
    const rows = await db.query(
      `SELECT p.id,
              p.pick_number,
              p.customer_id,
              p.customer_name,
              p.purchase_order_on::text AS purchase_order_on,
              p.purchase_order_number,
              ${PICK_TOTALS}
       FROM fruit_pick_lists p
       WHERE p.client_id = $1
         AND p.status = 'ready'
         AND NOT EXISTS (
           SELECT 1
           FROM transport_guide_lines l
           JOIN transport_guides g ON g.id = l.guide_id AND g.client_id = l.client_id
           WHERE l.pick_list_id = p.id
             AND l.client_id = p.client_id
             AND g.voided_at IS NULL
             AND ($2::uuid IS NULL OR g.id <> $2)
         )
       ORDER BY p.customer_name, p.pick_number`,
      [clientId, currentId]
    );
    const ready = rows.rows.filter((row) => Number(row.box_count) >= 1 && Number(row.gross_kg) > 0);
    const calibers = await loadCaliberDetails(db, clientId, ready.map((row) => row.id));
    return ready.map((row) => ({
      ...row,
      calibers: calibers.get(String(row.id)) || [],
    }));
  });
}

async function listGuides({ clientId }) {
  return withTenantTransaction(clientId, async (db) => {
    const rows = await db.query(
      `SELECT g.id,
              g.guide_number,
              g.departure_on::text AS departure_on,
              g.driver_name,
              g.unit_plate,
              g.unit_alias,
              g.voided_at IS NOT NULL AS voided,
              (
                SELECT COUNT(*)
                FROM transport_guide_lines l
                WHERE l.guide_id = g.id AND l.client_id = g.client_id
              )::int AS line_count,
              (
                SELECT COUNT(*)
                FROM transport_guide_lines l
                WHERE l.guide_id = g.id AND l.client_id = g.client_id AND l.received_on IS NOT NULL
              )::int AS delivered_count,
              (
                SELECT COUNT(*)
                FROM transport_guide_lines l
                WHERE l.guide_id = g.id AND l.client_id = g.client_id AND l.return_justification IS NOT NULL
              )::int AS returned_count
       FROM transport_guides g
       WHERE g.client_id = $1
       ORDER BY g.created_at DESC, g.guide_number DESC`,
      [clientId]
    );
    return rows.rows.map((row) => ({ ...row, state: listState(row) }));
  });
}

async function getGuide({ clientId, guideId }) {
  const id = assertUuid(guideId, 'La guía no es válida.');
  return withTenantTransaction(clientId, async (db) => loadGuide(db, clientId, id));
}

async function saveGuide({ clientId, userId, guideId, body }) {
  const departureOn = readDate(body?.departureOn ?? body?.departure_on, 'La fecha de salida', true);
  return withTenantTransaction(clientId, async (db) => {
    let id = guideId ? assertUuid(guideId, 'La guía no es válida.') : null;
    let previousUnitId = null;
    if (id) {
      const current = await db.query(
        `SELECT id, voided_at, unit_id
         FROM transport_guides
         WHERE id = $1 AND client_id = $2
         FOR UPDATE`,
        [id, clientId]
      );
      if (!current.rows[0]) httpError('La guía no existe.', 404);
      if (current.rows[0].voided_at) httpError('Esta guía está anulada.', 409);
      previousUnitId = current.rows[0].unit_id;
    }
    const driver = await readDriver(db, clientId, body?.driverId ?? body?.driver_id);
    const unit = await readUnit(db, clientId, body?.unitId ?? body?.unit_id, { allowInactiveId: previousUnitId });
    if (!id) {
      const number = await nextGuideNumber(db, clientId);
      const inserted = await db.query(
        `INSERT INTO transport_guides (
           client_id, guide_number, departure_on, driver_id, driver_name,
           unit_id, unit_plate, unit_alias, created_by_user_id, updated_by_user_id
         )
         VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $9)
         RETURNING id`,
        [
          clientId,
          number,
          departureOn,
          driver.id,
          driver.name,
          unit.id,
          unit.plate,
          unit.alias,
          userId || null,
        ]
      );
      id = inserted.rows[0].id;
    } else {
      await db.query(
        `UPDATE transport_guides
         SET departure_on = $3::date,
             driver_id = $4,
             driver_name = $5,
             unit_id = $6,
             unit_plate = $7,
             unit_alias = $8,
             updated_by_user_id = $9,
             updated_at = now()
         WHERE id = $1 AND client_id = $2 AND voided_at IS NULL`,
        [id, clientId, departureOn, driver.id, driver.name, unit.id, unit.plate, unit.alias, userId || null]
      );
    }
    await replaceGuideLines(db, clientId, id, body?.lines);
    return loadGuide(db, clientId, id);
  });
}

async function voidGuide({ clientId, userId, guideId }) {
  const id = assertUuid(guideId, 'La guía no es válida.');
  return withTenantTransaction(clientId, async (db) => {
    const current = await db.query(
      `SELECT id, voided_at
       FROM transport_guides
       WHERE id = $1 AND client_id = $2
       FOR UPDATE`,
      [id, clientId]
    );
    if (!current.rows[0]) httpError('La guía no existe.', 404);
    if (current.rows[0].voided_at) httpError('Esta guía ya está anulada.', 409);
    await db.query(
      `UPDATE transport_guides
       SET voided_at = now(),
           updated_by_user_id = $3,
           updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [id, clientId, userId || null]
    );
    return loadGuide(db, clientId, id);
  });
}

async function assertPickNotOnGuide(db, clientId, pickId) {
  const taken = await db.query(
    `SELECT g.guide_number
     FROM transport_guide_lines l
     JOIN transport_guides g ON g.id = l.guide_id AND g.client_id = l.client_id
     WHERE l.pick_list_id = $1
       AND l.client_id = $2
       AND g.voided_at IS NULL
     LIMIT 1`,
    [pickId, clientId]
  );
  if (taken.rows[0]) {
    httpError(`Este alistado está en la guía ${taken.rows[0].guide_number}. Anule la guía antes de cambiar el alistado.`, 409);
  }
}

module.exports = {
  listUnits,
  saveUnit,
  setUnitActive,
  listDrivers,
  listAvailablePicks,
  listGuides,
  getGuide,
  saveGuide,
  voidGuide,
  assertPickNotOnGuide,
};
