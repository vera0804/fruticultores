const { pool } = require('../db');
const { assertNoOpenInventoryCount } = require('./fruit-inventory-count.service');
const { excludeDiscardStock, excludeDiscardName, isDiscardName } = require('./fruit-discard');

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function cents(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw || !/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ''] = raw.split('.');
  const padded = `${frac}00`.slice(0, 2);
  return Number(whole) * 100 + Number(padded);
}

function fromCents(amount) {
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${whole}.${frac}`;
}

function quantityWords(mode) {
  if (mode === 'units') return { subject: 'Las unidades', oblig: 'obligatorias' };
  if (mode === 'boxes') return { subject: 'Las cajas', oblig: 'obligatorias' };
  return { subject: 'Los kilos', oblig: 'obligatorios' };
}

function isQuantityMode(mode) {
  return mode === 'kilos' || mode === 'units' || mode === 'boxes';
}

function normalizeKilos(value, { required = false, mode = 'kilos' } = {}) {
  const words = quantityWords(mode);
  if (value === undefined || value === null || value === '') {
    if (required) httpError(`${words.subject} son ${words.oblig}.`, 400);
    return null;
  }
  const raw = String(value).trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    httpError(`${words.subject} deben ser un número mayor que 0, con hasta 2 decimales.`, 400);
  }
  const amount = cents(raw);
  if (amount == null || amount <= 0) httpError(`${words.subject} deben ser un número mayor que 0.`, 400);
  if (amount > 99999999999999) httpError(`${words.subject} superan el máximo permitido.`, 400);
  return fromCents(amount);
}

function normalizeDate(value, label) {
  const date = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) httpError(`${label} no es válida.`, 400);
  const [year, month, day] = date.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) {
    httpError(`${label} no es válida.`, 400);
  }
  return date;
}

function normalizeLotNumber(value) {
  const lotNumber = String(value || '').trim();
  if (!lotNumber) httpError('El número de lote es obligatorio.', 400);
  if (lotNumber.length > 40) httpError('El número de lote admite hasta 40 caracteres.', 400);
  return lotNumber;
}

function readPlace(body, prefix) {
  const kind = String(
    body[prefix ? `${prefix}LocationKind` : 'locationKind']
    ?? body[prefix ? `${prefix}_location_kind` : 'location_kind']
    ?? ''
  ).trim();
  if (kind !== 'chamber' && kind !== 'boxes') {
    httpError('Indique si la fruta va a una cámara o a cajas fuera de cámara.', 400);
  }
  if (kind === 'boxes') return { locationKind: 'boxes', coldRoomId: null };
  const coldRoomId = String(
    body[prefix ? `${prefix}ColdRoomId` : 'coldRoomId']
    ?? body[prefix ? `${prefix}_cold_room_id` : 'cold_room_id']
    ?? ''
  ).trim();
  if (!coldRoomId) httpError('Seleccione la cámara.', 400);
  return { locationKind: 'chamber', coldRoomId };
}

function samePlace(left, right) {
  return left.locationKind === right.locationKind
    && (left.coldRoomId || null) === (right.coldRoomId || null);
}

function parseBoxNumbers(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(',');
  const numbers = [];
  list.forEach((item) => {
    const raw = String(item ?? '').trim();
    if (!raw) return;
    if (!/^\d+$/.test(raw)) httpError('El número de caja no es válido.', 400);
    const number = Number(raw);
    if (number < 1 || number > 10000) httpError('El número de caja no es válido.', 400);
    if (!numbers.includes(number)) numbers.push(number);
  });
  numbers.sort((a, b) => a - b);
  return numbers;
}

async function boxesAtPlace(db, clientId, lotId, place) {
  const res = await db.query(
    `SELECT box_number
     FROM fruit_lot_boxes
     WHERE client_id = $1
       AND lot_id = $2
       AND location_kind = $3
       AND cold_room_id IS NOT DISTINCT FROM $4::uuid
       AND (
         classified_at IS NULL
         OR NOT EXISTS (
           SELECT 1
           FROM fruit_selection_receipts r
           WHERE r.lot_id = fruit_lot_boxes.lot_id
             AND r.client_id = fruit_lot_boxes.client_id
             AND r.voided_at IS NULL
         )
       )
     ORDER BY box_number`,
    [clientId, lotId, place.locationKind, place.coldRoomId]
  );
  return res.rows.map((row) => Number(row.box_number));
}

async function assertNoSelectionDraft(db, clientId, lotId) {
  const res = await db.query(
    `SELECT 1
     FROM fruit_selection_draft_lines
     WHERE lot_id = $1 AND client_id = $2
     LIMIT 1`,
    [lotId, clientId]
  );
  if (res.rows[0]) {
    httpError('Este lote está en selección. En inventario sigue sin clasificar hasta emitir el recibo.', 409);
  }
}

async function assertNoSelectionReceipt(db, clientId, lotId) {
  const res = await db.query(
    `SELECT 1
     FROM fruit_selection_receipts
     WHERE lot_id = $1 AND client_id = $2
     LIMIT 1`,
    [lotId, clientId]
  );
  if (res.rows[0]) httpError('Este lote ya tiene recibo de selección.', 409);
}

function boxesForMove(available, kilos, sourceKilos) {
  const movingAll = cents(kilos) === cents(sourceKilos);
  if (movingAll) return available;
  if (available.length <= 1) return [];
  const moved = cents(kilos);
  const total = cents(sourceKilos);
  let count = total > 0 ? Math.round((available.length * moved) / total) : 1;
  count = Math.min(available.length - 1, Math.max(1, count));
  return available.slice(0, count);
}

async function moveLabeledBoxes(db, { clientId, lotId, from, to, kilos, sourceKilos, requested }) {
  const available = await boxesAtPlace(db, clientId, lotId, from);
  if (available.length === 0) return;
  const asked = Array.isArray(requested) ? requested : [];
  let selected = asked.length ? asked.filter((number) => available.includes(number)) : boxesForMove(available, kilos, sourceKilos);
  if (asked.length) {
    if (selected.length !== asked.length || selected.length === 0) {
      httpError('Esas cajas no están en el lugar de origen.', 400);
    }
    const movingAll = cents(kilos) === cents(sourceKilos);
    if (movingAll && selected.length !== available.length) {
      httpError('Para mover toda la fruta, el origen debe quedar sin cajas.', 400);
    }
    if (!movingAll && selected.length === available.length) {
      httpError('Para mover una parte, deje fruta en el lugar de origen.', 400);
    }
  }
  if (!selected.length) return;
  await db.query(
    `UPDATE fruit_lot_boxes
     SET location_kind = $4,
         cold_room_id = $5,
         updated_at = now()
     WHERE client_id = $1
       AND lot_id = $2
       AND box_number = ANY($3::int[])`,
    [clientId, lotId, selected, to.locationKind, to.coldRoomId]
  );
}

function rethrowFruitError(error) {
  if (error.status) throw error;
  if (error.code === '23505') {
    const constraint = String(error.constraint || '');
    if (constraint.includes('stock')) {
      httpError('No se pudo guardar esa clasificación en el lugar indicado.', 409);
    }
    httpError('Ya existe un lote con ese número.', 409);
  }
  if (error.code === '22P02') httpError('Hay un identificador que no es válido.', 400);
  const message = String(error?.message || '').split('\n')[0].replace(/^ERROR:\s*/, '');
  if (message.includes('deben sumar')) httpError(message, 409);
  if (message.includes('no pertenece') || message.includes('no puede')) httpError(message, 400);
  throw error;
}

async function withDb(work) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await db.query('ROLLBACK');
    } catch {
      /* La transacción del request ya quedó abortada. */
    }
    rethrowFruitError(error);
  } finally {
    db.release();
  }
}

async function assertBalanced(db, clientId, lotId) {
  const res = await db.query(
    `SELECT (
        l.received_kg
        + COALESCE(l.waste_kg, 0)
        + COALESCE((
            SELECT r.adjustment_kg
            FROM fruit_selection_receipts r
            WHERE r.lot_id = l.id
              AND r.client_id = l.client_id
              AND r.voided_at IS NULL
          ), 0)
      ) = COALESCE((
        SELECT SUM(s.kilos)
        FROM fruit_stock_lines s
        WHERE s.lot_id = l.id
          AND s.client_id = l.client_id
      ), 0) AS ok
     FROM fruit_lots l
     WHERE l.id = $1 AND l.client_id = $2`,
    [lotId, clientId]
  );
  if (!res.rows[0]) httpError('El lote no existe.', 404);
  if (res.rows[0].ok !== true) {
    httpError('La cantidad guardada debe sumar el peso de la fruta, sin la merma prevista del pago.', 409);
  }
}

async function assertActiveAssociate(db, clientId, associateId) {
  const res = await db.query(
    `SELECT id
     FROM associates
     WHERE id = $1 AND client_id = $2 AND is_active = true`,
    [associateId, clientId]
  );
  if (!res.rows[0]) httpError('Seleccione un asociado activo.', 400);
}

async function assertActivePlace(db, clientId, place) {
  if (place.locationKind === 'boxes') return;
  const res = await db.query(
    `SELECT id
     FROM cold_rooms
     WHERE id = $1 AND client_id = $2 AND is_active = true`,
    [place.coldRoomId, clientId]
  );
  if (!res.rows[0]) httpError('Seleccione una cámara activa.', 400);
}

async function assertCaliberForDate(db, clientId, caliberId, receivedOn, fruitTypeId) {
  const res = await db.query(
    `SELECT c.id, c.name
     FROM calibers c
     JOIN caliber_periods p ON p.id = c.period_id AND p.client_id = c.client_id
     WHERE c.id = $1
       AND c.client_id = $2
       AND p.fruit_type_id = $4
       AND c.is_active = true
       AND $3::date BETWEEN p.starts_on AND COALESCE(p.ends_on, 'infinity'::date)`,
    [caliberId, clientId, receivedOn, fruitTypeId]
  );
  if (!res.rows[0]) {
    httpError('Ese calibre no está vigente para la fecha de recepción del lote.', 400);
  }
  if (isDiscardName(res.rows[0].name)) {
    httpError('El desecho no forma parte del inventario.', 400);
  }
}

async function lockLot(db, clientId, lotId) {
  const res = await db.query(
    `SELECT id, lot_number, associate_id, fruit_type_id,
            received_on::text AS received_on, received_kg::text AS received_kg,
            voided_at
     FROM fruit_lots
     WHERE id = $1 AND client_id = $2
     FOR UPDATE`,
    [lotId, clientId]
  );
  if (!res.rows[0]) httpError('El lote no existe.', 404);
  if (res.rows[0].voided_at) httpError('Esta recepción está anulada.', 409);
  return res.rows[0];
}

async function lockLine(db, clientId, lotId, place, caliberId) {
  const res = await db.query(
    `SELECT id, kilos::text AS kilos, location_kind, cold_room_id, caliber_id
     FROM fruit_stock_lines
     WHERE client_id = $1
       AND lot_id = $2
       AND location_kind = $3
       AND cold_room_id IS NOT DISTINCT FROM $4::uuid
       AND caliber_id IS NOT DISTINCT FROM $5::uuid
     FOR UPDATE`,
    [clientId, lotId, place.locationKind, place.coldRoomId, caliberId]
  );
  return res.rows[0] || null;
}

async function addKilos(db, { clientId, userId, lotId, place, caliberId, kilos }) {
  const existing = await lockLine(db, clientId, lotId, place, caliberId);
  if (existing) {
    await db.query(
      `UPDATE fruit_stock_lines
       SET kilos = kilos + $3::numeric,
           updated_by_user_id = $4,
           updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [existing.id, clientId, kilos, userId || null]
    );
    return;
  }
  await db.query(
    `INSERT INTO fruit_stock_lines (
       client_id, lot_id, location_kind, cold_room_id, caliber_id, kilos,
       created_by_user_id, updated_by_user_id
     )
     VALUES ($1, $2, $3, $4, $5, $6::numeric, $7, $7)`,
    [
      clientId,
      lotId,
      place.locationKind,
      place.coldRoomId,
      caliberId,
      kilos,
      userId || null,
    ]
  );
}

async function removeKilos(db, { clientId, userId, line, kilos, mode = 'kilos' }) {
  const available = cents(line.kilos);
  const amount = cents(kilos);
  if (available == null || amount == null || amount > available) {
    httpError(`${quantityWords(mode).subject} superan lo disponible en ese lugar.`, 400);
  }
  if (amount === available) {
    await db.query(
      `DELETE FROM fruit_stock_lines
       WHERE id = $1 AND client_id = $2`,
      [line.id, clientId]
    );
    return;
  }
  await db.query(
    `UPDATE fruit_stock_lines
     SET kilos = kilos - $3::numeric,
         updated_by_user_id = $4,
         updated_at = now()
     WHERE id = $1 AND client_id = $2 AND kilos >= $3::numeric`,
    [line.id, clientId, kilos, userId || null]
  );
}

function kgText(value) {
  const amount = cents(value);
  return fromCents(amount || 0);
}

function pivotLines(rows) {
  const map = new Map();
  rows.forEach((row) => {
    const key = row.caliber_id || 'unclassified';
    if (!map.has(key)) {
      map.set(key, {
        key,
        caliber_id: row.caliber_id,
        name: row.caliber_id ? (row.caliber_name || 'Calibre') : 'Sin clasificar',
        total: 0,
        boxes: 0,
        by_chamber: {},
      });
    }
    const item = map.get(key);
    const amount = cents(row.kilos) || 0;
    item.total += amount;
    if (row.location_kind === 'boxes') item.boxes += amount;
    else item.by_chamber[row.cold_room_id] = (item.by_chamber[row.cold_room_id] || 0) + amount;
  });
  return [...map.values()]
    .map((item) => ({
      key: item.key,
      caliber_id: item.caliber_id,
      name: item.name,
      total_kg: fromCents(item.total),
      boxes_kg: fromCents(item.boxes),
      by_chamber: Object.fromEntries(
        Object.entries(item.by_chamber).map(([id, amount]) => [id, fromCents(amount)])
      ),
    }))
    .sort((a, b) => {
      if (a.key === 'unclassified') return 1;
      if (b.key === 'unclassified') return -1;
      return a.name.localeCompare(b.name, 'es', { numeric: true });
    });
}

const ASSOCIATE_NAME_SQL = `
  COALESCE(
    CASE
      WHEN a.person_type = 'juridico' THEN NULLIF(btrim(a.legal_name), '')
      ELSE NULLIF(btrim(a.full_name), '')
    END,
    'Asociado'
  )
`;

function quantityTotals(rows) {
  let total = 0;
  let boxes = 0;
  const byChamber = {};
  rows.forEach((row) => {
    const amount = cents(row.kilos) || 0;
    total += amount;
    if (row.location_kind === 'boxes') boxes += amount;
    else byChamber[row.cold_room_id] = (byChamber[row.cold_room_id] || 0) + amount;
  });
  if (total <= 0) return [];
  return [{
    key: 'quantity',
    caliber_id: null,
    name: 'Total',
    total_kg: fromCents(total),
    boxes_kg: fromCents(boxes),
    by_chamber: Object.fromEntries(
      Object.entries(byChamber).map(([id, amount]) => [id, fromCents(amount)])
    ),
  }];
}

async function listSummary({ clientId }) {
  const chambers = await pool.query(
    `SELECT DISTINCT r.id, r.name, r.is_active
     FROM cold_rooms r
     LEFT JOIN fruit_stock_lines s
       ON s.cold_room_id = r.id
      AND s.client_id = r.client_id
     WHERE r.client_id = $1
       AND (r.is_active = true OR s.id IS NOT NULL)
     ORDER BY r.name ASC`,
    [clientId]
  );
  const fruits = await pool.query(
    `SELECT t.id, t.name, t.storage_mode, t.is_system, t.is_active
     FROM fruit_types t
     WHERE t.client_id = $1
       AND (
         t.is_active = true
         OR EXISTS (
           SELECT 1
           FROM fruit_lots l
           JOIN fruit_stock_lines s ON s.lot_id = l.id AND s.client_id = l.client_id
           WHERE l.fruit_type_id = t.id
             AND l.client_id = t.client_id
         )
       )
     ORDER BY t.is_system DESC, lower(t.name) ASC`,
    [clientId]
  );
  const lines = await pool.query(
    `SELECT f.fruit_type_id,
            s.caliber_id,
            c.name AS caliber_name,
            p.starts_on::text AS period_starts_on,
            p.ends_on::text AS period_ends_on,
            s.location_kind,
            s.cold_room_id,
            a.id AS associate_id,
            ${ASSOCIATE_NAME_SQL} AS associate_name,
            NULLIF(btrim(a.associate_number), '') AS associate_number,
            a.not_associate,
            SUM(s.kilos)::text AS kilos
     FROM fruit_stock_lines s
     JOIN fruit_lots f ON f.id = s.lot_id AND f.client_id = s.client_id
     JOIN associates a ON a.id = f.associate_id AND a.client_id = f.client_id
     LEFT JOIN calibers c ON c.id = s.caliber_id AND c.client_id = s.client_id
     LEFT JOIN caliber_periods p ON p.id = c.period_id AND p.client_id = c.client_id
     WHERE s.client_id = $1
       AND s.location_kind IN ('boxes', 'chamber')
       AND ${excludeDiscardStock('s')}
     GROUP BY f.fruit_type_id, s.caliber_id, c.name, p.starts_on, p.ends_on, s.location_kind, s.cold_room_id,
              a.id, a.person_type, a.legal_name, a.full_name, a.not_associate, a.associate_number`,
    [clientId]
  );
  const byFruit = new Map();
  lines.rows.forEach((row) => {
    if (!byFruit.has(row.fruit_type_id)) byFruit.set(row.fruit_type_id, []);
    byFruit.get(row.fruit_type_id).push(row);
  });
  return {
    chambers: chambers.rows,
    fruits: fruits.rows.map((fruit) => {
      const fruitLines = byFruit.get(fruit.id) || [];
      return {
        ...fruit,
        rows: isQuantityMode(fruit.storage_mode) ? quantityTotals(fruitLines) : pivotLines(fruitLines),
        lines: fruitLines.map((row) => ({
          caliber_id: row.caliber_id,
          caliber_name: row.caliber_name,
          period_starts_on: row.period_starts_on,
          period_ends_on: row.period_ends_on,
          location_kind: row.location_kind,
          cold_room_id: row.cold_room_id,
          associate_id: row.associate_id,
          associate_name: row.associate_name,
          associate_number: row.associate_number || null,
          not_associate: row.not_associate === true,
          kilos: row.kilos,
        })),
      };
    }),
  };
}

async function calibersForDate(clientId, receivedOn, fruitTypeId) {
  const res = await pool.query(
    `SELECT c.id, c.name
     FROM calibers c
     JOIN caliber_periods p ON p.id = c.period_id AND p.client_id = c.client_id
     WHERE c.client_id = $1
       AND p.fruit_type_id = $3
       AND c.is_active = true
       AND ${excludeDiscardName('c')}
       AND $2::date BETWEEN p.starts_on AND COALESCE(p.ends_on, 'infinity'::date)
     ORDER BY c.name ASC`,
    [clientId, receivedOn, fruitTypeId]
  );
  return res.rows;
}

async function listStock({ clientId, classification, fruitTypeId }) {
  const fruitId = String(fruitTypeId || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(fruitId)) httpError('Seleccione la fruta.', 400);
  const fruit = await pool.query(
    `SELECT id, name, storage_mode
     FROM fruit_types
     WHERE id = $1 AND client_id = $2`,
    [fruitId, clientId]
  );
  if (!fruit.rows[0]) httpError('La fruta no existe.', 404);
  const storageMode = fruit.rows[0].storage_mode;
  const value = String(classification || '').trim();
  const quantityMode = isQuantityMode(storageMode);
  const quantityRequest = value === 'quantity' || value === 'kilos';
  const unclassified = value === 'unclassified' || quantityRequest;
  if (quantityRequest && !quantityMode) {
    httpError('Esa fruta se clasifica por calibres.', 400);
  }
  if (!quantityRequest && quantityMode) {
    const where = storageMode === 'units' ? 'unidades' : storageMode === 'boxes' ? 'cajas' : 'kilos';
    httpError(`Esa fruta se guarda por ${where}, sin calibres.`, 400);
  }
  if (!unclassified && !/^[0-9a-f-]{36}$/i.test(value)) {
    httpError('Seleccione un calibre o la fruta sin clasificar.', 400);
  }
  const caliberId = unclassified ? null : value;
  const lines = await pool.query(
    `SELECT f.id AS lot_id,
            f.lot_number,
            f.associate_id,
            ${ASSOCIATE_NAME_SQL} AS associate_name,
            NULLIF(btrim(a.associate_number), '') AS associate_number,
            a.not_associate,
            f.received_on::text AS received_on,
            f.received_kg::text AS received_kg,
            s.location_kind,
            s.cold_room_id,
            r.name AS cold_room_name,
            s.kilos::text AS kilos,
            NOT EXISTS (
              SELECT 1
              FROM fruit_stock_lines classified
              WHERE classified.lot_id = f.id
                AND classified.client_id = f.client_id
                AND classified.caliber_id IS NOT NULL
            ) AS fully_unclassified,
            EXISTS (
              SELECT 1
              FROM fruit_selection_draft_lines d
              WHERE d.lot_id = f.id AND d.client_id = f.client_id
            ) AS selection_in_progress
     FROM fruit_stock_lines s
     JOIN fruit_lots f ON f.id = s.lot_id AND f.client_id = s.client_id
     JOIN associates a ON a.id = f.associate_id AND a.client_id = f.client_id
     LEFT JOIN cold_rooms r ON r.id = s.cold_room_id AND r.client_id = s.client_id
     WHERE s.client_id = $1
       AND f.fruit_type_id = $2
       AND s.location_kind IN ('boxes', 'chamber')
       AND ${excludeDiscardStock('s')}
       AND s.caliber_id IS NOT DISTINCT FROM $3::uuid
     ORDER BY f.received_on DESC, f.lot_number ASC, r.name ASC NULLS LAST`,
    [clientId, fruitId, caliberId]
  );

  const lots = new Map();
  lines.rows.forEach((row) => {
    if (!lots.has(row.lot_id)) {
      lots.set(row.lot_id, {
        id: row.lot_id,
        lot_number: row.lot_number,
        associate_id: row.associate_id,
        associate_name: row.associate_name,
        associate_number: row.associate_number || null,
        not_associate: row.not_associate === true,
        received_on: row.received_on,
        received_kg: kgText(row.received_kg),
        fully_unclassified: row.fully_unclassified === true,
        selection_in_progress: row.selection_in_progress === true,
        places: [],
        lineRows: [],
      });
    }
    const lot = lots.get(row.lot_id);
    lot.places.push({
      location_kind: row.location_kind,
      cold_room_id: row.cold_room_id,
      cold_room_name: row.cold_room_name,
      kilos: kgText(row.kilos),
      box_numbers: [],
    });
    lot.lineRows.push(row);
  });

  const lotIds = [...lots.keys()];
  if (lotIds.length > 0) {
    const boxes = await pool.query(
      `SELECT lot_id, box_number, location_kind, cold_room_id
       FROM fruit_lot_boxes
       WHERE client_id = $1
         AND lot_id = ANY($2::uuid[])
       ORDER BY box_number`,
      [clientId, lotIds]
    );
    boxes.rows.forEach((box) => {
      const lot = lots.get(box.lot_id);
      const place = lot?.places.find((item) => (
        item.location_kind === box.location_kind
        && (item.cold_room_id || null) === (box.cold_room_id || null)
      ));
      if (place) place.box_numbers.push(Number(box.box_number));
    });
  }

  const caliberCache = new Map();
  const result = [];
  for (const lot of lots.values()) {
    if (!caliberCache.has(lot.received_on)) {
      caliberCache.set(
        lot.received_on,
        storageMode === 'calibers'
          ? await calibersForDate(clientId, lot.received_on, fruitId)
          : []
      );
    }
    const pivoted = pivotLines(lot.lineRows.map((row) => ({
      caliber_id: caliberId,
      caliber_name: unclassified ? 'Sin clasificar' : null,
      location_kind: row.location_kind,
      cold_room_id: row.cold_room_id,
      kilos: row.kilos,
    })));
    const totals = pivoted[0] || {
      total_kg: '0.00',
      boxes_kg: '0.00',
      by_chamber: {},
    };
    result.push({
      id: lot.id,
      lot_number: lot.lot_number,
      associate_id: lot.associate_id,
      associate_name: lot.associate_name,
      not_associate: lot.not_associate,
      received_on: lot.received_on,
      received_kg: lot.received_kg,
      fully_unclassified: lot.fully_unclassified,
      selection_in_progress: lot.selection_in_progress,
      total_kg: totals.total_kg,
      boxes_kg: totals.boxes_kg,
      by_chamber: totals.by_chamber,
      places: lot.places,
      calibers: caliberCache.get(lot.received_on),
    });
  }

  let name = quantityRequest ? fruit.rows[0].name : 'Sin clasificar';
  if (!unclassified) {
    const caliber = await pool.query(
      `SELECT c.name
       FROM calibers c
       JOIN caliber_periods p ON p.id = c.period_id AND p.client_id = c.client_id
       WHERE c.id = $1
         AND c.client_id = $2
         AND p.fruit_type_id = $3`,
      [caliberId, clientId, fruitId]
    );
    if (!caliber.rows[0]) httpError('El calibre no corresponde a esta fruta.', 404);
    name = caliber.rows[0].name;
  }

  const summary = await listSummary({ clientId });
  const summaryFruit = (summary.fruits || []).find((item) => item.id === fruitId);
  const rowKey = quantityRequest ? 'quantity' : (caliberId || 'unclassified');
  const row = (summaryFruit?.rows || []).find((item) => item.key === rowKey);
  return {
    classification: quantityRequest ? 'quantity' : (caliberId || 'unclassified'),
    storage_mode: storageMode,
    fruit_type_id: fruitId,
    name,
    total_kg: row?.total_kg || '0.00',
    chambers: summary.chambers,
    lots: result,
  };
}

async function updateLot({ clientId, userId, lotId, body }) {
  await withDb(async (db) => {
    const lot = await lockLot(db, clientId, lotId);
    await assertNoSelectionReceipt(db, clientId, lotId);
    const hasNumber = Object.prototype.hasOwnProperty.call(body || {}, 'lotNumber')
      || Object.prototype.hasOwnProperty.call(body || {}, 'lot_number');
    const hasAssociate = Object.prototype.hasOwnProperty.call(body || {}, 'associateId')
      || Object.prototype.hasOwnProperty.call(body || {}, 'associate_id');
    const hasDate = Object.prototype.hasOwnProperty.call(body || {}, 'receivedOn')
      || Object.prototype.hasOwnProperty.call(body || {}, 'received_on');
    const hasKg = Object.prototype.hasOwnProperty.call(body || {}, 'receivedKg')
      || Object.prototype.hasOwnProperty.call(body || {}, 'received_kg');
    if (hasKg) await assertNoOpenInventoryCount(db, clientId, lot.fruit_type_id);

    let lotNumber = lot.lot_number;
    let associateId = lot.associate_id;
    let receivedOn = lot.received_on;
    let receivedKg = kgText(lot.received_kg);

    if (hasNumber) lotNumber = normalizeLotNumber(body.lotNumber ?? body.lot_number);
    if (hasAssociate) {
      associateId = String(body.associateId ?? body.associate_id ?? '').trim();
      if (!associateId) httpError('Seleccione el asociado.', 400);
      await assertActiveAssociate(db, clientId, associateId);
    }

    const lines = await db.query(
      `SELECT id, caliber_id, kilos::text AS kilos
       FROM fruit_stock_lines
       WHERE lot_id = $1 AND client_id = $2
       FOR UPDATE`,
      [lotId, clientId]
    );
    const fullyUnclassified = lines.rows.every((line) => line.caliber_id == null);
    const fruitMode = await db.query(
      `SELECT storage_mode FROM fruit_types WHERE id = $1 AND client_id = $2`,
      [lot.fruit_type_id, clientId]
    );
    const quantityMode = fruitMode.rows[0]?.storage_mode || 'kilos';
    const quantitySubject = quantityWords(quantityMode).subject.toLowerCase();
    if ((hasDate || hasKg) && !fullyUnclassified) {
      httpError(`La fecha y ${quantitySubject} se corrigen mientras el lote sigue sin clasificar.`, 400);
    }
    if (hasDate || hasKg) await assertNoSelectionDraft(db, clientId, lotId);
    if (hasDate) receivedOn = normalizeDate(body.receivedOn ?? body.received_on, 'La fecha de recepción');
    if (hasKg) {
      if (lines.rows.length !== 1) {
        httpError(`Para corregir ${quantitySubject}, el lote debe estar sin clasificar y en un solo lugar.`, 400);
      }
      receivedKg = normalizeKilos(body.receivedKg ?? body.received_kg, {
        required: true,
        mode: quantityMode,
      });
      await db.query(
        `UPDATE fruit_stock_lines
         SET kilos = $3::numeric, updated_by_user_id = $4, updated_at = now()
         WHERE id = $1 AND client_id = $2`,
        [lines.rows[0].id, clientId, receivedKg, userId || null]
      );
    }

    await db.query(
      `UPDATE fruit_lots
       SET lot_number = $3,
           associate_id = $4,
           received_on = $5::date,
           received_kg = $6::numeric,
           updated_by_user_id = $7,
           updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [lotId, clientId, lotNumber, associateId, receivedOn, receivedKg, userId || null]
    );
    await assertBalanced(db, clientId, lotId);
  });
  return { id: lotId };
}

async function deleteLot({ clientId, lotId }) {
  await withDb(async (db) => {
    const lot = await lockLot(db, clientId, lotId);
    await assertNoOpenInventoryCount(db, clientId, lot.fruit_type_id);
    await assertNoSelectionReceipt(db, clientId, lotId);
    await assertNoSelectionDraft(db, clientId, lotId);
    const classified = await db.query(
      `SELECT 1
       FROM fruit_stock_lines
       WHERE lot_id = $1 AND client_id = $2 AND caliber_id IS NOT NULL
       LIMIT 1`,
      [lotId, clientId]
    );
    if (classified.rows[0]) {
      httpError('Solo se puede eliminar un lote que todavía está sin clasificar.', 409);
    }
    await db.query(
      `DELETE FROM fruit_lots
       WHERE id = $1 AND client_id = $2`,
      [lotId, clientId]
    );
  });
  return { id: lotId };
}

async function transfer({ clientId, userId, lotId, body, action }) {
  const lotMode = await pool.query(
    `SELECT t.storage_mode
     FROM fruit_lots l
     JOIN fruit_types t ON t.id = l.fruit_type_id AND t.client_id = l.client_id
     WHERE l.id = $1 AND l.client_id = $2`,
    [lotId, clientId]
  );
  if (!lotMode.rows[0]) httpError('El lote no existe.', 404);
  const quantityMode = lotMode.rows[0].storage_mode;
  const kilos = normalizeKilos(body?.kilos, { required: true, mode: quantityMode });
  const from = readPlace(body || {}, 'from');
  const to = readPlace(body || {}, 'to');
  const rawCaliber = body?.caliberId ?? body?.caliber_id ?? null;
  const sourceCaliberId = action === 'classify' || rawCaliber == null || rawCaliber === ''
    ? null
    : String(rawCaliber).trim();
  let destinationCaliberId = sourceCaliberId;
  if (action === 'classify') {
    destinationCaliberId = String(body?.caliberId ?? body?.caliber_id ?? '').trim();
    if (!destinationCaliberId) httpError('Seleccione el calibre.', 400);
  }
  if (action === 'unclassify') destinationCaliberId = null;
  if (action === 'move' && samePlace(from, to)) {
    httpError('Elija un lugar distinto para mover la fruta.', 400);
  }
  if (action === 'classify' && !destinationCaliberId) {
    httpError('Seleccione el calibre.', 400);
  }

  await withDb(async (db) => {
    const lot = await lockLot(db, clientId, lotId);
    await assertNoOpenInventoryCount(db, clientId, lot.fruit_type_id);
    if (action === 'classify' || action === 'unclassify') {
      await assertNoSelectionReceipt(db, clientId, lotId);
      await assertNoSelectionDraft(db, clientId, lotId);
      const fruit = await db.query(
        `SELECT storage_mode
         FROM fruit_types
         WHERE id = $1 AND client_id = $2`,
        [lot.fruit_type_id, clientId]
      );
      if (fruit.rows[0]?.storage_mode !== 'calibers') {
        httpError('Esta fruta no se clasifica por calibres.', 400);
      }
    }
    if (action === 'classify') {
      await assertCaliberForDate(db, clientId, destinationCaliberId, lot.received_on, lot.fruit_type_id);
    }
    await assertActivePlace(db, clientId, to);
    const source = await lockLine(
      db,
      clientId,
      lotId,
      from,
      action === 'classify' ? null : (sourceCaliberId || null)
    );
    if (!source) httpError('No hay fruta de ese tipo en el lugar indicado.', 400);
    if (action === 'unclassify' && source.caliber_id == null) {
      httpError(`${quantityWords(quantityMode).subject} ya están sin clasificar.`, 400);
    }
    if (action === 'move') destinationCaliberId = source.caliber_id;
    if (action === 'move' && source.caliber_id == null) {
      await moveLabeledBoxes(db, {
        clientId,
        lotId,
        from,
        to,
        kilos,
        sourceKilos: source.kilos,
        requested: parseBoxNumbers(body?.boxNumbers ?? body?.box_numbers),
      });
    }
    if (
      samePlace(from, to)
      && (source.caliber_id || null) === (destinationCaliberId || null)
    ) {
      httpError('Elija otro calibre o otro lugar.', 400);
    }
    await removeKilos(db, { clientId, userId, line: source, kilos, mode: quantityMode });
    await addKilos(db, {
      clientId,
      userId,
      lotId,
      place: to,
      caliberId: destinationCaliberId,
      kilos,
    });
    await db.query(
      `UPDATE fruit_lots
       SET updated_by_user_id = $3, updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [lotId, clientId, userId || null]
    );
    await assertBalanced(db, clientId, lotId);
  });
  return { id: lotId };
}

function placeKey(kind, roomId) {
  return `${kind}:${roomId || ''}`;
}

async function getLotDistribution({ clientId, lotId }) {
  const lot = await pool.query(
    `SELECT l.id,
            l.lot_number,
            l.box_count,
            l.received_on::text AS received_on,
            l.received_kg::text AS received_kg,
            t.name AS fruit_name,
            t.storage_mode,
            ${ASSOCIATE_NAME_SQL} AS associate_name,
            a.not_associate
     FROM fruit_lots l
     JOIN fruit_types t ON t.id = l.fruit_type_id AND t.client_id = l.client_id
     JOIN associates a ON a.id = l.associate_id AND a.client_id = l.client_id
     WHERE l.id = $1
       AND l.client_id = $2`,
    [lotId, clientId]
  );
  if (!lot.rows[0]) httpError('El lote no existe.', 404);
  const header = lot.rows[0];
  const lines = await pool.query(
    `SELECT s.location_kind,
            s.cold_room_id,
            r.name AS cold_room_name,
            s.caliber_id,
            c.name AS caliber_name,
            p.starts_on::text AS period_starts_on,
            p.ends_on::text AS period_ends_on,
            s.kilos::text AS kilos
     FROM fruit_stock_lines s
     LEFT JOIN cold_rooms r ON r.id = s.cold_room_id AND r.client_id = s.client_id
     LEFT JOIN calibers c ON c.id = s.caliber_id AND c.client_id = s.client_id
     LEFT JOIN caliber_periods p ON p.id = c.period_id AND p.client_id = c.client_id
     WHERE s.lot_id = $1
       AND s.client_id = $2
       AND s.location_kind IN ('boxes', 'chamber')
       AND ${excludeDiscardStock('s')}
     ORDER BY s.location_kind ASC, r.name ASC NULLS LAST, c.name ASC NULLS FIRST`,
    [lotId, clientId]
  );
  const boxes = await pool.query(
    `SELECT box_number, location_kind, cold_room_id
     FROM fruit_lot_boxes
     WHERE lot_id = $1
       AND client_id = $2
     ORDER BY box_number`,
    [lotId, clientId]
  );
  const places = new Map();
  function ensurePlace(kind, roomId, roomName) {
    const key = placeKey(kind, roomId);
    if (!places.has(key)) {
      places.set(key, {
        location_kind: kind,
        cold_room_id: roomId || null,
        cold_room_name: roomName || null,
        lines: [],
        box_numbers: [],
      });
    }
    return places.get(key);
  }
  lines.rows.forEach((row) => {
    const place = ensurePlace(row.location_kind, row.cold_room_id, row.cold_room_name);
    place.lines.push({
      caliber_id: row.caliber_id,
      caliber_name: row.caliber_name,
      period_starts_on: row.period_starts_on,
      period_ends_on: row.period_ends_on,
      kilos: kgText(row.kilos),
    });
  });
  boxes.rows.forEach((row) => {
    const place = ensurePlace(row.location_kind, row.cold_room_id, null);
    place.box_numbers.push(Number(row.box_number));
  });
  const ordered = [...places.values()].sort((left, right) => {
    if (left.location_kind !== right.location_kind) return left.location_kind === 'boxes' ? -1 : 1;
    return String(left.cold_room_name || '').localeCompare(String(right.cold_room_name || ''), 'es');
  });
  return {
    id: header.id,
    lot_number: header.lot_number,
    box_count: header.box_count,
    received_on: header.received_on,
    received_kg: kgText(header.received_kg),
    fruit_name: header.fruit_name,
    storage_mode: header.storage_mode,
    associate_name: header.associate_name,
    not_associate: header.not_associate === true,
    places: ordered,
  };
}

function allocateReclass(lines, reservedByLot, kilos) {
  const reserved = new Map();
  Object.entries(reservedByLot || {}).forEach(([lotId, amount]) => {
    reserved.set(lotId, amount);
  });
  let left = kilos;
  const takes = [];
  lines.forEach((line) => {
    if (left <= 0) return;
    let have = line.kilos;
    const held = Math.min(have, reserved.get(line.lotId) || 0);
    reserved.set(line.lotId, (reserved.get(line.lotId) || 0) - held);
    have -= held;
    const take = Math.min(Math.max(have, 0), left);
    if (take <= 0) return;
    takes.push({ ...line, take });
    left -= take;
  });
  return { takes, left };
}

const RECLASS_LINE_SQL = `
  SELECT s.id,
         s.lot_id,
         s.location_kind,
         s.cold_room_id,
         s.kilos::text AS kilos,
         s.caliber_id,
         c.name AS caliber_name,
         p.starts_on::text AS period_starts_on,
         p.ends_on::text AS period_ends_on,
         l.lot_number,
         l.received_on::text AS received_on
  FROM fruit_stock_lines s
  JOIN fruit_lots l ON l.id = s.lot_id AND l.client_id = s.client_id
  JOIN calibers c ON c.id = s.caliber_id AND c.client_id = s.client_id
  JOIN caliber_periods p ON p.id = c.period_id AND p.client_id = c.client_id
  WHERE s.client_id = $1
    AND l.fruit_type_id = $2
    AND s.caliber_id IS NOT NULL
    AND s.location_kind IN ('boxes', 'chamber')
    AND ${excludeDiscardStock('s')}
    AND l.voided_at IS NULL
    AND EXISTS (
      SELECT 1
      FROM fruit_selection_receipts r
      WHERE r.lot_id = l.id AND r.client_id = l.client_id AND r.voided_at IS NULL
    )
    AND NOT EXISTS (
      SELECT 1
      FROM fruit_selection_draft_lines d
      WHERE d.lot_id = l.id AND d.client_id = l.client_id
    )
  ORDER BY l.received_at ASC NULLS LAST, l.lot_number,
           CASE WHEN s.location_kind = 'chamber' THEN 0 ELSE 1 END,
           s.id
`;

async function reclassReserved(db, clientId) {
  const reserved = await db.query(
    `SELECT pl.lot_id, pl.caliber_id, SUM(pl.book_kg)::text AS kilos
     FROM fruit_pick_list_lines pl
     JOIN fruit_pick_lists p ON p.id = pl.pick_list_id AND p.client_id = pl.client_id
     WHERE pl.client_id = $1
       AND p.status IN ('draft', 'pending_approval')
     GROUP BY pl.lot_id, pl.caliber_id`,
    [clientId]
  );
  const byCaliber = new Map();
  reserved.rows.forEach((row) => {
    if (!byCaliber.has(row.caliber_id)) byCaliber.set(row.caliber_id, {});
    byCaliber.get(row.caliber_id)[row.lot_id] = cents(row.kilos) || 0;
  });
  return byCaliber;
}

function reclassRows(rows) {
  return rows.map((row) => ({
    id: row.id,
    lotId: row.lot_id,
    lotNumber: row.lot_number,
    receivedOn: row.received_on,
    locationKind: row.location_kind,
    coldRoomId: row.cold_room_id,
    kilos: cents(row.kilos) || 0,
    caliberId: row.caliber_id,
    caliberName: row.caliber_name,
    periodStartsOn: row.period_starts_on,
    periodEndsOn: row.period_ends_on,
  }));
}

async function reclassifyOptions({ clientId, fruitTypeId }) {
  const fruitId = String(fruitTypeId || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(fruitId)) httpError('Seleccione la fruta.', 400);
  const fruit = await pool.query(
    `SELECT id, storage_mode FROM fruit_types WHERE id = $1 AND client_id = $2`,
    [fruitId, clientId]
  );
  if (!fruit.rows[0]) httpError('La fruta no existe.', 404);
  if (fruit.rows[0].storage_mode !== 'calibers') {
    httpError('Esta fruta no se clasifica por calibres.', 400);
  }
  const lines = await pool.query(RECLASS_LINE_SQL, [clientId, fruitId]);
  const reserved = await reclassReserved(pool, clientId);
  const byCaliber = new Map();
  reclassRows(lines.rows).forEach((line) => {
    if (!byCaliber.has(line.caliberId)) byCaliber.set(line.caliberId, []);
    byCaliber.get(line.caliberId).push(line);
  });
  const sources = [];
  byCaliber.forEach((group, caliberId) => {
    const available = group.reduce((sum, line) => sum + line.kilos, 0);
    const { takes } = allocateReclass(group, reserved.get(caliberId) || {}, available);
    const free = takes.reduce((sum, line) => sum + line.take, 0);
    if (free <= 0) return;
    sources.push({
      id: caliberId,
      name: group[0].caliberName,
      period_starts_on: group[0].periodStartsOn,
      period_ends_on: group[0].periodEndsOn,
      available_kg: fromCents(free),
    });
  });
  sources.sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
  const destinations = await pool.query(
    `SELECT DISTINCT ON (lower(btrim(c.name))) c.id, c.name
     FROM calibers c
     JOIN caliber_periods p ON p.id = c.period_id AND p.client_id = c.client_id
     WHERE c.client_id = $1
       AND p.fruit_type_id = $2
       AND c.is_active = true
     ORDER BY lower(btrim(c.name)), p.starts_on DESC`,
    [clientId, fruitId]
  );
  return {
    sources,
    destinations: destinations.rows.map((row) => ({ id: row.id, name: row.name })),
  };
}

async function caliberOnDate(db, clientId, fruitTypeId, name, receivedOn) {
  const found = await db.query(
    `SELECT c.id
     FROM calibers c
     JOIN caliber_periods p ON p.id = c.period_id AND p.client_id = c.client_id
     WHERE c.client_id = $1
       AND p.fruit_type_id = $2
       AND lower(btrim(c.name)) = lower(btrim($3))
       AND c.is_active = true
       AND $4::date BETWEEN p.starts_on AND COALESCE(p.ends_on, 'infinity'::date)
     ORDER BY p.starts_on DESC
     LIMIT 1`,
    [clientId, fruitTypeId, name, receivedOn]
  );
  return found.rows[0]?.id || null;
}

async function reclassify({ clientId, userId, body }) {
  const fruitId = String(body?.fruitTypeId ?? body?.fruit_type_id ?? '').trim();
  const fromId = String(body?.fromCaliberId ?? body?.from_caliber_id ?? '').trim();
  const toId = String(body?.toCaliberId ?? body?.to_caliber_id ?? '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(fruitId)) httpError('Seleccione la fruta.', 400);
  if (!/^[0-9a-f-]{36}$/i.test(fromId) || !/^[0-9a-f-]{36}$/i.test(toId)) {
    httpError('Seleccione el calibre de origen y el de destino.', 400);
  }
  const amount = cents(body?.kilos);
  if (amount == null || amount <= 0) httpError('Indique los kilos que pasan al otro calibre.', 400);

  return withDb(async (db) => {
    const fruit = await db.query(
      `SELECT id, storage_mode FROM fruit_types WHERE id = $1 AND client_id = $2`,
      [fruitId, clientId]
    );
    if (!fruit.rows[0]) httpError('La fruta no existe.', 404);
    await assertNoOpenInventoryCount(db, clientId, fruitId);
    if (fruit.rows[0].storage_mode !== 'calibers') {
      httpError('Esta fruta no se clasifica por calibres.', 400);
    }
    const names = await db.query(
      `SELECT c.id, c.name
       FROM calibers c
       JOIN caliber_periods p ON p.id = c.period_id AND p.client_id = c.client_id
       WHERE c.client_id = $1
         AND p.fruit_type_id = $2
         AND c.id = ANY($3::uuid[])`,
      [clientId, fruitId, [fromId, toId]]
    );
    const from = names.rows.find((row) => row.id === fromId);
    const to = names.rows.find((row) => row.id === toId);
    if (!from || !to) httpError('El calibre no pertenece a esta fruta.', 400);
    if (isDiscardName(from.name)) {
      httpError('El desecho no forma parte del inventario.', 400);
    }
    const toDiscard = isDiscardName(to.name);
    if (from.name.trim().toLocaleLowerCase('es-CR') === to.name.trim().toLocaleLowerCase('es-CR')) {
      httpError('Elija un calibre distinto.', 400);
    }
    const stock = await db.query(
      `${RECLASS_LINE_SQL} FOR UPDATE OF s`,
      [clientId, fruitId]
    );
    const lines = reclassRows(stock.rows).filter((line) => line.caliberId === fromId);
    const reserved = await reclassReserved(db, clientId);
    const { takes, left } = allocateReclass(lines, reserved.get(fromId) || {}, amount);
    if (!takes.length || left > 0) {
      httpError(
        `De ${from.name} se pueden recalificar ${fromCents(amount - left)} kg. El resto está apartado en un avance o no tiene recibo de selección.`,
        400
      );
    }
    const movedLots = [];
    for (const take of takes) {
      const destinationId = await caliberOnDate(db, clientId, fruitId, to.name, take.receivedOn);
      if (!destinationId) {
        httpError(`El lote ${take.lotNumber} no tiene el calibre ${to.name} en la fecha de su recepción.`, 400);
      }
      if (destinationId === fromId) httpError('Elija un calibre distinto.', 400);
      const source = await lockLine(
        db,
        clientId,
        take.lotId,
        { locationKind: take.locationKind, coldRoomId: take.coldRoomId },
        fromId
      );
      if (!source) httpError('Esos kilos ya no están en el inventario.', 409);
      await removeKilos(db, {
        clientId,
        userId,
        line: source,
        kilos: fromCents(take.take),
      });
      await addKilos(db, {
        clientId,
        userId,
        lotId: take.lotId,
        place: toDiscard
          ? { locationKind: 'discard', coldRoomId: null }
          : { locationKind: take.locationKind, coldRoomId: take.coldRoomId },
        caliberId: destinationId,
        kilos: fromCents(take.take),
      });
      movedLots.push({ ...take, destinationId });
    }
    const header = await db.query(
      `INSERT INTO fruit_caliber_reclasses (
         client_id, fruit_type_id, from_caliber_id, to_caliber_id, kilos, created_by_user_id
       )
       VALUES ($1, $2, $3, $4, $5::numeric, $6)
       RETURNING id`,
      [clientId, fruitId, fromId, toId, fromCents(amount), userId || null]
    );
    for (const take of movedLots) {
      await db.query(
        `INSERT INTO fruit_caliber_reclass_lines (
           client_id, reclass_id, lot_id, location_kind, cold_room_id, kilos
         )
         VALUES ($1, $2, $3, $4, $5, $6::numeric)`,
        [
          clientId,
          header.rows[0].id,
          take.lotId,
          take.locationKind,
          take.coldRoomId,
          fromCents(take.take),
        ]
      );
      await assertBalanced(db, clientId, take.lotId);
    }
    return {
      id: header.rows[0].id,
      kilos: fromCents(amount),
      from_name: from.name,
      to_name: to.name,
      lots: [...new Set(movedLots.map((line) => line.lotNumber))],
    };
  });
}

module.exports = {
  listSummary,
  listStock,
  getLotDistribution,
  updateLot,
  deleteLot,
  transfer,
  reclassifyOptions,
  reclassify,
  allocateReclass,
};
