'use strict';

const { withTenantTransaction } = require('../db/tenantTxn');
const transportGuides = require('./transport.service');
const { assertNoOpenInventoryCount } = require('./fruit-inventory-count.service');
const { excludeDiscardStock, excludeDiscardName } = require('./fruit-discard');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PICK_POSITION_NAME = 'Alistado de Fruta';
const TARE_PER_BOX_CENTS = 150;

const ASSOCIATE_NAME_SQL = `
  COALESCE(NULLIF(TRIM(a.full_name), ''), NULLIF(TRIM(a.legal_name), ''), 'Asociado')
`;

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

function signedCents(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw) return null;
  const negative = raw.startsWith('-');
  const amount = cents(negative ? raw.slice(1) : raw);
  if (amount == null) return null;
  return negative ? -amount : amount;
}

function fromCents(amount) {
  const whole = Math.floor(Math.abs(amount) / 100);
  const frac = String(Math.abs(amount) % 100).padStart(2, '0');
  return `${amount < 0 ? '-' : ''}${whole}.${frac}`;
}

function assertUuid(value, message) {
  const id = String(value || '').trim();
  if (!UUID_RE.test(id)) httpError(message, 400);
  return id;
}

async function requirePickResponsible(db, clientId, rawId) {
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
    [workerId, clientId, PICK_POSITION_NAME]
  );
  if (!worker.rows[0]) {
    httpError('El responsable debe ser un trabajador activo con el puesto Alistado de Fruta.', 400);
  }
  return worker.rows[0];
}

async function nextPickNumber(db, clientId) {
  await db.query(
    `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
    ['fruit-pick', String(clientId)]
  );
  const stamp = await db.query(
    `SELECT to_char(now() AT TIME ZONE 'America/Costa_Rica', 'YYYYMMDDHH24MI') AS stamp`
  );
  const base = `A${stamp.rows[0].stamp}`;
  for (let n = 0; n < 50; n += 1) {
    const code = n === 0 ? base : `${base}-${n}`;
    const exists = await db.query(
      `SELECT 1 FROM fruit_pick_lists WHERE client_id = $1 AND lower(pick_number) = lower($2)`,
      [clientId, code]
    );
    if (!exists.rows[0]) return code;
  }
  httpError('No se pudo asignar el número de alistado.', 409);
}

async function loadSources(db, clientId, exceptPickId) {
  const rows = await db.query(
    `SELECT l.id AS lot_id,
            l.lot_number,
            to_char(l.received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS received_at,
            l.associate_id,
            ${ASSOCIATE_NAME_SQL} AS associate_name,
            a.not_associate,
            rl.caliber_id,
            c.name AS caliber_name,
            rl.box_count AS selection_boxes,
            COALESCE((
              SELECT SUM(s.kilos)
              FROM fruit_stock_lines s
              WHERE s.lot_id = l.id
                AND s.client_id = l.client_id
                AND s.caliber_id = rl.caliber_id
                AND s.location_kind IN ('boxes', 'chamber')
            ), 0)::text AS stock_kg,
            COALESCE((
              SELECT SUM(pl.book_kg)
              FROM fruit_pick_list_lines pl
              JOIN fruit_pick_lists p ON p.id = pl.pick_list_id AND p.client_id = pl.client_id
              WHERE pl.lot_id = l.id
                AND pl.client_id = l.client_id
                AND pl.caliber_id = rl.caliber_id
                AND p.status IN ('draft', 'pending_approval')
                AND ($2::uuid IS NULL OR p.id <> $2)
            ), 0)::text AS reserved_kg,
            COALESCE((
              SELECT SUM(pl.box_count)
              FROM fruit_pick_list_lines pl
              JOIN fruit_pick_lists p ON p.id = pl.pick_list_id AND p.client_id = pl.client_id
              WHERE pl.lot_id = l.id
                AND pl.client_id = l.client_id
                AND pl.caliber_id = rl.caliber_id
                AND p.status IN ('draft', 'pending_approval', 'ready')
                AND ($2::uuid IS NULL OR p.id <> $2)
            ), 0)::int AS reserved_boxes
     FROM fruit_selection_receipts r
     JOIN fruit_selection_receipt_lines rl
       ON rl.receipt_id = r.id AND rl.client_id = r.client_id
     JOIN fruit_lots l ON l.id = r.lot_id AND l.client_id = r.client_id
     JOIN associates a ON a.id = l.associate_id AND a.client_id = l.client_id
     JOIN calibers c ON c.id = rl.caliber_id AND c.client_id = rl.client_id
     WHERE r.client_id = $1
       AND r.voided_at IS NULL
       AND l.voided_at IS NULL
       AND rl.caliber_id IS NOT NULL
       AND ${excludeDiscardName('c')}
       AND rl.box_count IS NOT NULL
       AND rl.box_count >= 1
     ORDER BY l.lot_number, c.name`,
    [clientId, exceptPickId || null]
  );
  const moved = await db.query(
    `SELECT l.id AS lot_id,
            l.lot_number,
            to_char(l.received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS received_at,
            l.associate_id,
            ${ASSOCIATE_NAME_SQL} AS associate_name,
            a.not_associate,
            s.caliber_id,
            c.name AS caliber_name,
            0 AS selection_boxes,
            SUM(s.kilos)::text AS stock_kg,
            COALESCE((
              SELECT SUM(pl.book_kg)
              FROM fruit_pick_list_lines pl
              JOIN fruit_pick_lists p ON p.id = pl.pick_list_id AND p.client_id = pl.client_id
              WHERE pl.lot_id = l.id
                AND pl.client_id = l.client_id
                AND pl.caliber_id = s.caliber_id
                AND p.status IN ('draft', 'pending_approval')
                AND ($2::uuid IS NULL OR p.id <> $2)
            ), 0)::text AS reserved_kg,
            0 AS reserved_boxes
     FROM fruit_stock_lines s
     JOIN fruit_lots l ON l.id = s.lot_id AND l.client_id = s.client_id
     JOIN associates a ON a.id = l.associate_id AND a.client_id = l.client_id
     JOIN calibers c ON c.id = s.caliber_id AND c.client_id = s.client_id
     WHERE s.client_id = $1
       AND s.location_kind IN ('boxes', 'chamber')
       AND ${excludeDiscardStock('s')}
       AND s.caliber_id IS NOT NULL
       AND l.voided_at IS NULL
       AND EXISTS (
         SELECT 1
         FROM fruit_selection_receipts r
         WHERE r.lot_id = l.id
           AND r.client_id = l.client_id
           AND r.voided_at IS NULL
       )
       AND NOT EXISTS (
         SELECT 1
         FROM fruit_selection_receipts r
         JOIN fruit_selection_receipt_lines rl
           ON rl.receipt_id = r.id AND rl.client_id = r.client_id
         WHERE r.lot_id = l.id
           AND r.client_id = l.client_id
           AND r.voided_at IS NULL
           AND rl.caliber_id = s.caliber_id
           AND rl.box_count >= 1
       )
     GROUP BY l.id, l.lot_number, l.received_at, l.associate_id, a.full_name, a.legal_name, a.not_associate,
              s.caliber_id, c.name`,
    [clientId, exceptPickId || null]
  );
  rows.rows.push(...moved.rows);
  return rows.rows.map((row) => {
    const stock = cents(row.stock_kg) || 0;
    const reserved = cents(row.reserved_kg) || 0;
    const availableKg = Math.max(0, stock - reserved);
    const availableBoxes = Math.max(0, Number(row.selection_boxes) - Number(row.reserved_boxes || 0));
    return {
      lot_id: row.lot_id,
      lot_number: row.lot_number,
      received_at: row.received_at || '',
      associate_id: row.associate_id,
      associate_name: row.associate_name,
      not_associate: row.not_associate === true,
      caliber_id: row.caliber_id,
      caliber_name: row.caliber_name,
      available_kg: fromCents(availableKg),
      available_boxes: availableBoxes,
    };
  }).filter((row) => cents(row.available_kg) > 0);
}

function sourceKey(lotId, caliberId) {
  return `${lotId}:${caliberId}`;
}

function parseLines(bodyLines, sources) {
  if (!Array.isArray(bodyLines) || bodyLines.length === 0) {
    httpError('Agregue al menos una línea de alistado.', 400);
  }
  const byKey = new Map(sources.map((row) => [sourceKey(row.lot_id, row.caliber_id), row]));
  const seen = new Set();
  return bodyLines.map((line, index) => {
    const lotId = assertUuid(line?.lotId ?? line?.lot_id, 'Seleccione el lote.');
    const caliberId = assertUuid(line?.caliberId ?? line?.caliber_id, 'Seleccione el calibre.');
    const key = sourceKey(lotId, caliberId);
    if (seen.has(key)) httpError('Un calibre del mismo lote solo puede ir una vez en el alistado.', 400);
    seen.add(key);
    const source = byKey.get(key);
    if (!source) httpError('Esa fruta ya no está disponible para alistar.', 400);
    const boxCount = Number(String(line?.boxCount ?? line?.box_count ?? '').trim());
    if (!Number.isInteger(boxCount) || boxCount < 1) httpError('Indique la cantidad de cajas.', 400);
    if (boxCount > source.available_boxes) {
      httpError(`De ${source.caliber_name} en ${source.lot_number} solo quedan ${source.available_boxes} cajas.`, 400);
    }
    const book = cents(line?.bookKg ?? line?.book_kg);
    const available = cents(source.available_kg) || 0;
    if (book == null || book <= 0) httpError('Indique los kilos a alistar.', 400);
    if (book > available) {
      httpError(`De ${source.caliber_name} en ${source.lot_number} solo hay ${source.available_kg} kg disponibles.`, 400);
    }
    const gross = cents(line?.grossKg ?? line?.gross_kg);
    if (gross == null || gross <= 0) httpError('Indique el peso bruto del pesaje.', 400);
    const tare = boxCount * TARE_PER_BOX_CENTS;
    const net = gross - tare;
    if (net <= 0) {
      httpError(`El peso total de ${source.caliber_name} no cubre el peso de las cajas.`, 400);
    }
    const finishes = book >= available;
    if (!finishes && net >= available) {
      httpError(`El pesaje de ${source.caliber_name} en ${source.lot_number} cubre todo lo disponible. Para calcular la merma, aliste los ${source.available_kg} kg.`, 400);
    }
    return {
      lotId,
      caliberId,
      associateId: source.associate_id,
      lotNumber: source.lot_number,
      associateName: source.associate_name,
      caliberName: source.caliber_name,
      boxCount,
      gross,
      tare,
      waste: 0,
      net,
      book,
      shrink: finishes ? book - net : 0,
      sortOrder: index,
    };
  });
}

function allocateShrink(lines, shrinkCents) {
  const total = lines.reduce((sum, line) => sum + line.book, 0);
  const negative = shrinkCents < 0;
  const magnitude = Math.abs(shrinkCents);
  const parts = lines.map((line, index) => {
    const exact = total === 0 ? 0 : (magnitude * line.book) / total;
    const base = Math.floor(exact);
    return { index, base, rest: exact - base, book: line.book };
  });
  const given = parts.reduce((sum, part) => sum + part.base, 0);
  const order = [...parts].sort((a, b) => b.rest - a.rest || b.book - a.book || a.index - b.index);
  const left = magnitude - given;
  for (let i = 0; i < left; i += 1) order[i].base += 1;
  return parts.map((part) => {
    const shrink = negative ? -part.base : part.base;
    return { shrink, net: part.book - shrink };
  });
}

function readOrderedNet(salida, caliberName, required) {
  const raw = String(salida?.orderedNetKg ?? salida?.ordered_net_kg ?? '').trim().replace(',', '.');
  if (!raw) {
    if (required) httpError(`Indique el neto solicitado de ${caliberName}.`, 400);
    return null;
  }
  const amount = cents(raw);
  if (amount == null || amount <= 0) {
    httpError(`El neto solicitado de ${caliberName} debe ser mayor que 0, con hasta 2 decimales.`, 400);
  }
  return amount;
}

function readPack(pack) {
  if (!pack) return { state: 'empty' };
  const boxText = String(pack.boxCount ?? pack.box_count ?? '').trim();
  const grossText = String(pack.grossKg ?? pack.gross_kg ?? '').trim();
  if (!boxText && !grossText) return { state: 'empty' };
  if (!boxText || !grossText) return { state: 'partial' };
  const boxCount = Number(boxText);
  const gross = cents(grossText);
  if (!Number.isInteger(boxCount) || boxCount < 1 || gross == null || gross <= 0) return { state: 'invalid' };
  const tare = boxCount * TARE_PER_BOX_CENTS;
  const customerShrink = 0;
  const fruit = gross - tare;
  const net = fruit;
  if (net <= 0) return { state: 'light' };
  return { state: 'ready', boxCount, gross, tare, customerShrink, fruit, net };
}

function parsePick(body, sources, options = {}) {
  const progress = options.progress === true;
  const bodyLines = Array.isArray(body?.lines) ? body.lines : [];
  if (!progress && bodyLines.length === 0) {
    httpError('Agregue al menos una línea de alistado.', 400);
  }
  if (bodyLines.length === 0) return { packs: [], loose: [] };
  const byKey = new Map(sources.map((row) => [sourceKey(row.lot_id, row.caliber_id), row]));
  const seen = new Set();
  const groups = new Map();
  const lines = bodyLines.map((line, index) => {
    const lotId = assertUuid(line?.lotId ?? line?.lot_id, 'Seleccione el lote.');
    const caliberId = assertUuid(line?.caliberId ?? line?.caliber_id, 'Seleccione el calibre.');
    const key = sourceKey(lotId, caliberId);
    if (seen.has(key)) httpError('Un calibre del mismo lote solo puede ir una vez en el alistado.', 400);
    seen.add(key);
    const source = byKey.get(key);
    if (!source) httpError('Esa fruta ya no está disponible para alistar.', 400);
    const book = cents(line?.bookKg ?? line?.book_kg);
    const available = cents(source.available_kg) || 0;
    if (book == null || book <= 0) httpError('Indique los kilos a alistar.', 400);
    if (book > available) {
      httpError(`De ${source.caliber_name} en ${source.lot_number} solo hay ${source.available_kg} kg disponibles.`, 400);
    }
    const parsed = {
      lotId,
      caliberId,
      associateId: source.associate_id,
      lotNumber: source.lot_number,
      associateName: source.associate_name,
      caliberName: source.caliber_name,
      boxCount: 0,
      gross: 0,
      tare: 0,
      waste: 0,
      net: book,
      book,
      shrink: 0,
      sortOrder: index,
    };
    if (!groups.has(caliberId)) groups.set(caliberId, []);
    groups.get(caliberId).push(parsed);
    return parsed;
  });

  const packsBody = Array.isArray(body?.packs) ? body.packs : [];
  const used = new Set();
  const usedPacks = new Set();
  const packs = [];
  const packed = new Set();
  let sortOrder = 0;
  for (const [caliberId, group] of groups) {
    const pack = packsBody.find((item) => String(item?.caliberId ?? item?.caliber_id) === caliberId);
    const name = group[0].caliberName;
    const weighed = readPack(pack, options.shrinkPerBoxCents || 0);
    if (weighed.state !== 'ready') {
      if (progress && (weighed.state === 'empty' || weighed.state === 'partial')) continue;
      if (!pack || weighed.state === 'empty' || weighed.state === 'partial') httpError(`Indique las cajas de ${name}.`, 400);
      if (weighed.state === 'light') httpError(`El peso de ${name} no cubre el peso de las cajas.`, 400);
      httpError(`Indique las cajas y el peso bruto de ${name}.`, 400);
    }
    used.add(caliberId);
    const { boxCount, gross, tare, customerShrink, fruit, net } = weighed;
    const book = group.reduce((sum, line) => sum + line.book, 0);
    const shrink = book - fruit;
    const shares = allocateShrink(group, shrink);
    group.forEach((line, index) => {
      if (shares[index].net <= 0) {
        httpError(`La merma de ${name} es mayor que los kilos apartados de ${line.lotNumber}. Revise el peso bruto o los kilos a alistar.`, 400);
      }
      line.net = shares[index].net;
      line.shrink = shares[index].shrink;
    });
    group.forEach((line) => packed.add(line));
    packs.push({
      caliberId,
      caliberName: name,
      boxCount,
      gross,
      tare,
      customerShrink,
      net,
      book,
      shrink,
      sortOrder,
      lines: group,
    });
    sortOrder += 1;
  }
  packsBody.forEach((pack) => {
    const caliberId = String(pack?.caliberId ?? pack?.caliber_id ?? '');
    if (!caliberId) return;
    if (usedPacks.has(caliberId)) httpError('Un calibre solo puede tener un grupo de cajas.', 400);
    usedPacks.add(caliberId);
    if (!used.has(caliberId)) {
      const weighed = readPack(pack, options.shrinkPerBoxCents || 0);
      if (progress && (weighed.state === 'empty' || weighed.state === 'partial')) return;
      httpError('Hay cajas de un calibre que no tiene fruta apartada.', 400);
    }
  });
  return { packs, loose: lines.filter((line) => !packed.has(line)) };
}

async function loadCaliberNames(db, clientId) {
  const rows = await db.query(
    `SELECT id, name
     FROM calibers
     WHERE client_id = $1`,
    [clientId]
  );
  return new Map(rows.rows.map((row) => [String(row.id).toLowerCase(), row.name]));
}

async function loadCustomerCalibers(db, clientId, customerId) {
  const rows = await db.query(
    `SELECT id, name, cabys_code
     FROM customer_calibers
     WHERE client_id = $1 AND customer_id = $2`,
    [clientId, customerId]
  );
  return new Map(rows.rows.map((row) => [String(row.id).toLowerCase(), row]));
}

function lotsForCaliber(sources, caliberId, usedBook) {
  const byKey = new Map();
  sources.forEach((source) => {
    if (String(source.caliber_id) !== String(caliberId)) return;
    const key = sourceKey(source.lot_id, source.caliber_id);
    if (byKey.has(key)) return;
    const available = Math.max(0, (cents(source.available_kg) || 0) - (usedBook.get(key) || 0));
    byKey.set(key, {
      key,
      lotId: source.lot_id,
      caliberId: source.caliber_id,
      associateId: source.associate_id,
      lotNumber: source.lot_number,
      associateName: source.associate_name,
      caliberName: source.caliber_name,
      receivedAt: source.received_at || '9999-99-99',
      available,
    });
  });
  return [...byKey.values()]
    .filter((lot) => lot.available > 0)
    .sort((a, b) => {
      if (a.receivedAt !== b.receivedAt) return a.receivedAt < b.receivedAt ? -1 : 1;
      const lot = String(a.lotNumber).localeCompare(String(b.lotNumber), 'es');
      if (lot) return lot;
      return String(a.lotId).localeCompare(String(b.lotId));
    });
}

function lineFromLot(lot, book, countShrink) {
  return {
    lotId: lot.lotId,
    caliberId: lot.caliberId,
    associateId: lot.associateId,
    lotNumber: lot.lotNumber,
    associateName: lot.associateName,
    caliberName: lot.caliberName,
    boxCount: 0,
    gross: 0,
    tare: 0,
    waste: 0,
    net: book - countShrink,
    book,
    shrink: countShrink,
    countShrink,
  };
}

function allocateFifoParts(lots, pickCents, shortCents) {
  const active = lots.filter((lot) => lot.available > 0);
  const shares = shortCents > 0
    ? allocateShrink(active.map((lot) => ({ book: lot.available })), shortCents)
    : [];
  let pickLeft = pickCents;
  let shortLeft = shortCents;
  const lines = [];
  active.forEach((lot, index) => {
    const countShrink = Math.min(lot.available, Math.max(shares[index]?.shrink || 0, 0));
    const room = lot.available - countShrink;
    shortLeft -= countShrink;
    const picked = Math.min(room, Math.max(pickLeft, 0));
    pickLeft -= picked;
    const book = countShrink + picked;
    if (book <= 0) return;
    lines.push(lineFromLot(lot, book, countShrink));
  });
  return { lines, pickLeft, shortLeft };
}

function applyCountAndScale(group, scaleShrink) {
  const pickLines = group.filter((line) => line.book - (line.countShrink || 0) > 0);
  const shares = pickLines.length
    ? allocateShrink(pickLines.map((line) => ({ book: line.book - (line.countShrink || 0) })), scaleShrink)
    : [];
  let shareIndex = 0;
  return group.map((line) => {
    const countShrink = line.countShrink || 0;
    const picked = line.book - countShrink;
    if (picked <= 0) {
      return { ...line, countShrink: line.book, net: 0, shrink: line.book };
    }
    const share = shares[shareIndex];
    shareIndex += 1;
    return {
      ...line,
      countShrink,
      shrink: countShrink + share.shrink,
      net: line.book - (countShrink + share.shrink),
    };
  });
}

function parseSalidas(body, sources, caliberNames, options = {}) {
  const progress = options.progress === true;
  const salidas = Array.isArray(body?.salidas) ? body.salidas : [];
  if (!progress && salidas.length === 0) httpError('Agregue al menos una salida.', 400);
  const byKey = new Map(sources.map((row) => [sourceKey(row.lot_id, row.caliber_id), row]));
  const usedBook = new Map();
  const packs = [];
  salidas.forEach((salida) => {
    const takesBody = Array.isArray(salida?.takes) ? salida.takes : [];
    const filled = takesBody.filter((take) => String(take?.lotId ?? take?.lot_id ?? '').trim());
    const caliberText = String(salida?.caliberId ?? salida?.caliber_id ?? '').trim();
    const boxText = String(salida?.boxCount ?? salida?.box_count ?? '').trim();
    const grossText = String(salida?.grossKg ?? salida?.gross_kg ?? '').trim();
    const orderedText = String(salida?.orderedNetKg ?? salida?.ordered_net_kg ?? '').trim();
    const pickBodies = Array.isArray(salida?.picks) ? salida.picks : null;
    const hasPicks = Array.isArray(pickBodies) && pickBodies.some((pick) => {
      const listed = Array.isArray(pick?.takes) ? pick.takes : [];
      return listed.some((take) => String(take?.lotId ?? take?.lot_id ?? '').trim())
        || String(pick?.caliberId ?? pick?.caliber_id ?? '').trim()
        || String(pick?.pickKg ?? pick?.pick_kg ?? '').trim()
        || pick?.short === true;
    });
    const salesText = String(salida?.customerCaliberId ?? salida?.customer_caliber_id ?? '').trim();
    if (!filled.length && !caliberText && !salesText && !boxText && !grossText && !orderedText && !hasPicks) return;
    let caliberId = null;
    let customerCaliberId = null;
    let caliberName = '';
    let cabysCode = null;
    if (salesText) {
      customerCaliberId = assertUuid(salesText, 'Indique el calibre que se entrega.');
      const sales = options.customerCalibers?.get(customerCaliberId.toLowerCase());
      if (!sales) httpError('El calibre que se entrega no está en la ficha de este cliente.', 400);
      caliberName = sales.name;
      cabysCode = sales.cabys_code || null;
    } else if (caliberText) {
      caliberId = assertUuid(caliberText, 'Indique el calibre que se entrega.');
      caliberName = caliberNames.get(caliberId.toLowerCase());
      if (!caliberName) httpError('El calibre que se entrega no pertenece a esta organización.', 400);
    } else {
      httpError('Indique el calibre que se entrega.', 400);
    }
    if (!filled.length && !hasPicks) {
      if (progress) return;
      httpError(`Agregue la fruta de ${caliberName}.`, 400);
    }
    const seen = new Set();
    const readTakes = (takesList) => (Array.isArray(takesList) ? takesList : [])
      .filter((take) => String(take?.lotId ?? take?.lot_id ?? '').trim())
      .map((take) => {
        const lotId = assertUuid(take?.lotId ?? take?.lot_id, 'Seleccione el lote.');
        const sourceCaliberId = assertUuid(take?.caliberId ?? take?.caliber_id, 'Seleccione el calibre del inventario.');
        const key = sourceKey(lotId, sourceCaliberId);
        if (seen.has(key)) httpError('Un calibre del mismo lote solo puede ir una vez en la misma salida.', 400);
        seen.add(key);
        const source = byKey.get(key);
        if (!source) httpError('Esa fruta ya no está disponible para alistar.', 400);
        const book = cents(take?.bookKg ?? take?.book_kg);
        const available = cents(source.available_kg) || 0;
        if (book == null || book <= 0) httpError('Indique los kilos a alistar.', 400);
        const already = usedBook.get(key) || 0;
        if (already + book > available) {
          httpError(`De ${source.caliber_name} en ${source.lot_number} solo hay ${fromCents(Math.max(available - already, 0))} kg disponibles.`, 400);
        }
        usedBook.set(key, already + book);
        return {
          lotId,
          caliberId: sourceCaliberId,
          associateId: source.associate_id,
          lotNumber: source.lot_number,
          associateName: source.associate_name,
          caliberName: source.caliber_name,
          boxCount: 0,
          gross: 0,
          tare: 0,
          waste: 0,
          net: book,
          book,
          shrink: 0,
          countShrink: 0,
        };
      });
    let group = [];
    if (hasPicks) {
      const seenCalibers = new Set();
      pickBodies.forEach((pick) => {
        const sourceText = String(pick?.caliberId ?? pick?.caliber_id ?? '').trim();
        if (sourceText) {
          const sourceCaliberId = assertUuid(sourceText, 'Seleccione el calibre del inventario.');
          if (seenCalibers.has(sourceCaliberId)) httpError('Ese calibre del inventario ya está en esta salida.', 400);
          seenCalibers.add(sourceCaliberId);
          const sourceName = caliberNames.get(sourceCaliberId.toLowerCase());
          if (!sourceName) httpError('El calibre del inventario no pertenece a esta organización.', 400);
          const declaredShort = pick?.short === true;
          const foundText = String(pick?.foundKg ?? pick?.found_kg ?? '').trim();
          const pickText = String(pick?.pickKg ?? pick?.pick_kg ?? '').trim();
          if (declaredShort && !foundText) {
            httpError(`Indique los kilos que hay de ${sourceName}. Puede ser cero.`, 400);
          }
          const lots = lotsForCaliber(sources, sourceCaliberId, usedBook);
          const available = lots.reduce((sum, lot) => sum + lot.available, 0);
          let short = 0;
          let ceiling = available;
          if (declaredShort) {
            const found = cents(foundText);
            if (found == null || found < 0) httpError(`Los kilos que hay de ${sourceName} no son válidos.`, 400);
            if (found > available) {
              httpError(`De ${sourceName} hay ${fromCents(available)} kg. No puede indicar más de lo registrado.`, 400);
            }
            short = available - found;
            ceiling = found;
          }
          if (!pickText && short === 0) {
            if (progress) return;
            httpError(`Indique cuántos kilos de ${sourceName} se alistan.`, 400);
          }
          const picked = pickText ? cents(pickText) : 0;
          if (pickText && (picked == null || picked < 0)) httpError(`Los kilos a alistar de ${sourceName} no son válidos.`, 400);
          if ((picked || 0) > ceiling) {
            if (declaredShort) {
              httpError(`De ${sourceName} hay ${fromCents(ceiling)} kg en cámara. Puede alistar esa cantidad o menos. Los ${fromCents(short)} kg que faltan quedan como merma.`, 400);
            }
            httpError(`De ${sourceName} solo hay ${fromCents(available)} kg disponibles.`, 400);
          }
          if ((picked || 0) === 0 && short === 0) return;
          if (available <= 0) httpError(`Ya no hay ${sourceName} disponible para alistar.`, 400);
          const allocated = allocateFifoParts(lots, picked || 0, short);
          if (allocated.pickLeft > 0 || allocated.shortLeft > 0) {
            httpError(`De ${sourceName} solo hay ${fromCents(available)} kg disponibles.`, 400);
          }
          allocated.lines.forEach((line) => {
            const key = sourceKey(line.lotId, line.caliberId);
            usedBook.set(key, (usedBook.get(key) || 0) + line.book);
          });
          group.push(...allocated.lines);
          return;
        }
        const pickText = String(pick?.pickKg ?? pick?.pick_kg ?? '').trim();
        const lines = readTakes(pick?.takes);
        if (!lines.length && !pickText) return;
        if (!lines.length) {
          if (progress) return;
          httpError('Agregue los lotes del calibre.', 400);
        }
        const pickBook = lines.reduce((sum, line) => sum + line.book, 0);
        if (!progress) {
          const sourceIds = new Set(lines.map((line) => line.caliberId));
          if (sourceIds.size !== 1) httpError('Cada calibre del inventario se alista en su propio bloque.', 400);
          const pickTarget = cents(pickText);
          const sourceName = lines[0].caliberName;
          if (pickTarget == null || pickTarget <= 0) httpError(`Indique cuántos kilos de ${sourceName} se alistan.`, 400);
          if (pickBook !== pickTarget) {
            httpError(`La suma de los lotes de ${sourceName} es ${fromCents(pickBook)} kg y debe ser ${fromCents(pickTarget)} kg.`, 400);
          }
        }
        group.push(...lines);
      });
    } else {
      group = readTakes(filled);
    }
    if (!group.length) {
      if (progress) return;
      httpError(`Agregue la fruta de ${caliberName}.`, 400);
    }
    const orderedNet = readOrderedNet(salida, caliberName, !progress);
    const weighed = readPack(salida, options.shrinkPerBoxCents || 0);
    const book = group.reduce((sum, line) => sum + line.book, 0);
    const countShrink = group.reduce((sum, line) => sum + (line.countShrink || 0), 0);
    const pickBook = book - countShrink;
    if (weighed.state === 'light') httpError(`El peso de ${caliberName} no cubre el peso de las cajas.`, 400);
    if (weighed.state === 'invalid') httpError(`Indique las cajas y el peso bruto de ${caliberName}.`, 400);
    if (weighed.state !== 'ready') {
      if (progress) {
        packs.push({
          caliberId,
          customerCaliberId,
          caliberName,
          cabysCode,
          boxCount: 0,
          gross: 0,
          tare: 0,
          customerShrink: 0,
          net: pickBook,
          book,
          shrink: countShrink,
          orderedNet,
          lines: group.map((line) => ({
            ...line,
            shrink: line.countShrink || 0,
            net: line.book - (line.countShrink || 0),
          })),
        });
        return;
      }
      httpError(`Indique las cajas y el peso bruto de ${caliberName}.`, 400);
    }
    if (!progress && pickBook <= 0) {
      httpError(`Indique cuántos kilos de ${caliberName} se alistan. La merma por menos existencia no sustituye la fruta que sale.`, 400);
    }
    const { boxCount, gross, tare, customerShrink, fruit, net } = weighed;
    if (!progress && pickBook !== fruit) {
      const gap = fruit - pickBook;
      const sense = gap > 0 ? `Faltan ${fromCents(gap)} kg.` : `Sobran ${fromCents(-gap)} kg.`;
      httpError(`Los calibres de ${caliberName} suman ${fromCents(pickBook)} kg y la salida entrega ${fromCents(fruit)} kg: el bruto menos el peso de las cajas. ${sense}`, 400);
    }
    const shrink = book - fruit;
    const lines = applyCountAndScale(group, pickBook - fruit);
    const lightLine = lines.find((line) => (line.book - (line.countShrink || 0)) > 0 && line.net <= 0);
    if (lightLine && !progress) {
      httpError(`La merma de ${caliberName} es mayor que los kilos apartados de ${lightLine.lotNumber}. Revise el peso bruto o los kilos a alistar.`, 400);
    }
    if (lightLine) {
      packs.push({
        caliberId,
        customerCaliberId,
        caliberName,
        cabysCode,
        boxCount: 0,
        gross: 0,
        tare: 0,
        customerShrink: 0,
        net: Math.max(pickBook, 0),
        book: Math.max(book, pickBook),
        shrink: Math.max(book - pickBook, 0),
        orderedNet,
        lines: group.map((line) => ({
          ...line,
          shrink: line.countShrink || 0,
          net: line.book - (line.countShrink || 0),
        })),
      });
      return;
    }
    packs.push({
      caliberId,
      customerCaliberId,
      caliberName,
      cabysCode,
      boxCount,
      gross,
      tare,
      customerShrink,
      net,
      book,
      shrink,
      orderedNet,
      lines,
    });
  });
  if (!progress && packs.length === 0) httpError('Agregue al menos una salida.', 400);
  packs.forEach((pack, index) => {
    pack.sortOrder = index;
  });
  return { packs, loose: [] };
}

function readPurchaseOrder(body) {
  const rawDate = String(body?.purchaseOrderOn ?? body?.purchase_order_on ?? '').trim();
  const rawNumber = String(body?.purchaseOrderNumber ?? body?.purchase_order_number ?? '').trim();
  if (rawDate && !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    httpError('La fecha de la orden de compra no es válida.', 400);
  }
  if (rawDate) {
    const [year, month, day] = rawDate.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
      httpError('La fecha de la orden de compra no es válida.', 400);
    }
  }
  if (rawNumber.length > 40) {
    httpError('El consecutivo de la orden de compra admite hasta 40 caracteres.', 400);
  }
  return {
    orderOn: rawDate || null,
    orderNumber: rawNumber || null,
  };
}

function customerBoxNet(row) {
  const raw = row?.box_net_kg;
  if (raw == null || String(raw).trim() === '') return null;
  const amount = cents(raw);
  if (amount !== 1000 && amount !== 1500) {
    httpError('Los kilos por caja solo pueden ser 10 o 15.', 400);
  }
  return fromCents(amount);
}

function customerBoxShrink(row) {
  const raw = row?.box_shrink_kg;
  if (raw == null || String(raw).trim() === '') return null;
  const amount = cents(raw);
  if (amount == null || amount < 0) httpError('La merma por caja del cliente no es válida.', 400);
  return fromCents(amount);
}

function readPickShrink() {
  return '0.00';
}

async function readCustomer(db, clientId, customerId) {
  const row = await db.query(
    `SELECT id, name, box_net_kg::text AS box_net_kg, box_shrink_kg::text AS box_shrink_kg,
            requires_electronic_invoice
     FROM customers
     WHERE id = $1 AND client_id = $2 AND is_active = true`,
    [customerId, clientId]
  );
  if (!row.rows[0]) httpError('Seleccione un cliente activo.', 400);
  return {
    ...row.rows[0],
    box_net_kg: customerBoxNet(row.rows[0]),
    box_shrink_kg: customerBoxShrink(row.rows[0]),
  };
}

function mapPack(row) {
  return {
    id: row.id,
    caliber_id: row.caliber_id,
    customer_caliber_id: row.customer_caliber_id,
    caliber_name: row.caliber_name,
    cabys_code: row.cabys_code || '',
    box_count: Number(row.box_count),
    gross_kg: row.gross_kg,
    tare_kg: row.tare_kg,
    customer_shrink_kg: row.customer_shrink_kg,
    net_kg: row.net_kg,
    book_kg: row.book_kg,
    shrink_kg: row.shrink_kg,
    ordered_net_kg: row.ordered_net_kg,
  };
}

function mapLine(row) {
  return {
    id: row.id,
    pack_id: row.pack_id,
    lot_id: row.lot_id,
    associate_id: row.associate_id,
    caliber_id: row.caliber_id,
    lot_number: row.lot_number,
    associate_name: row.associate_name,
    caliber_name: row.caliber_name,
    box_count: Number(row.box_count),
    gross_kg: row.gross_kg,
    tare_kg: row.tare_kg,
    waste_kg: row.waste_kg,
    net_kg: row.net_kg,
    book_kg: row.book_kg,
    shrink_kg: row.shrink_kg,
    count_shrink_kg: row.count_shrink_kg,
  };
}

function buildLabels(header, lines) {
  const groups = new Map();
  lines.forEach((line) => {
    if (!groups.has(line.associate_id)) {
      groups.set(line.associate_id, {
        associate_id: line.associate_id,
        associate_name: line.associate_name,
        boxes: 0,
        net: 0,
        lines: [],
      });
    }
    const group = groups.get(line.associate_id);
    group.boxes += line.box_count;
    group.net += cents(line.net_kg) || 0;
    group.lines.push(line);
  });
  const labels = [];
  groups.forEach((group) => {
    let number = 1;
    group.lines.forEach((line) => {
      for (let box = 1; box <= line.box_count; box += 1) {
        labels.push({
          pick_number: header.pick_number,
          customer_name: header.customer_name,
          associate_name: group.associate_name,
          lot_number: line.lot_number,
          caliber_name: line.caliber_name,
          box_number: number,
          box_total: group.boxes,
          associate_boxes: group.boxes,
          associate_net_kg: fromCents(group.net),
        });
        number += 1;
      }
    });
  });
  return labels;
}

async function loadPick(db, clientId, pickId) {
  const header = await db.query(
    `SELECT p.id,
            p.pick_number,
            p.customer_id,
            p.customer_name,
            p.status,
            (p.invoiced_at IS NOT NULL) AS invoiced,
            to_char(p.created_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD') AS prepared_on,
            to_char(p.created_at AT TIME ZONE 'America/Costa_Rica', 'HH24:MI') AS prepared_time,
            p.purchase_order_on::text AS purchase_order_on,
            p.purchase_order_number,
            p.responsible_worker_id,
            concat_ws(' ', w.first_name, w.last_name_1, w.last_name_2) AS responsible_name,
            p.box_net_kg::text AS box_net_kg,
            p.box_shrink_kg::text AS box_shrink_kg,
            cu.requires_electronic_invoice
     FROM fruit_pick_lists p
     JOIN customers cu ON cu.id = p.customer_id AND cu.client_id = p.client_id
     LEFT JOIN workers w ON w.id = p.responsible_worker_id AND w.client_id = p.client_id
     WHERE p.id = $1 AND p.client_id = $2`,
    [pickId, clientId]
  );
  if (!header.rows[0]) return null;
  const lines = await db.query(
    `SELECT id, pack_id, lot_id, associate_id, caliber_id, lot_number, associate_name, caliber_name,
            box_count,
            gross_kg::text AS gross_kg,
            tare_kg::text AS tare_kg,
            waste_kg::text AS waste_kg,
            net_kg::text AS net_kg,
            book_kg::text AS book_kg,
            shrink_kg::text AS shrink_kg,
            count_shrink_kg::text AS count_shrink_kg
     FROM fruit_pick_list_lines
     WHERE pick_list_id = $1 AND client_id = $2
     ORDER BY sort_order, lot_number, caliber_name`,
    [pickId, clientId]
  );
  const mapped = lines.rows.map(mapLine);
  const packs = await db.query(
    `SELECT id, caliber_id, customer_caliber_id, caliber_name, cabys_code, box_count,
            gross_kg::text AS gross_kg,
            tare_kg::text AS tare_kg,
            customer_shrink_kg::text AS customer_shrink_kg,
            net_kg::text AS net_kg,
            book_kg::text AS book_kg,
            shrink_kg::text AS shrink_kg,
            ordered_net_kg::text AS ordered_net_kg
     FROM fruit_pick_list_packs
     WHERE pick_list_id = $1 AND client_id = $2
     ORDER BY sort_order, caliber_name`,
    [pickId, clientId]
  );
  const mappedPacks = packs.rows.map(mapPack);
  const packed = mappedPacks.length > 0;
  return {
    ...header.rows[0],
    lines: mapped,
    packs: mappedPacks,
    needs_approval: packed
      ? mappedPacks.some((pack) => signedCents(pack.shrink_kg) > 0)
      : mapped.some((line) => signedCents(line.shrink_kg) > 0),
    labels: header.rows[0].status === 'ready' && !packed ? buildLabels(header.rows[0], mapped) : [],
  };
}

async function insertPickLine(db, clientId, pickId, packId, line, sortOrder) {
  await db.query(
    `INSERT INTO fruit_pick_list_lines (
       client_id, pick_list_id, pack_id, lot_id, associate_id, caliber_id,
       lot_number, associate_name, caliber_name,
       box_count, gross_kg, tare_kg, waste_kg, net_kg, book_kg, shrink_kg, count_shrink_kg, sort_order
     )
     VALUES (
       $1, $2, $3, $4, $5, $6,
       $7, $8, $9,
       $10, $11::numeric, $12::numeric, $13::numeric, $14::numeric, $15::numeric, $16::numeric, $17::numeric, $18
     )`,
    [
      clientId,
      pickId,
      packId,
      line.lotId,
      line.associateId,
      line.caliberId,
      line.lotNumber,
      line.associateName,
      line.caliberName,
      line.boxCount,
      fromCents(line.gross),
      fromCents(line.tare),
      fromCents(line.waste),
      fromCents(line.net),
      fromCents(line.book),
      fromCents(line.shrink),
      fromCents(line.countShrink || 0),
      sortOrder,
    ]
  );
}

async function replaceGrouped(db, clientId, pickId, parsed) {
  await db.query(
    `DELETE FROM fruit_pick_list_lines WHERE pick_list_id = $1 AND client_id = $2`,
    [pickId, clientId]
  );
  await db.query(
    `DELETE FROM fruit_pick_list_packs WHERE pick_list_id = $1 AND client_id = $2`,
    [pickId, clientId]
  );
  let sortOrder = 0;
  for (const pack of parsed.packs || []) {
    const inserted = await db.query(
      `INSERT INTO fruit_pick_list_packs (
         client_id, pick_list_id, caliber_id, customer_caliber_id, caliber_name, cabys_code,
         box_count, gross_kg, tare_kg, customer_shrink_kg, net_kg, book_kg, shrink_kg, ordered_net_kg, sort_order
       )
       VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8::numeric, $9::numeric, $10::numeric, $11::numeric, $12::numeric, $13::numeric, $14::numeric, $15
       )
       RETURNING id`,
      [
        clientId,
        pickId,
        pack.caliberId || null,
        pack.customerCaliberId || null,
        pack.caliberName,
        pack.cabysCode || null,
        pack.boxCount,
        fromCents(pack.gross),
        fromCents(pack.tare),
        fromCents(pack.customerShrink || 0),
        fromCents(pack.net),
        fromCents(pack.book),
        fromCents(pack.shrink),
        pack.orderedNet == null ? null : fromCents(pack.orderedNet),
        pack.sortOrder,
      ]
    );
    const packId = inserted.rows[0].id;
    for (const line of pack.lines || []) {
      await insertPickLine(db, clientId, pickId, packId, line, sortOrder);
      sortOrder += 1;
    }
  }
  for (const line of parsed.loose || []) {
    await insertPickLine(db, clientId, pickId, null, line, sortOrder);
    sortOrder += 1;
  }
}

async function listPickLists({ clientId, limit, offset, number, from, to, customerId, status, responsible }) {
  const pageSize = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const pageOffset = Math.max(Number(offset) || 0, 0);
  const allowedStatus = new Set(['draft', 'pending_approval', 'ready', 'voided']);
  return withTenantTransaction(clientId, async (db) => {
    const params = [clientId];
    let where = 'WHERE p.client_id = $1';
    const needle = String(number || '').trim().replace(/[\\%_]/g, '\\$&');
    if (needle) {
      params.push(`%${needle}%`);
      where += ` AND p.pick_number ILIKE $${params.length} ESCAPE '\\'`;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(from || ''))) {
      params.push(String(from));
      where += ` AND (p.created_at AT TIME ZONE 'America/Costa_Rica')::date >= $${params.length}::date`;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(to || ''))) {
      params.push(String(to));
      where += ` AND (p.created_at AT TIME ZONE 'America/Costa_Rica')::date <= $${params.length}::date`;
    }
    if (UUID_RE.test(String(customerId || ''))) {
      params.push(String(customerId));
      where += ` AND p.customer_id = $${params.length}::uuid`;
    }
    if (allowedStatus.has(String(status || ''))) {
      params.push(String(status));
      where += ` AND p.status = $${params.length}`;
    }
    const responsibleTerm = String(responsible || '').trim().replace(/[\\%_]/g, '\\$&');
    if (responsibleTerm) {
      params.push(`%${responsibleTerm}%`);
      where += ` AND concat_ws(' ', w.first_name, w.last_name_1, w.last_name_2) ILIKE $${params.length} ESCAPE '\\'`;
    }
    const fromSql = `FROM fruit_pick_lists p
       LEFT JOIN workers w ON w.id = p.responsible_worker_id AND w.client_id = p.client_id`;
    const totalRes = await db.query(
      `SELECT COUNT(*)::int AS total ${fromSql} ${where}`,
      params
    );
    const limPos = params.length + 1;
    const offPos = params.length + 2;
    const rows = await db.query(
      `SELECT p.id,
              p.pick_number,
              p.customer_id,
              p.customer_name,
              p.status,
              (p.invoiced_at IS NOT NULL) AS invoiced,
              to_char(p.created_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD') AS prepared_on,
              p.purchase_order_on::text AS purchase_order_on,
              p.purchase_order_number,
              p.responsible_worker_id,
              concat_ws(' ', w.first_name, w.last_name_1, w.last_name_2) AS responsible_name
       ${fromSql}
       ${where}
       ORDER BY p.created_at DESC, p.pick_number DESC
       LIMIT $${limPos} OFFSET $${offPos}`,
      [...params, pageSize, pageOffset]
    );
    const sources = await loadSources(db, clientId, null);
    return {
      rows: rows.rows,
      sources,
      total: totalRes.rows[0]?.total ?? 0,
      limit: pageSize,
      offset: pageOffset,
    };
  });
}

async function getPickList({ clientId, pickId }) {
  const id = assertUuid(pickId, 'El alistado no es válido.');
  return withTenantTransaction(clientId, async (db) => {
    const pick = await loadPick(db, clientId, id);
    if (!pick) return null;
    const sources = pick.status === 'draft' || pick.status === 'pending_approval'
      ? await loadSources(db, clientId, id)
      : [];
    return { ...pick, sources };
  });
}

async function savePickList({ clientId, userId, pickId, body }) {
  const customerId = assertUuid(body?.customerId ?? body?.customer_id, 'Seleccione el cliente.');
  return withTenantTransaction(clientId, async (db) => {
    const responsible = await requirePickResponsible(
      db,
      clientId,
      body?.responsibleWorkerId ?? body?.responsible_worker_id
    );
    const customer = await readCustomer(db, clientId, customerId);
    const order = readPurchaseOrder(body);
    const boxShrink = readPickShrink(body, customer);
    let id = pickId ? assertUuid(pickId, 'El alistado no es válido.') : null;
    if (id) {
      const current = await db.query(
        `SELECT id, status, invoiced_at FROM fruit_pick_lists WHERE id = $1 AND client_id = $2 FOR UPDATE`,
        [id, clientId]
      );
      if (!current.rows[0]) httpError('El alistado no existe.', 404);
      if (current.rows[0].invoiced_at) httpError('Este alistado ya está facturado.', 409);
      if (current.rows[0].status === 'ready') httpError('Este alistado ya está listo.', 409);
      if (current.rows[0].status === 'voided') httpError('Este alistado está anulado.', 409);
    }
    const sources = await loadSources(db, clientId, id);
    const shrinkPerBoxCents = cents(boxShrink) || 0;
    const parsed = Array.isArray(body?.salidas)
      ? parseSalidas(body, sources, await loadCaliberNames(db, clientId), {
        progress: body?.progress === true,
        shrinkPerBoxCents,
        customerCalibers: await loadCustomerCalibers(db, clientId, customer.id),
      })
      : parsePick(body, sources, { progress: body?.progress === true, shrinkPerBoxCents });
    if (!id) {
      const number = await nextPickNumber(db, clientId);
      const inserted = await db.query(
        `INSERT INTO fruit_pick_lists (
           client_id, pick_number, customer_id, customer_name, box_net_kg, box_shrink_kg,
           purchase_order_on, purchase_order_number, responsible_worker_id,
           status, created_by_user_id, updated_by_user_id
         )
         VALUES ($1, $2, $3, $4, $5::numeric, $6::numeric, $7::date, $8, $9, 'draft', $10, $10)
         RETURNING id`,
        [
          clientId,
          number,
          customer.id,
          customer.name,
          customer.box_net_kg,
          boxShrink,
          order.orderOn,
          order.orderNumber,
          responsible.id,
          userId || null,
        ]
      );
      id = inserted.rows[0].id;
    } else {
      await db.query(
        `UPDATE fruit_pick_lists
         SET customer_id = $3,
             customer_name = $4,
             box_net_kg = $5::numeric,
             box_shrink_kg = $6::numeric,
             purchase_order_on = $7::date,
             purchase_order_number = $8,
             responsible_worker_id = $9,
             status = 'draft',
             updated_by_user_id = $10,
             updated_at = now()
         WHERE id = $1 AND client_id = $2`,
        [id, clientId, customer.id, customer.name, customer.box_net_kg, boxShrink, order.orderOn, order.orderNumber, responsible.id, userId || null]
      );
    }
    await replaceGrouped(db, clientId, id, parsed);
    const saved = await loadPick(db, clientId, id);
    const nextSources = await loadSources(db, clientId, id);
    return { ...saved, sources: nextSources };
  });
}

async function takeAvailable(db, { clientId, lotId, caliberId, bookCents, userId }) {
  const rows = await db.query(
    `SELECT id, kilos::text AS kilos
     FROM fruit_stock_lines
     WHERE lot_id = $1
       AND client_id = $2
       AND caliber_id = $3
       AND location_kind IN ('boxes', 'chamber')
       AND ${excludeDiscardStock('fruit_stock_lines')}
     ORDER BY kilos DESC, id
     FOR UPDATE`,
    [lotId, clientId, caliberId]
  );
  let left = bookCents;
  for (const row of rows.rows) {
    if (left <= 0) break;
    const have = cents(row.kilos) || 0;
    const take = Math.min(have, left);
    const remain = have - take;
    if (remain === 0) {
      await db.query(
        `DELETE FROM fruit_stock_lines WHERE id = $1 AND client_id = $2`,
        [row.id, clientId]
      );
    } else {
      await db.query(
        `UPDATE fruit_stock_lines
         SET kilos = $3::numeric, updated_by_user_id = $4, updated_at = now()
         WHERE id = $1 AND client_id = $2`,
        [row.id, clientId, fromCents(remain), userId || null]
      );
    }
    left -= take;
  }
  if (left > 0) httpError('Ya no hay kilos suficientes en el inventario.', 409);
}

async function addHeld(db, { clientId, lotId, caliberId, kind, amountCents, userId }) {
  if (amountCents <= 0) return;
  const existing = await db.query(
    `SELECT id, kilos::text AS kilos
     FROM fruit_stock_lines
     WHERE lot_id = $1 AND client_id = $2 AND caliber_id = $3 AND location_kind = $4
     FOR UPDATE`,
    [lotId, clientId, caliberId, kind]
  );
  if (existing.rows[0]) {
    const next = (cents(existing.rows[0].kilos) || 0) + amountCents;
    await db.query(
      `UPDATE fruit_stock_lines
       SET kilos = $3::numeric, updated_by_user_id = $4, updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [existing.rows[0].id, clientId, fromCents(next), userId || null]
    );
    return;
  }
  await db.query(
    `INSERT INTO fruit_stock_lines (
       client_id, lot_id, location_kind, cold_room_id, caliber_id, kilos,
       created_by_user_id, updated_by_user_id
     )
     VALUES ($1, $2, $3, NULL, $4, $5::numeric, $6, $6)`,
    [clientId, lotId, kind, caliberId, fromCents(amountCents), userId || null]
  );
}

async function closePickList({ clientId, userId, pickId, body, plantHold = false }) {
  const id = assertUuid(pickId, 'El alistado no es válido.');
  const approve = body?.approve === true;
  return withTenantTransaction(clientId, async (db) => {
    const current = await db.query(
      `SELECT id, status, invoiced_at FROM fruit_pick_lists WHERE id = $1 AND client_id = $2 FOR UPDATE`,
      [id, clientId]
    );
    if (!current.rows[0]) httpError('El alistado no existe.', 404);
    if (current.rows[0].invoiced_at) httpError('Este alistado ya está facturado.', 409);
    if (current.rows[0].status === 'voided') httpError('Este alistado está anulado.', 409);
    if (current.rows[0].status === 'ready') httpError('Este alistado ya está listo.', 409);
    const pick = await loadPick(db, clientId, id);
    if (!pick.lines.length) httpError('Agregue al menos una línea de alistado.', 400);
    const sources = await loadSources(db, clientId, id);
    if (pick.packs.length) {
      const pending = pick.packs.find((pack) => Number(pack.box_count) < 1);
      if (pending) httpError(`Indique las cajas y el peso bruto de ${pending.caliber_name}.`, 400);
      const used = new Map();
      pick.lines.forEach((line) => {
        const key = sourceKey(line.lot_id, line.caliber_id);
        used.set(key, (used.get(key) || 0) + (cents(line.book_kg) || 0));
      });
      used.forEach((book, key) => {
        const source = sources.find((row) => sourceKey(row.lot_id, row.caliber_id) === key);
        const available = source ? cents(source.available_kg) || 0 : 0;
        const line = pick.lines.find((row) => sourceKey(row.lot_id, row.caliber_id) === key);
        if (!source || book > available) {
          httpError(`De ${line ? line.caliber_name : 'ese calibre'} en ${line ? line.lot_number : 'el lote'} solo hay ${source ? source.available_kg : '0.00'} kg disponibles.`, 409);
        }
      });
    } else {
      parseLines(pick.lines.map((line) => ({
        lotId: line.lot_id,
        caliberId: line.caliber_id,
        boxCount: line.box_count,
        bookKg: line.book_kg,
        grossKg: line.gross_kg,
      })), sources);
    }
    if ((pick.needs_approval && !approve) || plantHold) {
      await db.query(
        `UPDATE fruit_pick_lists
         SET status = 'pending_approval', updated_by_user_id = $3, updated_at = now()
         WHERE id = $1 AND client_id = $2`,
        [id, clientId, userId || null]
      );
      const pending = await loadPick(db, clientId, id);
      return { ...pending, sources: await loadSources(db, clientId, id) };
    }
    const lotIds = [...new Set(pick.lines.map((line) => line.lot_id))].sort();
    const fruits = await db.query(
      `SELECT DISTINCT fruit_type_id
       FROM fruit_lots
       WHERE client_id = $1 AND id = ANY($2::uuid[])`,
      [clientId, lotIds]
    );
    for (const fruit of fruits.rows) {
      await assertNoOpenInventoryCount(db, clientId, fruit.fruit_type_id);
    }
    for (const lotId of lotIds) {
      await db.query(
        `SELECT id FROM fruit_lots WHERE id = $1 AND client_id = $2 FOR UPDATE`,
        [lotId, clientId]
      );
    }
    for (const line of pick.lines) {
      const book = cents(line.book_kg) || 0;
      const net = cents(line.net_kg) || 0;
      const shrink = signedCents(line.shrink_kg) || 0;
      const partial = shrink === 0 && book !== net;
      await takeAvailable(db, {
        clientId,
        lotId: line.lot_id,
        caliberId: line.caliber_id,
        bookCents: partial ? net : book,
        userId,
      });
      await addHeld(db, {
        clientId,
        lotId: line.lot_id,
        caliberId: line.caliber_id,
        kind: 'delivered',
        amountCents: net,
        userId,
      });
      await addHeld(db, {
        clientId,
        lotId: line.lot_id,
        caliberId: line.caliber_id,
        kind: 'shrink',
        amountCents: shrink,
        userId,
      });
      if (shrink < 0) await adjustReceived(db, clientId, line.lot_id, -shrink, userId);
    }
    await db.query(
      `UPDATE fruit_pick_lists
       SET status = 'ready',
           approved_by_user_id = CASE WHEN $4::boolean THEN $3 ELSE approved_by_user_id END,
           approved_at = CASE WHEN $4::boolean THEN now() ELSE approved_at END,
           updated_by_user_id = $3,
           updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [id, clientId, userId || null, pick.needs_approval]
    );
    return loadPick(db, clientId, id);
  });
}

async function subtractHeld(db, { clientId, lotId, caliberId, kind, amountCents, userId }) {
  if (amountCents <= 0) return;
  const existing = await db.query(
    `SELECT id, kilos::text AS kilos
     FROM fruit_stock_lines
     WHERE lot_id = $1 AND client_id = $2 AND caliber_id = $3 AND location_kind = $4
     FOR UPDATE`,
    [lotId, clientId, caliberId, kind]
  );
  const have = cents(existing.rows[0]?.kilos) || 0;
  if (!existing.rows[0] || have < amountCents) {
    httpError('No se puede devolver la fruta porque los kilos del alistado ya no están registrados.', 409);
  }
  const remain = have - amountCents;
  if (remain === 0) {
    await db.query(
      `DELETE FROM fruit_stock_lines WHERE id = $1 AND client_id = $2`,
      [existing.rows[0].id, clientId]
    );
    return;
  }
  await db.query(
    `UPDATE fruit_stock_lines
     SET kilos = $3::numeric, updated_by_user_id = $4, updated_at = now()
     WHERE id = $1 AND client_id = $2`,
    [existing.rows[0].id, clientId, fromCents(remain), userId || null]
  );
}

async function restorePickStock(db, clientId, pickId, userId) {
  const pick = await loadPick(db, clientId, pickId);
  const lotIds = [...new Set(pick.lines.map((line) => line.lot_id))].sort();
  for (const lotId of lotIds) {
    await db.query(
      `SELECT id FROM fruit_lots WHERE id = $1 AND client_id = $2 FOR UPDATE`,
      [lotId, clientId]
    );
  }
  for (const line of pick.lines) {
    const book = cents(line.book_kg) || 0;
    const net = cents(line.net_kg) || 0;
    const shrink = signedCents(line.shrink_kg) || 0;
    const partial = shrink === 0 && book !== net;
    await subtractHeld(db, {
      clientId,
      lotId: line.lot_id,
      caliberId: line.caliber_id,
      kind: 'delivered',
      amountCents: net,
      userId,
    });
    await subtractHeld(db, {
      clientId,
      lotId: line.lot_id,
      caliberId: line.caliber_id,
      kind: 'shrink',
      amountCents: shrink,
      userId,
    });
    await addHeld(db, {
      clientId,
      lotId: line.lot_id,
      caliberId: line.caliber_id,
      kind: 'boxes',
      amountCents: partial ? net : book,
      userId,
    });
    if (shrink < 0) await adjustReceived(db, clientId, line.lot_id, shrink, userId);
  }
}

async function adjustReceived(db, clientId, lotId, deltaCents, userId) {
  if (!deltaCents) return;
  const updated = await db.query(
    `UPDATE fruit_lots
     SET received_kg = received_kg + $3::numeric,
         updated_by_user_id = $4,
         updated_at = now()
     WHERE id = $1 AND client_id = $2
     RETURNING received_kg::text AS received_kg`,
    [lotId, clientId, fromCents(deltaCents), userId || null]
  );
  if (!updated.rows[0]) httpError('El lote no existe.', 404);
  if ((cents(updated.rows[0].received_kg) || 0) <= 0) {
    httpError('La ganancia del alistado no se puede reversar.', 409);
  }
}

async function reopenPickList({ clientId, userId, pickId }) {
  const id = assertUuid(pickId, 'El alistado no es válido.');
  return withTenantTransaction(clientId, async (db) => {
    const current = await db.query(
      `SELECT id, status, invoiced_at
       FROM fruit_pick_lists
       WHERE id = $1 AND client_id = $2
       FOR UPDATE`,
      [id, clientId]
    );
    if (!current.rows[0]) httpError('El alistado no existe.', 404);
    if (current.rows[0].invoiced_at) httpError('Este alistado ya está facturado.', 409);
    if (current.rows[0].status !== 'ready') httpError('Solo se puede corregir un alistado listo.', 409);
    await transportGuides.assertPickNotOnGuide(db, clientId, id);
    await restorePickStock(db, clientId, id, userId);
    await db.query(
      `UPDATE fruit_pick_lists
       SET status = 'draft',
           approved_by_user_id = NULL,
           approved_at = NULL,
           updated_by_user_id = $3,
           updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [id, clientId, userId || null]
    );
    const pick = await loadPick(db, clientId, id);
    return { ...pick, sources: await loadSources(db, clientId, id) };
  });
}

async function voidPickList({ clientId, userId, pickId }) {
  const id = assertUuid(pickId, 'El alistado no es válido.');
  return withTenantTransaction(clientId, async (db) => {
    const current = await db.query(
      `SELECT id, status, invoiced_at
       FROM fruit_pick_lists
       WHERE id = $1 AND client_id = $2
       FOR UPDATE`,
      [id, clientId]
    );
    if (!current.rows[0]) httpError('El alistado no existe.', 404);
    if (current.rows[0].invoiced_at) httpError('Este alistado ya está facturado.', 409);
    if (current.rows[0].status === 'voided') httpError('Este alistado ya está anulado.', 409);
    if (current.rows[0].status === 'ready') await transportGuides.assertPickNotOnGuide(db, clientId, id);
    if (current.rows[0].status === 'ready') await restorePickStock(db, clientId, id, userId);
    await db.query(
      `UPDATE fruit_pick_lists
       SET status = 'voided', updated_by_user_id = $3, updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [id, clientId, userId || null]
    );
    return loadPick(db, clientId, id);
  });
}

async function deletePickList({ clientId, pickId }) {
  const id = assertUuid(pickId, 'El alistado no es válido.');
  return withTenantTransaction(clientId, async (db) => {
    const current = await db.query(
      `SELECT status, invoiced_at FROM fruit_pick_lists WHERE id = $1 AND client_id = $2 FOR UPDATE`,
      [id, clientId]
    );
    if (!current.rows[0]) httpError('El alistado no existe.', 404);
    if (current.rows[0].invoiced_at || current.rows[0].status === 'ready' || current.rows[0].status === 'voided') {
      httpError('Este alistado no se elimina. Puede anularlo si todavía no está facturado.', 409);
    }
    await db.query(`DELETE FROM fruit_pick_lists WHERE id = $1 AND client_id = $2`, [id, clientId]);
    return { id };
  });
}

module.exports = {
  listPickLists,
  getPickList,
  savePickList,
  closePickList,
  reopenPickList,
  voidPickList,
  deletePickList,
  allocateFifoParts,
  parseSalidas,
};
