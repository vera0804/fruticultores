const { pool } = require('../db');
const { withTenantTransaction } = require('../db/tenantTxn');
const { AVOCADO_CALIBER_CATALOG } = require('./calibers.service');
const { buildSelectionPdf } = require('./fruit-selection-pdf');
const affiliation = require('./affiliation.service');
const { assertNoOpenInventoryCount } = require('./fruit-inventory-count.service');

const IVA_NUMERATOR = 1;
const IVA_DENOMINATOR = 100;
const TARE_PER_BOX_CENTS = 150;
const WASTE_PER_BOX_CENTS = 50;
const MAX_ADJUSTMENT_CENTS = 300;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SELECTION_POSITION_NAME = 'Selección de Fruta';

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function cents(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ''] = raw.split('.');
  return Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
}

function fromCents(amount) {
  const whole = Math.floor(Math.abs(amount) / 100);
  const frac = String(Math.abs(amount) % 100).padStart(2, '0');
  return `${amount < 0 ? '-' : ''}${whole}.${frac}`;
}

function lineAmounts(kilosCents, priceCents) {
  const subtotal = Math.round((kilosCents * priceCents) / 100);
  const iva = Math.round((subtotal * IVA_NUMERATOR) / IVA_DENOMINATOR);
  return { subtotal, iva, total: subtotal + iva };
}

function assertUuid(value, message) {
  const id = String(value || '').trim();
  if (!UUID_RE.test(id)) httpError(message, 400);
  return id;
}

async function requireSelectionResponsible(db, clientId, rawId) {
  const workerId = String(rawId || '').trim();
  if (!UUID_RE.test(workerId)) httpError('Seleccione el responsable.', 400);
  const worker = await db.query(
    `SELECT w.id,
            concat_ws(' ', w.first_name, w.last_name_1, w.last_name_2) AS name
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
    [workerId, clientId, SELECTION_POSITION_NAME]
  );
  if (!worker.rows[0]) {
    httpError('El responsable debe ser un trabajador activo con el puesto Selección de Fruta.', 400);
  }
  return worker.rows[0];
}

function caliberRank(name) {
  const index = AVOCADO_CALIBER_CATALOG.findIndex(
    (item) => item.toLowerCase() === String(name || '').trim().toLowerCase()
  );
  return index === -1 ? AVOCADO_CALIBER_CATALOG.length : index;
}

function sortCalibers(rows) {
  return [...rows].sort((a, b) => {
    const left = caliberRank(a.name || a.caliber_name);
    const right = caliberRank(b.name || b.caliber_name);
    if (left !== right) return left - right;
    return String(a.name || a.caliber_name).localeCompare(String(b.name || b.caliber_name), 'es');
  });
}

function placeLabel(kind, roomName) {
  if (kind === 'chamber') return roomName || 'Cámara';
  return 'Cajas fuera de cámara';
}

const LOT_SELECT = `
  l.id,
  l.lot_number,
  l.received_on::text AS received_on,
  to_char(l.received_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD') AS received_date,
  l.received_kg::text AS received_kg,
  l.gross_kg::text AS gross_kg,
  l.waste_kg::text AS waste_kg,
  l.box_count,
  l.associate_id,
  l.fruit_type_id,
  t.name AS fruit_name,
  t.storage_mode,
  a.not_associate,
  COALESCE(NULLIF(TRIM(a.full_name), ''), NULLIF(TRIM(a.legal_name), ''), 'No asociado') AS associate_name,
  NULLIF(btrim(a.associate_number), '') AS associate_number,
  COALESCE(a.national_id, a.legal_id) AS associate_id_number,
  c.name AS organization_name,
  l.voided_at
`;

async function listSelection({ clientId }) {
  const pending = await pool.query(
    `SELECT ${LOT_SELECT},
            l.selection_responsible_worker_id,
            concat_ws(' ', sw.first_name, sw.last_name_1, sw.last_name_2) AS selection_responsible_name,
            COALESCE((
              SELECT SUM(s.kilos)
              FROM fruit_stock_lines s
              WHERE s.lot_id = l.id AND s.client_id = l.client_id AND s.caliber_id IS NULL
            ), 0)::text AS unclassified_kg,
            COALESCE((
              SELECT SUM(s.kilos)
              FROM fruit_stock_lines s
              WHERE s.lot_id = l.id AND s.client_id = l.client_id AND s.caliber_id IS NOT NULL
            ), 0)::text AS classified_kg,
            EXISTS (
              SELECT 1
              FROM fruit_selection_draft_lines d
              WHERE d.lot_id = l.id AND d.client_id = l.client_id
            ) AS has_draft
     FROM fruit_lots l
     JOIN fruit_types t ON t.id = l.fruit_type_id AND t.client_id = l.client_id
     JOIN associates a ON a.id = l.associate_id AND a.client_id = l.client_id
     JOIN clients c ON c.id = l.client_id
     LEFT JOIN workers sw ON sw.id = l.selection_responsible_worker_id AND sw.client_id = l.client_id
     WHERE l.client_id = $1
       AND l.received_at IS NOT NULL
       AND l.voided_at IS NULL
       AND t.storage_mode = 'calibers'
       AND NOT EXISTS (
         SELECT 1
         FROM fruit_selection_receipts r
         WHERE r.lot_id = l.id AND r.client_id = l.client_id AND r.voided_at IS NULL
       )
     ORDER BY l.received_at DESC, l.lot_number DESC`,
    [clientId]
  );
  const receipts = await pool.query(
    `SELECT r.id,
            r.receipt_number,
            r.lot_id,
            r.lot_number,
            r.fruit_name,
            r.associate_id,
            r.associate_name,
            NULLIF(btrim(a.associate_number), '') AS associate_number,
            r.affiliation_withholding::text AS affiliation_withholding,
            r.total_kilos::text AS total_kilos,
            r.adjustment_kg::text AS adjustment_kg,
            r.adjustment_caliber_name,
            r.subtotal::text AS subtotal,
            r.iva::text AS iva,
            r.total::text AS total,
            to_char(r.created_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD') AS receipt_date,
            to_char(r.created_at AT TIME ZONE 'America/Costa_Rica', 'HH24:MI') AS receipt_time,
            to_char(r.updated_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD') AS edited_date,
            to_char(r.updated_at AT TIME ZONE 'America/Costa_Rica', 'HH24:MI') AS edited_time,
            to_char(r.voided_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD') AS voided_date,
            to_char(r.voided_at AT TIME ZONE 'America/Costa_Rica', 'HH24:MI') AS voided_time,
            r.responsible_worker_id,
            concat_ws(' ', rw.first_name, rw.last_name_1, rw.last_name_2) AS responsible_name,
            r.voided_at IS NOT NULL AS voided,
            (
              r.voided_at IS NULL
              AND NOT EXISTS (
                SELECT 1
                FROM fruit_pick_list_lines pl
                JOIN fruit_pick_lists p ON p.id = pl.pick_list_id AND p.client_id = pl.client_id
                WHERE pl.lot_id = r.lot_id AND pl.client_id = r.client_id AND p.status <> 'voided'
              )
            ) AS can_change
     FROM fruit_selection_receipts r
     LEFT JOIN associates a ON a.id = r.associate_id AND a.client_id = r.client_id
     LEFT JOIN workers rw ON rw.id = r.responsible_worker_id AND rw.client_id = r.client_id
     WHERE r.client_id = $1
     ORDER BY r.created_at DESC, r.receipt_number DESC`,
    [clientId]
  );
  return {
    pending: pending.rows.map((row) => ({
      ...row,
      status: row.has_draft === true ? 'en_seleccion' : 'sin_clasificar',
    })),
    receipts: receipts.rows,
  };
}

async function loadLot(db, clientId, lotId) {
  const res = await db.query(
    `SELECT ${LOT_SELECT},
            l.selection_responsible_worker_id,
            concat_ws(' ', sw.first_name, sw.last_name_1, sw.last_name_2) AS selection_responsible_name
     FROM fruit_lots l
     JOIN fruit_types t ON t.id = l.fruit_type_id AND t.client_id = l.client_id
     JOIN associates a ON a.id = l.associate_id AND a.client_id = l.client_id
     JOIN clients c ON c.id = l.client_id
     LEFT JOIN workers sw ON sw.id = l.selection_responsible_worker_id AND sw.client_id = l.client_id
     WHERE l.id = $1
       AND l.client_id = $2
       AND l.received_at IS NOT NULL`,
    [lotId, clientId]
  );
  return res.rows[0] || null;
}

async function loadLotDetail(db, clientId, lotId) {
  const lot = await loadLot(db, clientId, lotId);
  if (!lot) return null;
  if (lot.voided_at) httpError('Esta recepción está anulada.', 409);
  if (lot.storage_mode !== 'calibers') httpError('Esta fruta no se clasifica por calibres.', 400);

  const receipt = await db.query(
    `SELECT id,
            received_kg::text AS received_kg,
            adjustment_kg::text AS adjustment_kg,
            adjustment_caliber_id
     FROM fruit_selection_receipts
     WHERE lot_id = $1 AND client_id = $2 AND voided_at IS NULL`,
    [lotId, clientId]
  );
  const boxes = await db.query(
    `SELECT b.box_number,
            b.location_kind,
            b.cold_room_id,
            r.name AS cold_room_name,
            b.classified_at IS NOT NULL AS classified
     FROM fruit_lot_boxes b
     LEFT JOIN cold_rooms r ON r.id = b.cold_room_id AND r.client_id = b.client_id
     WHERE b.lot_id = $1 AND b.client_id = $2
     ORDER BY b.box_number`,
    [lotId, clientId]
  );
  const stock = await db.query(
    `SELECT s.caliber_id,
            s.location_kind,
            s.cold_room_id,
            room.name AS cold_room_name,
            s.kilos::text AS kilos
     FROM fruit_stock_lines s
     LEFT JOIN cold_rooms room ON room.id = s.cold_room_id AND room.client_id = s.client_id
     WHERE s.lot_id = $1 AND s.client_id = $2`,
    [lotId, clientId]
  );
  const calibers = await db.query(
    `SELECT c.id,
            c.name,
            c.price_per_kg::numeric(14,2)::text AS price_per_kg,
            c.is_active
     FROM calibers c
     JOIN caliber_periods p ON p.id = c.period_id AND p.client_id = c.client_id
     WHERE c.client_id = $1
       AND p.fruit_type_id = $2
       AND $3::date BETWEEN p.starts_on AND COALESCE(p.ends_on, 'infinity'::date)
       AND (
         c.is_active = true
         OR EXISTS (
           SELECT 1
           FROM fruit_stock_lines s
           WHERE s.caliber_id = c.id
             AND s.lot_id = $4
             AND s.client_id = c.client_id
         )
         OR EXISTS (
           SELECT 1
           FROM fruit_selection_draft_lines d
           WHERE d.caliber_id = c.id
             AND d.lot_id = $4
             AND d.client_id = c.client_id
         )
         OR EXISTS (
           SELECT 1
           FROM fruit_selection_receipt_lines rl
           JOIN fruit_selection_receipts r
             ON r.id = rl.receipt_id AND r.client_id = rl.client_id
           WHERE rl.caliber_id = c.id
             AND rl.client_id = c.client_id
             AND r.lot_id = $4
             AND r.voided_at IS NULL
         )
       )`,
    [clientId, lot.fruit_type_id, lot.received_on, lotId]
  );
  const drafts = await db.query(
    `SELECT d.caliber_id,
            d.box_count,
            d.gross_kg::text AS gross_kg,
            d.tare_kg::text AS tare_kg,
            d.waste_kg::text AS waste_kg,
            d.net_kg::text AS net_kg,
            d.price_per_kg::text AS price_per_kg,
            d.location_kind,
            d.cold_room_id,
            room.name AS cold_room_name
     FROM fruit_selection_draft_lines d
     LEFT JOIN cold_rooms room ON room.id = d.cold_room_id AND room.client_id = d.client_id
     WHERE d.lot_id = $1 AND d.client_id = $2`,
    [lotId, clientId]
  );
  const draftByCaliber = new Map(drafts.rows.map((row) => [row.caliber_id, row]));
  const placeByCaliber = new Map();
  stock.rows.forEach((row) => {
    if (!row.caliber_id) return;
    placeByCaliber.set(row.caliber_id, {
      location_kind: row.location_kind,
      cold_room_id: row.cold_room_id,
      cold_room_name: row.cold_room_name,
    });
  });
  const ordered = sortCalibers(calibers.rows).map((row) => {
    const draft = draftByCaliber.get(row.id);
    return {
      id: row.id,
      name: row.name,
      price_per_kg: row.price_per_kg,
      is_active: row.is_active === true,
      box_count: draft ? Number(draft.box_count) : null,
      gross_kg: draft?.gross_kg || '',
      tare_kg: draft?.tare_kg || null,
      waste_kg: draft?.waste_kg || null,
      kilos: draft?.net_kg || null,
      custom_price: draft?.price_per_kg ?? null,
      place: draft?.location_kind
        ? {
          location_kind: draft.location_kind,
          cold_room_id: draft.cold_room_id,
          cold_room_name: draft.cold_room_name,
        }
        : (placeByCaliber.get(row.id) || null),
    };
  });
  return {
    ...lot,
    receipt_id: receipt.rows[0]?.id || null,
    reception_kg: receipt.rows[0]?.received_kg || lot.received_kg,
    adjustment_kg: receipt.rows[0]?.adjustment_kg || null,
    adjustment_caliber_id: receipt.rows[0]?.adjustment_caliber_id || null,
    boxes: boxes.rows.map((row) => ({
      box_number: Number(row.box_number),
      location_kind: row.location_kind,
      cold_room_id: row.cold_room_id,
      cold_room_name: row.cold_room_name,
      place_label: placeLabel(row.location_kind, row.cold_room_name),
      classified: row.classified === true,
    })),
    calibers: ordered,
    destination: destinationOf(stock.rows),
    affiliation: await affiliation.affiliationPreview({
      clientId,
      associateId: lot.associate_id,
      notAssociate: lot.not_associate === true,
    }),
  };
}

function destinationOf(lines) {
  const classified = lines.filter((line) => line.caliber_id);
  const source = classified.length ? classified : lines;
  if (!source.length) return { location_kind: 'boxes', cold_room_id: null, label: 'Cajas fuera de cámara' };
  const places = new Map();
  source.forEach((line) => {
    const key = `${line.location_kind}:${line.cold_room_id || ''}`;
    const current = places.get(key) || {
      location_kind: line.location_kind,
      cold_room_id: line.cold_room_id || null,
      cold_room_name: line.cold_room_name || null,
      kilos: 0,
    };
    current.kilos += cents(line.kilos) || 0;
    places.set(key, current);
  });
  if (places.size === 1) {
    const place = [...places.values()][0];
    return {
      location_kind: place.location_kind,
      cold_room_id: place.cold_room_id,
      label: placeLabel(place.location_kind, place.cold_room_name),
    };
  }
  return { location_kind: 'boxes', cold_room_id: null, label: 'Cajas fuera de cámara' };
}

async function resolveDestination(db, clientId, body, name) {
  const label = name || 'la fruta clasificada';
  const kind = String(body?.locationKind ?? body?.location_kind ?? 'boxes').trim();
  if (kind === 'boxes' || kind === '') return { location_kind: 'boxes', cold_room_id: null };
  if (kind !== 'chamber') httpError(`Seleccione dónde se guarda ${label}.`, 400);
  const roomId = assertUuid(body?.coldRoomId ?? body?.cold_room_id, `Seleccione la cámara de ${label}.`);
  const room = await db.query(
    `SELECT id
     FROM cold_rooms
     WHERE id = $1
       AND client_id = $2
       AND is_active = true`,
    [roomId, clientId]
  );
  if (!room.rows[0]) httpError(`Seleccione una cámara activa para ${label}.`, 400);
  return { location_kind: 'chamber', cold_room_id: roomId };
}

async function attachDestinations(db, clientId, bodyLines, lines) {
  const byId = new Map();
  if (Array.isArray(bodyLines)) {
    bodyLines.forEach((line) => {
      const id = String(line?.caliberId ?? line?.caliber_id ?? '').trim();
      if (id) byId.set(id, line);
    });
  }
  const prepared = [];
  for (const line of lines) {
    const destination = await resolveDestination(db, clientId, byId.get(line.caliber.id) || {}, line.caliber.name);
    prepared.push({ ...line, destination });
  }
  return prepared;
}

function remainderPlace(boxes, boxNumbers) {
  const selected = new Set(boxNumbers);
  const pending = boxes.filter((box) => !selected.has(box.box_number));
  const source = pending.length ? pending : boxes;
  if (!source.length) return { location_kind: 'boxes', cold_room_id: null };
  const counts = new Map();
  source.forEach((box) => {
    const key = `${box.location_kind}:${box.cold_room_id || ''}`;
    const current = counts.get(key) || {
      location_kind: box.location_kind,
      cold_room_id: box.cold_room_id || null,
      count: 0,
    };
    current.count += 1;
    counts.set(key, current);
  });
  const place = [...counts.values()].sort((a, b) => b.count - a.count)[0];
  return { location_kind: place.location_kind, cold_room_id: place.cold_room_id };
}

async function getLotForSelection({ clientId, lotId }) {
  const id = assertUuid(lotId, 'El lote no es válido.');
  return loadLotDetail(pool, clientId, id);
}

function parseBoxNumbers(value, known) {
  if (!Array.isArray(value) || value.length === 0) {
    httpError('Indique las cajas que va a clasificar.', 400);
  }
  const numbers = [];
  value.forEach((item) => {
    const raw = String(item ?? '').trim();
    if (!/^\d+$/.test(raw)) httpError('El número de caja no es válido.', 400);
    const number = Number(raw);
    if (!known.includes(number)) httpError('Hay una caja que no pertenece a este lote.', 400);
    if (!numbers.includes(number)) numbers.push(number);
  });
  numbers.sort((a, b) => a - b);
  return numbers;
}

function parsePackCount(value, name) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (!/^\d+$/.test(raw)) httpError(`Las cajas de ${name} deben ser un entero mayor que 0.`, 400);
  const count = Number(raw);
  if (count < 1 || count > 10000) httpError(`Las cajas de ${name} deben estar entre 1 y 10000.`, 400);
  return count;
}

function parseCustomPrice(value, name, required) {
  const raw = String(value ?? '').trim();
  if (!raw) {
    if (required) httpError(`Indique el precio por kilo de ${name}.`, 400);
    return null;
  }
  const amount = cents(raw);
  if (amount == null) {
    httpError(`El precio por kilo de ${name} debe ser un número mayor o igual que 0, con hasta 2 decimales.`, 400);
  }
  return amount;
}

function linePrice(line) {
  return line.price != null ? line.price : cents(line.caliber.price_per_kg);
}

function parseLines(bodyLines, calibers, { customPrice = false, requirePrice = false } = {}) {
  if (!Array.isArray(bodyLines)) httpError('Indique las cajas y el peso de cada calibre.', 400);
  const byId = new Map(calibers.map((row) => [row.id, row]));
  const seen = new Set();
  const lines = [];
  bodyLines.forEach((line) => {
    const caliberId = String(line?.caliberId ?? line?.caliber_id ?? '').trim();
    if (!caliberId) return;
    if (seen.has(caliberId)) httpError('Hay un calibre repetido.', 400);
    seen.add(caliberId);
    const caliber = byId.get(caliberId);
    if (!caliber) httpError('Hay un calibre que no corresponde al período de esta recepción.', 400);
    const rawBoxes = line?.boxCount ?? line?.box_count;
    const rawGross = line?.grossKg ?? line?.gross_kg;
    const boxesEmpty = rawBoxes == null || String(rawBoxes).trim() === '';
    const grossEmpty = rawGross == null || String(rawGross).trim() === '';
    if (boxesEmpty && grossEmpty) return;
    const boxCount = parsePackCount(rawBoxes, caliber.name);
    if (!boxCount) httpError(`Indique las cajas de ${caliber.name}.`, 400);
    const gross = cents(rawGross);
    if (gross == null || gross <= 0) {
      httpError(`El peso total de ${caliber.name} debe ser un número mayor que 0, con hasta 2 decimales.`, 400);
    }
    const tare = boxCount * TARE_PER_BOX_CENTS;
    const fruit = gross - tare;
    if (fruit <= 0) {
      httpError(`El peso total de ${caliber.name} no cubre el peso de las cajas.`, 400);
    }
    const price = customPrice
      ? parseCustomPrice(line?.pricePerKg ?? line?.price_per_kg, caliber.name, requirePrice)
      : null;
    lines.push({ caliber, boxCount, gross, tare, fruit, price });
  });
  if (!lines.length) httpError('Indique las cajas y el peso de al menos un calibre.', 400);
  return lines;
}

function splitByWeight(total, weights) {
  const weightSum = weights.reduce((sum, value) => sum + value, 0);
  if (weightSum <= 0 || total <= 0) return weights.map(() => 0);
  const base = weights.map((weight) => Math.floor((total * weight) / weightSum));
  let left = total - base.reduce((sum, value) => sum + value, 0);
  const order = weights
    .map((weight, index) => ({ index, remainder: (total * weight) % weightSum }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let step = 0; step < left; step += 1) base[order[step].index] += 1;
  return base;
}

function foldedCaliberName(name) {
  return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function isRonaCaliber(caliber) {
  const name = foldedCaliberName(caliber?.name);
  return name === 'rona grande' || name === 'rona pequena';
}

function isDiscardCaliber(caliber) {
  return foldedCaliberName(caliber?.name) === 'desecho';
}

const ASSOCIATE_RECEIPT_MERGE = {
  'extra 1 feo': 'Roña Pequeña',
  segunda: 'Roña Grande',
  morado: 'Extra 1',
};

function addReceiptKg(left, right) {
  if ((left == null || left === '') && (right == null || right === '')) return left ?? right ?? null;
  return fromCents((cents(left) || 0) + (cents(right) || 0));
}

function addReceiptMoney(left, right) {
  return fromCents((cents(left) || 0) + (cents(right) || 0));
}

function associateReceiptLines(lines) {
  const grouped = [];
  const byName = new Map();

  function place(line) {
    const key = foldedCaliberName(line.caliber_name);
    const current = byName.get(key);
    if (!current) {
      const copy = { ...line };
      grouped.push(copy);
      byName.set(key, copy);
      return copy;
    }
    const boxes = (Number(current.box_count) || 0) + (Number(line.box_count) || 0);
    current.box_count = boxes > 0 ? boxes : current.box_count;
    current.gross_kg = addReceiptKg(current.gross_kg, line.gross_kg);
    current.tare_kg = addReceiptKg(current.tare_kg, line.tare_kg);
    current.waste_kg = addReceiptKg(current.waste_kg, line.waste_kg);
    current.kilos = addReceiptKg(current.kilos, line.kilos);
    current.subtotal = addReceiptMoney(current.subtotal, line.subtotal);
    current.iva = addReceiptMoney(current.iva, line.iva);
    current.line_total = addReceiptMoney(current.line_total, line.line_total);
    if ((cents(current.price_per_kg) || 0) !== (cents(line.price_per_kg) || 0)) {
      const kilosCents = cents(current.kilos) || 0;
      const subtotalCents = cents(current.subtotal) || 0;
      current.price_per_kg = kilosCents > 0
        ? fromCents(Math.round((subtotalCents * 100) / kilosCents))
        : current.price_per_kg;
    }
    return current;
  }

  (lines || []).forEach((line) => {
    if (ASSOCIATE_RECEIPT_MERGE[foldedCaliberName(line.caliber_name)]) return;
    place(line);
  });
  (lines || []).forEach((line) => {
    const target = ASSOCIATE_RECEIPT_MERGE[foldedCaliberName(line.caliber_name)];
    if (!target) return;
    place({ ...line, caliber_name: target });
  });
  return sortCalibers(grouped);
}

function receptionWasteCents(detail) {
  const stored = cents(detail?.waste_kg);
  if (stored != null) return stored;
  const boxes = Number(detail?.box_count);
  if (!Number.isInteger(boxes) || boxes < 0) return 0;
  return boxes * WASTE_PER_BOX_CENTS;
}

function applyReceptionWaste(lines, received, receptionWaste, options = {}) {
  const expected = received + receptionWaste;
  if (expected <= 0) httpError('Los kilos recibidos del lote no son válidos.', 400);
  const fruitSum = lines.reduce((sum, line) => sum + line.fruit, 0);
  const surplus = fruitSum - expected;
  if (surplus > MAX_ADJUSTMENT_CENTS) {
    if (options.allowOverLimit !== true) {
      httpError('El ajuste máximo es de 3 kg. Revise el pesaje.', 400);
    }
    return lines.map((line) => ({ ...line, kilos: line.fruit, waste: 0 }));
  }
  const shortfall = expected - fruitSum;
  const baseFruit = surplus > 0 ? expected : fruitSum;
  const recognized = shortfall > 0 && fruitSum >= received
    ? received
    : Math.floor((baseFruit * received) / expected);
  const shares = splitByWeight(recognized, lines.map((line) => line.fruit));
  const prepared = lines.map((line, index) => {
    const kilos = shares[index];
    return { ...line, kilos, waste: line.fruit - kilos };
  });
  if (surplus <= 0 && prepared.some((line) => line.kilos <= 0 || line.waste < 0)) {
    httpError('Cada calibre debe quedar con kilos netos. Aumente el peso o quite ese calibre.', 400);
  }
  return prepared;
}

function assertClosedWeight({ classified, received, fruitSum, expectedFruit, receptionWaste }) {
  const shortfall = expectedFruit - fruitSum;
  if (shortfall > receptionWaste) {
    httpError('La merma real supera la merma ya informada al asociado. Revise el pesaje.', 400);
  }
  if (classified !== received) {
    httpError('El neto de la selección debe ser igual al neto del recibo de recepción. Solo se resta el peso de las cajas nuevas; la merma de la recepción se descuenta una sola vez.', 400);
  }
}

function readAdjustment(body, calibers, lines, surplus, { notAssociate, samePrices }) {
  if (!(surplus > 0)) return null;
  const approved = body?.approveAdjustment === true || body?.approve_adjustment === true;
  if (!approved) httpError('Este ajuste debe aprobarlo un administrador.', 400);
  const caliberId = String(body?.adjustmentCaliberId ?? body?.adjustment_caliber_id ?? '').trim();
  const caliber = calibers.find((row) => row.id === caliberId);
  if (!caliber || !isRonaCaliber(caliber)) {
    httpError('Elija Roña Grande o Roña Pequeña para pagar los kilos de más.', 400);
  }
  const weighed = lines.find((line) => line.caliber.id === caliber.id);
  let price = null;
  if (weighed) {
    price = linePrice(weighed);
  } else if (notAssociate && !samePrices) {
    const raw = (Array.isArray(body?.lines) ? body.lines : []).find(
      (line) => String(line?.caliberId ?? line?.caliber_id ?? '') === caliber.id
    );
    price = parseCustomPrice(raw?.pricePerKg ?? raw?.price_per_kg, caliber.name, true);
  } else {
    price = cents(caliber.price_per_kg);
  }
  if (price == null) {
    httpError(`Defina el precio por kilo de ${caliber.name} antes de aprobar el ajuste.`, 400);
  }
  return { caliber, cents: surplus, price, ...lineAmounts(surplus, price) };
}

function paymentLines(lines, adjustment) {
  if (!adjustment) return { lines, source: null };
  const shares = splitByWeight(adjustment.cents, lines.map((line) => line.fruit));
  if (lines.some((line, index) => shares[index] > line.fruit)) {
    httpError('El peso neto de los calibres no cubre los kilos de más.', 400);
  }
  const paid = lines.map((line, index) => ({
    ...line,
    kilos: line.fruit - shares[index],
    waste: 0,
  })).filter((line) => line.kilos > 0);
  const roña = paid.find((line) => line.caliber.id === adjustment.caliber.id);
  if (roña) {
    roña.kilos += adjustment.cents;
    roña.price = adjustment.price;
  } else {
    paid.push({
      caliber: adjustment.caliber,
      boxCount: null,
      gross: null,
      tare: null,
      fruit: 0,
      waste: null,
      kilos: adjustment.cents,
      price: adjustment.price,
    });
  }
  return { lines: paid, source: null };
}

function closeAccounts(lines) {
  const amounts = lines.map((line) => {
    const price = linePrice(line);
    return { ...line, price, ...lineAmounts(line.kilos, price) };
  });
  const subtotal = amounts.reduce((sum, line) => sum + line.subtotal, 0);
  const iva = amounts.reduce((sum, line) => sum + line.iva, 0);
  return { amounts, subtotal, iva, fruitTotal: subtotal + iva };
}

function optionalCents(amount) {
  return amount == null ? null : fromCents(amount);
}

async function holdSelectionAsUnclassified(db, clientId, lotId, userId) {
  const lines = await db.query(
    `SELECT location_kind, cold_room_id, SUM(kilos)::text AS kilos
     FROM fruit_stock_lines
     WHERE lot_id = $1 AND client_id = $2 AND location_kind IN ('boxes', 'chamber')
     GROUP BY location_kind, cold_room_id`,
    [lotId, clientId]
  );
  if (!lines.rows.length) return;
  await db.query(
    `DELETE FROM fruit_stock_lines
     WHERE lot_id = $1 AND client_id = $2 AND location_kind IN ('boxes', 'chamber')`,
    [lotId, clientId]
  );
  for (const line of lines.rows) {
    await db.query(
      `INSERT INTO fruit_stock_lines (
         client_id, lot_id, location_kind, cold_room_id, caliber_id, kilos,
         created_by_user_id, updated_by_user_id
       )
       VALUES ($1, $2, $3, $4, NULL, $5::numeric, $6, $6)`,
      [clientId, lotId, line.location_kind, line.cold_room_id, line.kilos, userId || null]
    );
  }
}

async function replaceClassifiedStock(db, clientId, lotId, userId, storedLines) {
  await db.query(
    `DELETE FROM fruit_stock_lines
     WHERE lot_id = $1 AND client_id = $2`,
    [lotId, clientId]
  );
  const discarded = new Map();
  for (const line of storedLines) {
    const kilos = line.fruit;
    if (!(kilos > 0)) continue;
    if (isDiscardCaliber(line.caliber)) {
      discarded.set(line.caliber.id, (discarded.get(line.caliber.id) || 0) + kilos);
      continue;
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
        line.destination.location_kind,
        line.destination.cold_room_id,
        line.caliber.id,
        fromCents(kilos),
        userId || null,
      ]
    );
  }
  for (const [caliberId, kilos] of discarded) {
    await db.query(
      `INSERT INTO fruit_stock_lines (
         client_id, lot_id, location_kind, cold_room_id, caliber_id, kilos,
         created_by_user_id, updated_by_user_id
       )
       VALUES ($1, $2, 'discard', NULL, $3, $4::numeric, $5, $5)`,
      [clientId, lotId, caliberId, fromCents(kilos), userId || null]
    );
  }
}

async function recordSelectionShrink(db, clientId, lotId, userId, shrinkCents) {
  if (!(shrinkCents > 0)) return;
  await db.query(
    `INSERT INTO fruit_stock_lines (
       client_id, lot_id, location_kind, cold_room_id, caliber_id, kilos,
       created_by_user_id, updated_by_user_id
     )
     VALUES ($1, $2, 'shrink', NULL, NULL, $3::numeric, $4, $4)`,
    [clientId, lotId, fromCents(shrinkCents), userId || null]
  );
}

async function nextReceiptNumber(db, clientId) {
  await db.query(
    `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
    ['fruit-selection-receipt', String(clientId)]
  );
  const stamp = await db.query(
    `SELECT to_char(now() AT TIME ZONE 'America/Costa_Rica', 'YYYYMMDDHH24MI') AS stamp`
  );
  const base = `S${stamp.rows[0].stamp}`;
  for (let n = 0; n < 50; n += 1) {
    const code = n === 0 ? base : `${base}-${n}`;
    const exists = await db.query(
      `SELECT 1
       FROM fruit_selection_receipts
       WHERE client_id = $1 AND lower(receipt_number) = lower($2)`,
      [clientId, code]
    );
    if (!exists.rows[0]) return code;
  }
  httpError('No se pudo asignar el número de recibo.', 409);
}

async function saveSelection({ clientId, userId, body }) {
  const lotId = assertUuid(body?.lotId ?? body?.lot_id, 'Seleccione el lote.');
  const close = body?.close === true;
  return withTenantTransaction(clientId, async (db) => {
    await db.query(
      `SELECT id FROM fruit_lots WHERE id = $1 AND client_id = $2 FOR UPDATE`,
      [lotId, clientId]
    );
    await db.query(
      `SELECT id FROM fruit_lot_boxes WHERE lot_id = $1 AND client_id = $2 FOR UPDATE`,
      [lotId, clientId]
    );
    await db.query(
      `SELECT id FROM fruit_stock_lines WHERE lot_id = $1 AND client_id = $2 FOR UPDATE`,
      [lotId, clientId]
    );
    const detail = await loadLotDetail(db, clientId, lotId);
    if (!detail) httpError('El lote no está en recepción.', 404);
    if (detail.receipt_id) httpError('Este lote ya tiene recibo de selección.', 409);
    if (!detail.boxes.length) httpError('Este lote no tiene las cajas de la recepción.', 400);
    if (!detail.calibers.length) {
      httpError('No hay calibres vigentes para la fecha de esta recepción.', 400);
    }
    const responsible = await requireSelectionResponsible(
      db,
      clientId,
      body?.responsibleWorkerId ?? body?.responsible_worker_id
    );
    await db.query(
      `UPDATE fruit_lots
       SET selection_responsible_worker_id = $3,
           updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [lotId, clientId, responsible.id]
    );

    const knownBoxes = detail.boxes.map((box) => box.box_number);
    const boxNumbers = parseBoxNumbers(body?.boxNumbers ?? body?.box_numbers, knownBoxes);
    const notAssociate = detail.not_associate === true;
    const samePrices = !notAssociate || body?.samePrices === true || body?.same_prices === true;
    const received = cents(detail.received_kg);
    if (received == null || received <= 0) httpError('Los kilos recibidos del lote no son válidos.', 400);
    const lines = applyReceptionWaste(
      parseLines(body?.lines, detail.calibers, {
        customPrice: notAssociate && !samePrices,
        requirePrice: close && notAssociate && !samePrices,
      }),
      received,
      receptionWasteCents(detail),
      { allowOverLimit: !close }
    );
    const classified = lines.reduce((sum, line) => sum + line.kilos, 0);
    const fruitSum = lines.reduce((sum, line) => sum + line.fruit, 0);
    const expectedFruit = received + receptionWasteCents(detail);
    const surplus = fruitSum - expectedFruit;
    if (classified > received && (close || surplus <= MAX_ADJUSTMENT_CENTS)) {
      httpError('Los kilos netos superan los kilos del recibo de recepción.', 400);
    }
    const allBoxes = boxNumbers.length === knownBoxes.length;
    if (!close && surplus > 0 && surplus <= MAX_ADJUSTMENT_CENTS) {
      httpError('El pesaje supera la recepción. Marque todas las cajas y apruebe el ajuste a roña para guardarlo.', 400);
    }
    let adjustment = null;
    if (close) {
      if (!allBoxes) httpError('Incluya todas las cajas del lote para cerrarlo.', 400);
      assertClosedWeight({
        classified,
        received,
        fruitSum,
        expectedFruit,
        receptionWaste: receptionWasteCents(detail),
      });
      const missingPrice = lines.find((line) => linePrice(line) == null);
      if (missingPrice) {
        httpError(
          notAssociate
            ? `Indique el precio por kilo de ${missingPrice.caliber.name}, o use los mismos precios que los asociados.`
            : `Defina el precio por kilo de ${missingPrice.caliber.name} antes de emitir el recibo.`,
          400
        );
      }
      adjustment = readAdjustment(body, detail.calibers, lines, surplus, { notAssociate, samePrices });
    }

    const storedLines = await attachDestinations(db, clientId, body?.lines, lines);
    await db.query(
      `DELETE FROM fruit_selection_draft_lines
       WHERE lot_id = $1 AND client_id = $2`,
      [lotId, clientId]
    );
    if (!close) {
      for (const line of storedLines) {
        await db.query(
          `INSERT INTO fruit_selection_draft_lines (
             client_id, lot_id, caliber_id, box_count, gross_kg, tare_kg, waste_kg, net_kg, price_per_kg,
             location_kind, cold_room_id
           )
           VALUES ($1, $2, $3, $4, $5::numeric, $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10, $11)`,
          [
            clientId,
            lotId,
            line.caliber.id,
            line.boxCount,
            fromCents(line.gross),
            fromCents(line.tare),
            fromCents(line.waste),
            fromCents(line.kilos),
            line.price == null ? null : fromCents(line.price),
            line.destination.location_kind,
            line.destination.cold_room_id,
          ]
        );
      }
      await holdSelectionAsUnclassified(db, clientId, lotId, userId);
    } else {
      await assertNoOpenInventoryCount(db, clientId, detail.fruit_type_id);
      const pendingPlace = remainderPlace(detail.boxes, boxNumbers);
      await replaceClassifiedStock(db, clientId, lotId, userId, storedLines);
      const remainder = received - classified;
      if (remainder > 0) {
        await db.query(
          `INSERT INTO fruit_stock_lines (
             client_id, lot_id, location_kind, cold_room_id, caliber_id, kilos,
             created_by_user_id, updated_by_user_id
           )
           VALUES ($1, $2, $3, $4, NULL, $5::numeric, $6, $6)`,
          [
            clientId,
            lotId,
            pendingPlace.location_kind,
            pendingPlace.cold_room_id,
            fromCents(remainder),
            userId || null,
          ]
        );
      }
      const shortfall = expectedFruit - fruitSum;
      if (shortfall > 0) await recordSelectionShrink(db, clientId, lotId, userId, shortfall);
    }
    await db.query(
      `UPDATE fruit_lot_boxes
       SET classified_at = CASE WHEN box_number = ANY($3::int[]) THEN now() ELSE NULL END,
           updated_at = now()
       WHERE lot_id = $1 AND client_id = $2`,
      [lotId, clientId, boxNumbers]
    );

    let receiptId = null;
    const billed = close ? paymentLines(lines, adjustment) : null;
    if (close) {
      const { amounts, subtotal, iva, fruitTotal } = closeAccounts(billed.lines);
      const totalKilos = amounts.reduce((sum, line) => sum + line.kilos, 0);
      const affiliationPlan = await affiliation.planReceiptWithholding(db, {
        clientId,
        associateId: detail.associate_id,
        notAssociate: detail.not_associate === true,
        fruitTotalCents: fruitTotal,
        percentValue: body?.affiliationPercent ?? body?.affiliation_percent,
      });
      const receiptNumber = await nextReceiptNumber(db, clientId);
      const inserted = await db.query(
        `INSERT INTO fruit_selection_receipts (
           client_id, lot_id, receipt_number, associate_id, fruit_type_id,
           organization_name, associate_name, associate_id_number, fruit_name, lot_number,
           received_on, received_kg, total_kilos, subtotal, iva, total, iva_rate, box_numbers,
           affiliation_percent, affiliation_withholding, affiliation_balance_after, amount_payable,
           adjustment_kg, adjustment_caliber_id, adjustment_caliber_name, adjustment_price_per_kg,
           adjustment_source_caliber_id, adjustment_source_caliber_name,
           created_by_user_id, responsible_worker_id
         )
         VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9, $10,
           $11::date, $12::numeric, $13::numeric, $14::numeric, $15::numeric, $16::numeric, 0.0100, $17::int[],
           $18::numeric, $19::numeric, $20::numeric, $21::numeric,
           $22::numeric, $23, $24, $25::numeric,
           $26, $27,
           $28, $29
         )
         RETURNING id`,
        [
          clientId,
          lotId,
          receiptNumber,
          detail.associate_id,
          detail.fruit_type_id,
          detail.organization_name,
          detail.associate_name,
          detail.associate_id_number,
          detail.fruit_name,
          detail.lot_number,
          detail.received_on,
          fromCents(received),
          fromCents(totalKilos),
          fromCents(subtotal),
          fromCents(iva),
          fromCents(fruitTotal),
          boxNumbers,
          affiliationPlan.percent == null ? null : affiliationPlan.percent.toFixed(2),
          fromCents(affiliationPlan.withholding),
          affiliationPlan.balanceAfter == null ? null : fromCents(affiliationPlan.balanceAfter),
          affiliationPlan.payable == null ? null : fromCents(affiliationPlan.payable),
          fromCents(adjustment ? adjustment.cents : 0),
          adjustment ? adjustment.caliber.id : null,
          adjustment ? adjustment.caliber.name : null,
          adjustment ? fromCents(adjustment.price) : null,
          null,
          null,
          userId || null,
          responsible.id,
        ]
      );
      receiptId = inserted.rows[0].id;
      await affiliation.recordReceiptWithholding(db, { clientId, plan: affiliationPlan, receiptId });
      for (let index = 0; index < amounts.length; index += 1) {
        const line = amounts[index];
        await db.query(
          `INSERT INTO fruit_selection_receipt_lines (
             client_id, receipt_id, caliber_id, caliber_name, kilos, price_per_kg,
             subtotal, iva, line_total, sort_order, box_count, gross_kg, tare_kg, waste_kg
           )
           VALUES (
             $1, $2, $3, $4, $5::numeric, $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10,
             $11, $12::numeric, $13::numeric, $14::numeric
           )`,
          [
            clientId,
            receiptId,
            line.caliber.id,
            line.caliber.name,
            fromCents(line.kilos),
            fromCents(line.price),
            fromCents(line.subtotal),
            fromCents(line.iva),
            fromCents(line.total),
            index,
            line.boxCount,
            optionalCents(line.gross),
            optionalCents(line.tare),
            optionalCents(line.waste),
          ]
        );
      }
    }

    await db.query(
      `UPDATE fruit_lots
       SET received_kg = COALESCE($4::numeric, received_kg),
           updated_by_user_id = $3,
           updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [
        lotId,
        clientId,
        userId || null,
        close ? fromCents(received) : null,
      ]
    );
    return { closed: close, receiptId, lotId };
  });
}

async function getReceipt({ clientId, receiptId }) {
  const id = assertUuid(receiptId, 'El recibo no es válido.');
  const header = await pool.query(
    `SELECT r.id,
            r.lot_id,
            r.receipt_number,
            r.associate_id,
            r.organization_name,
            r.associate_name,
            NULLIF(btrim(a.associate_number), '') AS associate_number,
            r.associate_id_number,
            r.fruit_name,
            r.lot_number,
            r.received_on::text AS received_on,
            r.received_kg::text AS received_kg,
            l.gross_kg::text AS gross_kg,
            l.box_count,
            l.waste_kg::text AS lot_waste_kg,
            r.total_kilos::text AS total_kilos,
            r.adjustment_kg::text AS adjustment_kg,
            r.adjustment_caliber_name,
            r.adjustment_source_caliber_name,
            r.adjustment_price_per_kg::text AS adjustment_price_per_kg,
            r.subtotal::text AS subtotal,
            r.iva::text AS iva,
            r.total::text AS total,
            r.affiliation_percent::text AS affiliation_percent,
            r.affiliation_withholding::text AS affiliation_withholding,
            r.affiliation_balance_after::text AS affiliation_balance_after,
            r.amount_payable::text AS amount_payable,
            r.box_numbers,
            r.responsible_worker_id,
            concat_ws(' ', rw.first_name, rw.last_name_1, rw.last_name_2) AS responsible_name,
            r.voided_at IS NOT NULL AS voided,
            to_char(r.created_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD') AS receipt_date,
            to_char(r.created_at AT TIME ZONE 'America/Costa_Rica', 'HH24:MI') AS receipt_time,
            to_char(r.updated_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD') AS edited_date,
            to_char(r.updated_at AT TIME ZONE 'America/Costa_Rica', 'HH24:MI') AS edited_time,
            to_char(r.voided_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD') AS voided_date,
            to_char(r.voided_at AT TIME ZONE 'America/Costa_Rica', 'HH24:MI') AS voided_time
     FROM fruit_selection_receipts r
     JOIN fruit_lots l ON l.id = r.lot_id AND l.client_id = r.client_id
     LEFT JOIN associates a ON a.id = r.associate_id AND a.client_id = r.client_id
     LEFT JOIN workers rw ON rw.id = r.responsible_worker_id AND rw.client_id = r.client_id
     WHERE r.id = $1 AND r.client_id = $2`,
    [id, clientId]
  );
  if (!header.rows[0]) return null;
  const blocked = await pool.query(
    `SELECT 1
     FROM fruit_pick_list_lines pl
     JOIN fruit_pick_lists p ON p.id = pl.pick_list_id AND p.client_id = pl.client_id
     WHERE pl.lot_id = $1 AND pl.client_id = $2 AND p.status <> 'voided'
     LIMIT 1`,
    [header.rows[0].lot_id, clientId]
  );
  const lines = await pool.query(
    `SELECT caliber_id,
            caliber_name,
            box_count,
            gross_kg::text AS gross_kg,
            tare_kg::text AS tare_kg,
            waste_kg::text AS waste_kg,
            kilos::text AS kilos,
            price_per_kg::text AS price_per_kg,
            subtotal::text AS subtotal,
            iva::text AS iva,
            line_total::text AS line_total,
            sort_order
     FROM fruit_selection_receipt_lines
     WHERE receipt_id = $1 AND client_id = $2
     ORDER BY sort_order, caliber_name`,
    [id, clientId]
  );
  return {
    ...header.rows[0],
    can_change: header.rows[0].voided !== true && !blocked.rows[0],
    lines: lines.rows,
    associate_lines: associateReceiptLines(lines.rows),
  };
}

async function receiptPdf({ clientId, receiptId }) {
  const receipt = await getReceipt({ clientId, receiptId });
  if (!receipt) return null;
  const payload = {
    ...receipt,
    total_kilos_cents: cents(receipt.total_kilos),
    subtotal_cents: cents(receipt.subtotal),
    iva_cents: cents(receipt.iva),
    total_cents: cents(receipt.total),
    affiliation_percent: receipt.affiliation_percent,
    affiliation_withholding_cents: cents(receipt.affiliation_withholding) || 0,
    affiliation_balance_after_cents: cents(receipt.affiliation_balance_after),
    amount_payable_cents: cents(receipt.amount_payable),
    lines: (receipt.associate_lines || receipt.lines).map((line) => ({
      caliber_name: line.caliber_name,
      box_count: line.box_count,
      gross_cents: cents(line.gross_kg),
      tare_cents: cents(line.tare_kg),
      waste_cents: cents(line.waste_kg),
      kilos_cents: cents(line.kilos),
      price_cents: cents(line.price_per_kg),
      subtotal_cents: cents(line.subtotal),
      iva_cents: cents(line.iva),
      total_cents: cents(line.line_total),
    })),
  };
  const pdf = await buildSelectionPdf(payload);
  return { filename: `recibo-${receipt.receipt_number}.pdf`, pdf };
}

async function assertNoActivePick(db, clientId, lotId) {
  const blocked = await db.query(
    `SELECT 1
     FROM fruit_pick_list_lines pl
     JOIN fruit_pick_lists p ON p.id = pl.pick_list_id AND p.client_id = pl.client_id
     WHERE pl.lot_id = $1 AND pl.client_id = $2 AND p.status <> 'voided'
     LIMIT 1`,
    [lotId, clientId]
  );
  if (blocked.rows[0]) {
    httpError('Esta selección ya está en un alistado. Anule el alistado antes de cambiarla.', 409);
  }
}

async function restoreUnclassified(db, clientId, lotId, userId, receivedKg) {
  const lot = await db.query(
    `SELECT waste_kg::text AS waste_kg
     FROM fruit_lots
     WHERE id = $1 AND client_id = $2`,
    [lotId, clientId]
  );
  const physical = fromCents((cents(receivedKg) || 0) + (cents(lot.rows[0]?.waste_kg) || 0));
  await db.query(
    `DELETE FROM fruit_stock_lines WHERE lot_id = $1 AND client_id = $2`,
    [lotId, clientId]
  );
  await db.query(
    `INSERT INTO fruit_stock_lines (
       client_id, lot_id, location_kind, cold_room_id, caliber_id, kilos,
       created_by_user_id, updated_by_user_id
     )
     VALUES ($1, $2, 'boxes', NULL, NULL, $3::numeric, $4, $4)`,
    [clientId, lotId, physical, userId || null]
  );
  await db.query(
    `UPDATE fruit_lot_boxes
     SET location_kind = 'boxes',
         cold_room_id = NULL,
         classified_at = NULL,
         updated_at = now()
     WHERE lot_id = $1 AND client_id = $2`,
    [lotId, clientId]
  );
  await db.query(
    `DELETE FROM fruit_selection_draft_lines WHERE lot_id = $1 AND client_id = $2`,
    [lotId, clientId]
  );
}

async function voidSelection({ clientId, userId, receiptId }) {
  const id = assertUuid(receiptId, 'El recibo no es válido.');
  return withTenantTransaction(clientId, async (db) => {
    const current = await db.query(
      `SELECT id, lot_id, received_kg::text AS received_kg, voided_at
       FROM fruit_selection_receipts
       WHERE id = $1 AND client_id = $2
       FOR UPDATE`,
      [id, clientId]
    );
    if (!current.rows[0]) httpError('El recibo no existe.', 404);
    if (current.rows[0].voided_at) httpError('Este recibo ya está anulado.', 409);
    const lotId = current.rows[0].lot_id;
    await db.query(
      `SELECT id FROM fruit_lots WHERE id = $1 AND client_id = $2 FOR UPDATE`,
      [lotId, clientId]
    );
    await assertNoActivePick(db, clientId, lotId);
    await db.query(
      `DELETE FROM associate_affiliation_movements WHERE receipt_id = $1 AND client_id = $2`,
      [id, clientId]
    );
    await restoreUnclassified(db, clientId, lotId, userId, current.rows[0].received_kg);
    await db.query(
      `UPDATE fruit_lots
       SET received_kg = $3::numeric,
           updated_by_user_id = $4,
           updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [lotId, clientId, current.rows[0].received_kg, userId || null]
    );
    await db.query(
      `UPDATE fruit_selection_receipts
       SET voided_at = now()
       WHERE id = $1 AND client_id = $2`,
      [id, clientId]
    );
    return { id, lotId };
  });
}

async function resetSelectionDraft({ clientId, userId, lotId }) {
  const id = assertUuid(lotId, 'El lote no es válido.');
  return withTenantTransaction(clientId, async (db) => {
    const lot = await db.query(
      `SELECT id, received_kg::text AS received_kg, voided_at
       FROM fruit_lots
       WHERE id = $1 AND client_id = $2 AND received_at IS NOT NULL
       FOR UPDATE`,
      [id, clientId]
    );
    if (!lot.rows[0]) httpError('El lote no está en recepción.', 404);
    if (lot.rows[0].voided_at) httpError('Esta recepción está anulada.', 409);
    const receipt = await db.query(
      `SELECT id
       FROM fruit_selection_receipts
       WHERE lot_id = $1 AND client_id = $2 AND voided_at IS NULL`,
      [id, clientId]
    );
    if (receipt.rows[0]) httpError('Esta selección ya tiene recibo. Anule el recibo.', 409);
    await assertNoActivePick(db, clientId, id);
    await restoreUnclassified(db, clientId, id, userId, lot.rows[0].received_kg);
    await db.query(
      `UPDATE fruit_lots
       SET selection_responsible_worker_id = NULL,
           updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [id, clientId]
    );
    return { lotId: id };
  });
}

async function updateSelection({ clientId, userId, receiptId, body }) {
  const id = assertUuid(receiptId, 'El recibo no es válido.');
  return withTenantTransaction(clientId, async (db) => {
    const current = await db.query(
      `SELECT id, lot_id, received_kg::text AS received_kg, voided_at
       FROM fruit_selection_receipts
       WHERE id = $1 AND client_id = $2
       FOR UPDATE`,
      [id, clientId]
    );
    if (!current.rows[0]) httpError('El recibo no existe.', 404);
    if (current.rows[0].voided_at) httpError('Este recibo está anulado.', 409);
    const lotId = current.rows[0].lot_id;
    await db.query(`SELECT id FROM fruit_lots WHERE id = $1 AND client_id = $2 FOR UPDATE`, [lotId, clientId]);
    await db.query(`SELECT id FROM fruit_lot_boxes WHERE lot_id = $1 AND client_id = $2 FOR UPDATE`, [lotId, clientId]);
    await db.query(`SELECT id FROM fruit_stock_lines WHERE lot_id = $1 AND client_id = $2 FOR UPDATE`, [lotId, clientId]);
    await assertNoActivePick(db, clientId, lotId);
    const detail = await loadLotDetail(db, clientId, lotId);
    if (!detail) httpError('El lote no está en recepción.', 404);
    if (!detail.boxes.length) httpError('Este lote no tiene las cajas de la recepción.', 400);
    const responsible = await requireSelectionResponsible(
      db,
      clientId,
      body?.responsibleWorkerId ?? body?.responsible_worker_id
    );
    const knownBoxes = detail.boxes.map((box) => box.box_number);
    const boxNumbers = parseBoxNumbers(body?.boxNumbers ?? body?.box_numbers, knownBoxes);
    const notAssociate = detail.not_associate === true;
    const samePrices = !notAssociate || body?.samePrices === true || body?.same_prices === true;
    const received = cents(current.rows[0].received_kg);
    if (received == null || received <= 0) httpError('Los kilos recibidos del lote no son válidos.', 400);
    const lines = applyReceptionWaste(
      parseLines(body?.lines, detail.calibers, {
        customPrice: notAssociate && !samePrices,
        requirePrice: notAssociate && !samePrices,
      }),
      received,
      receptionWasteCents(detail)
    );
    const classified = lines.reduce((sum, line) => sum + line.kilos, 0);
    const fruitSum = lines.reduce((sum, line) => sum + line.fruit, 0);
    const expectedFruit = received + receptionWasteCents(detail);
    const surplus = fruitSum - expectedFruit;
    if (boxNumbers.length !== knownBoxes.length) httpError('Incluya todas las cajas del lote.', 400);
    assertClosedWeight({
      classified,
      received,
      fruitSum,
      expectedFruit,
      receptionWaste: receptionWasteCents(detail),
    });
    const missingPrice = lines.find((line) => linePrice(line) == null);
    if (missingPrice) {
      httpError(`Defina el precio por kilo de ${missingPrice.caliber.name} antes de guardar la selección.`, 400);
    }
    const adjustment = readAdjustment(body, detail.calibers, lines, surplus, { notAssociate, samePrices });
    await db.query(
      `DELETE FROM associate_affiliation_movements WHERE receipt_id = $1 AND client_id = $2`,
      [id, clientId]
    );
    const storedLines = await attachDestinations(db, clientId, body?.lines, lines);
    await replaceClassifiedStock(db, clientId, lotId, userId, storedLines);
    const shortfall = expectedFruit - fruitSum;
    if (shortfall > 0) await recordSelectionShrink(db, clientId, lotId, userId, shortfall);
    await db.query(
      `UPDATE fruit_lots
       SET received_kg = $3::numeric,
           selection_responsible_worker_id = $5,
           updated_by_user_id = $4,
           updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [lotId, clientId, fromCents(received), userId || null, responsible.id]
    );
    await db.query(
      `UPDATE fruit_lot_boxes
       SET classified_at = now(),
           updated_at = now()
       WHERE lot_id = $1 AND client_id = $2`,
      [lotId, clientId]
    );
    const billed = paymentLines(lines, adjustment);
    const { amounts, subtotal, iva, fruitTotal } = closeAccounts(billed.lines);
    const totalKilos = amounts.reduce((sum, line) => sum + line.kilos, 0);
    const affiliationPlan = await affiliation.planReceiptWithholding(db, {
      clientId,
      associateId: detail.associate_id,
      notAssociate: detail.not_associate === true,
      fruitTotalCents: fruitTotal,
      percentValue: body?.affiliationPercent ?? body?.affiliation_percent,
    });
    await db.query(
      `UPDATE fruit_selection_receipts
       SET total_kilos = $3::numeric,
           subtotal = $4::numeric,
           iva = $5::numeric,
           total = $6::numeric,
           box_numbers = $7::int[],
           affiliation_percent = $8::numeric,
           affiliation_withholding = $9::numeric,
           affiliation_balance_after = $10::numeric,
           amount_payable = $11::numeric,
           adjustment_kg = $12::numeric,
           adjustment_caliber_id = $13,
           adjustment_caliber_name = $14,
           adjustment_price_per_kg = $15::numeric,
           adjustment_source_caliber_id = $16,
           adjustment_source_caliber_name = $17,
           responsible_worker_id = $18,
           updated_at = now()
       WHERE id = $1 AND client_id = $2 AND voided_at IS NULL`,
      [
        id,
        clientId,
        fromCents(totalKilos),
        fromCents(subtotal),
        fromCents(iva),
        fromCents(fruitTotal),
        boxNumbers,
        affiliationPlan.percent == null ? null : affiliationPlan.percent.toFixed(2),
        fromCents(affiliationPlan.withholding),
        affiliationPlan.balanceAfter == null ? null : fromCents(affiliationPlan.balanceAfter),
        affiliationPlan.payable == null ? null : fromCents(affiliationPlan.payable),
        fromCents(adjustment ? adjustment.cents : 0),
        adjustment ? adjustment.caliber.id : null,
        adjustment ? adjustment.caliber.name : null,
        adjustment ? fromCents(adjustment.price) : null,
        null,
        null,
        responsible.id,
      ]
    );
    await affiliation.recordReceiptWithholding(db, { clientId, plan: affiliationPlan, receiptId: id });
    await db.query(
      `DELETE FROM fruit_selection_receipt_lines WHERE receipt_id = $1 AND client_id = $2`,
      [id, clientId]
    );
    for (let index = 0; index < amounts.length; index += 1) {
      const line = amounts[index];
      await db.query(
        `INSERT INTO fruit_selection_receipt_lines (
           client_id, receipt_id, caliber_id, caliber_name, kilos, price_per_kg,
           subtotal, iva, line_total, sort_order, box_count, gross_kg, tare_kg, waste_kg
         )
         VALUES (
           $1, $2, $3, $4, $5::numeric, $6::numeric, $7::numeric, $8::numeric, $9::numeric, $10,
           $11, $12::numeric, $13::numeric, $14::numeric
         )`,
        [
          clientId, id, line.caliber.id, line.caliber.name, fromCents(line.kilos), fromCents(line.price),
          fromCents(line.subtotal), fromCents(line.iva), fromCents(line.total), index,
          line.boxCount, optionalCents(line.gross), optionalCents(line.tare), optionalCents(line.waste),
        ]
      );
    }
    return { receiptId: id, lotId };
  });
}

module.exports = {
  lineAmounts,
  splitByWeight,
  applyReceptionWaste,
  associateReceiptLines,
  paymentLines,
  listSelection,
  getLotForSelection,
  saveSelection,
  updateSelection,
  voidSelection,
  resetSelectionDraft,
  getReceipt,
  receiptPdf,
};
