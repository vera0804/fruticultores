'use strict';

const { withTenantTransaction } = require('../db/tenantTxn');
const { excludeDiscardStock } = require('./fruit-discard');

const OPEN_COUNT_MESSAGE = 'Hay un inventario abierto de esta fruta. Ciérrelo antes de mover, recalificar, clasificar o cerrar un alistado.';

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

function assertAdmin(role) {
  const name = String(role || '').trim().toLowerCase();
  if (name !== 'admin' && name !== 'administrador' && name !== 'superadmin') {
    httpError('Solo un administrador puede hacer el inventario.', 403);
  }
}

function assertUuid(value, message) {
  const id = String(value || '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    httpError(message, 400);
  }
  return id;
}

function allocateByWeight(parts, amount) {
  const total = parts.reduce((sum, part) => sum + part.weight, 0);
  if (amount <= 0 || total <= 0) return parts.map(() => 0);
  const base = parts.map((part) => {
    const exact = (amount * part.weight) / total;
    const floor = Math.floor(exact);
    return { floor, rest: exact - floor, weight: part.weight };
  });
  let given = base.reduce((sum, part) => sum + part.floor, 0);
  const order = base
    .map((part, index) => ({ index, rest: part.rest, weight: part.weight }))
    .sort((a, b) => b.rest - a.rest || b.weight - a.weight || a.index - b.index);
  for (let i = 0; given < amount && i < order.length; i += 1) {
    base[order[i].index].floor += 1;
    given += 1;
  }
  return base.map((part) => part.floor);
}

function takeFromPiles(piles, amount) {
  let left = amount;
  const takes = [];
  for (const pile of piles) {
    if (left <= 0) break;
    const free = pile.kilos - pile.reserved;
    if (free <= 0) continue;
    const take = Math.min(free, left);
    pile.kilos -= take;
    takes.push({ lotId: pile.lotId, caliberId: pile.caliberId, kilos: take });
    left -= take;
  }
  return { takes, left };
}

function planInventoryCount(lines) {
  const errors = [];
  const prepared = [];
  lines.forEach((line) => {
    if (line.found == null) return;
    if (line.found < line.reserved) {
      errors.push(`En ${line.label} lo pesado no cubre los kilos apartados en un avance.`);
      return;
    }
    if (line.pending && line.found !== line.book) {
      errors.push(`${line.label} está en selección. El conteo de ese lote espera el recibo.`);
      return;
    }
    prepared.push({
      ...line,
      piles: line.piles.map((pile) => ({ ...pile })),
      short: Math.max(0, line.book - line.found),
      extra: Math.max(0, line.found - line.book),
      movedOut: 0,
      movedIn: 0,
    });
  });
  if (errors.length) return { errors, moves: [], shrinks: [], gains: [] };

  const moves = [];
  const byScope = new Map();
  prepared.forEach((line) => {
    if (line.pending) return;
    if (!byScope.has(line.scope)) byScope.set(line.scope, []);
    byScope.get(line.scope).push(line);
  });

  byScope.forEach((group) => {
    const shorts = group
      .filter((line) => line.short > 0)
      .sort((a, b) => b.short - a.short || a.key.localeCompare(b.key));
    const extras = group
      .filter((line) => line.extra > 0)
      .sort((a, b) => b.extra - a.extra || a.key.localeCompare(b.key));
    let i = 0;
    let j = 0;
    while (i < shorts.length && j < extras.length) {
      const from = shorts[i];
      const to = extras[j];
      const want = Math.min(from.short - from.movedOut, to.extra - to.movedIn);
      if (want <= 0) {
        if (from.short - from.movedOut <= 0) i += 1;
        else j += 1;
        continue;
      }
      const { takes, left } = takeFromPiles(from.piles, want);
      const moved = want - left;
      if (moved > 0) {
        moves.push({
          fromKey: from.key,
          toKey: to.key,
          fromPlace: from.place,
          toPlace: to.place,
          kilos: moved,
          takes,
        });
        from.movedOut += moved;
        to.movedIn += moved;
      }
      if (left > 0 || from.short - from.movedOut <= 0) i += 1;
      if (to.extra - to.movedIn <= 0) j += 1;
    }
  });

  const shrinks = [];
  const gains = [];
  prepared.forEach((line) => {
    if (line.pending) return;
    const shrink = line.short - line.movedOut;
    const gain = line.extra - line.movedIn;
    if (shrink > 0) {
      const cause = line.cause === 'shrink' || line.cause === 'other' ? line.cause : '';
      const detail = String(line.detail || '').trim();
      if (!cause) errors.push(`Indique la causa de la menor cantidad en ${line.label}.`);
      else if (cause === 'other' && detail.length < 3) errors.push(`Detalle la otra causa en ${line.label}.`);
      const weights = line.piles
        .map((pile) => ({ pile, weight: Math.max(0, pile.kilos - pile.reserved) }))
        .filter((item) => item.weight > 0);
      const shares = allocateByWeight(weights, shrink);
      const parts = [];
      weights.forEach((item, index) => {
        if (shares[index] > 0) {
          parts.push({ lotId: item.pile.lotId, caliberId: item.pile.caliberId, kilos: shares[index] });
        }
      });
      const assigned = parts.reduce((sum, part) => sum + part.kilos, 0);
      if (assigned !== shrink) {
        errors.push(`No se puede rebajar ${line.label} porque esos kilos están apartados en un avance.`);
      }
      shrinks.push({
        key: line.key,
        place: line.place,
        kilos: shrink,
        cause: cause || 'shrink',
        detail: cause === 'other' ? detail : '',
        parts,
      });
    }
    if (gain > 0) {
      const oldest = line.piles[0];
      if (!oldest) errors.push(`No hay un lote para sumar los kilos de ${line.label}.`);
      else {
        gains.push({
          key: line.key,
          place: line.place,
          kilos: gain,
          lotId: oldest.lotId,
          caliberId: oldest.caliberId,
        });
      }
    }
  });

  return { errors, moves, shrinks, gains };
}

function lineLabel(itemName, placeName) {
  return `${itemName} · ${placeName}`;
}

function placeKey(kind, roomId) {
  return kind === 'chamber' ? `chamber:${roomId}` : 'boxes';
}

function countLineKey(row) {
  const place = placeKey(row.location_kind, row.cold_room_id);
  if (!row.caliber_id) return `u:${row.lot_id}:${place}`;
  const name = String(row.caliber_name || '').trim().toLocaleLowerCase('es-CR');
  return `c:${name}:${place}`;
}

async function assertNoOpenInventoryCount(db, clientId, fruitTypeId) {
  if (!fruitTypeId) return;
  const open = await db.query(
    `SELECT 1
     FROM fruit_inventory_counts
     WHERE client_id = $1
       AND fruit_type_id = $2
       AND status = 'draft'
     LIMIT 1`,
    [clientId, fruitTypeId]
  );
  if (open.rows[0]) httpError(OPEN_COUNT_MESSAGE, 409);
}

async function loadFruit(db, clientId, fruitTypeId) {
  const fruit = await db.query(
    `SELECT id, name
     FROM fruit_types
     WHERE id = $1 AND client_id = $2`,
    [fruitTypeId, clientId]
  );
  if (!fruit.rows[0]) httpError('La fruta no existe.', 404);
  return fruit.rows[0];
}

async function loadLiveRows(db, clientId, fruitTypeId, lock = false) {
  const reserved = await db.query(
    `SELECT ln.lot_id,
            ln.caliber_id,
            SUM(ln.book_kg)::text AS book_kg
     FROM fruit_pick_list_lines ln
     JOIN fruit_pick_lists p ON p.id = ln.pick_list_id AND p.client_id = ln.client_id
     JOIN fruit_lots l ON l.id = ln.lot_id AND l.client_id = ln.client_id
     WHERE ln.client_id = $1
       AND l.fruit_type_id = $2
       AND p.status IN ('draft', 'pending_approval')
     GROUP BY ln.lot_id, ln.caliber_id`,
    [clientId, fruitTypeId]
  );
  const drafts = await db.query(
    `SELECT DISTINCT d.lot_id
     FROM fruit_selection_draft_lines d
     JOIN fruit_lots l ON l.id = d.lot_id AND l.client_id = d.client_id
     WHERE d.client_id = $1
       AND l.fruit_type_id = $2`,
    [clientId, fruitTypeId]
  );
  const stock = await db.query(
    `SELECT s.lot_id,
            s.caliber_id,
            c.name AS caliber_name,
            s.location_kind,
            s.cold_room_id,
            COALESCE(r.name, 'Cámara') AS room_name,
            s.kilos::text AS kilos,
            l.lot_number,
            to_char(l.received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS received_at
     FROM fruit_stock_lines s
     JOIN fruit_lots l ON l.id = s.lot_id AND l.client_id = s.client_id
     LEFT JOIN calibers c ON c.id = s.caliber_id AND c.client_id = s.client_id
     LEFT JOIN cold_rooms r ON r.id = s.cold_room_id AND r.client_id = s.client_id
     WHERE s.client_id = $1
       AND l.fruit_type_id = $2
       AND l.voided_at IS NULL
       AND s.location_kind IN ('boxes', 'chamber')
       AND ${excludeDiscardStock('s')}
     ORDER BY l.received_at ASC NULLS LAST, l.lot_number ASC, s.location_kind DESC, s.id ASC
     ${lock ? 'FOR UPDATE OF s, l' : ''}`,
    [clientId, fruitTypeId]
  );

  const reservedLeft = new Map();
  reserved.rows.forEach((row) => {
    reservedLeft.set(`${row.lot_id}|${row.caliber_id || ''}`, cents(row.book_kg) || 0);
  });
  const draftLots = new Set(drafts.rows.map((row) => row.lot_id));
  const piles = stock.rows.map((row, order) => {
    const kilos = cents(row.kilos) || 0;
    const key = `${row.lot_id}|${row.caliber_id || ''}`;
    const left = reservedLeft.get(key) || 0;
    const reservedKilos = Math.min(kilos, left);
    reservedLeft.set(key, left - reservedKilos);
    return {
      lotId: row.lot_id,
      caliberId: row.caliber_id,
      caliberName: row.caliber_name,
      lotNumber: row.lot_number,
      locationKind: row.location_kind,
      coldRoomId: row.cold_room_id,
      roomName: row.room_name,
      kilos,
      reserved: reservedKilos,
      order,
      pending: draftLots.has(row.lot_id),
    };
  });

  const groups = new Map();
  piles.forEach((pile) => {
    const key = countLineKey({
      lot_id: pile.lotId,
      caliber_id: pile.caliberId,
      caliber_name: pile.caliberName,
      location_kind: pile.locationKind,
      cold_room_id: pile.coldRoomId,
    });
    if (!groups.has(key)) {
      const placeName = pile.locationKind === 'chamber' ? pile.roomName : 'Fuera de cámara';
      const itemName = pile.caliberId ? (pile.caliberName || 'Calibre') : `Lote ${pile.lotNumber}`;
      groups.set(key, {
        key,
        itemKind: pile.caliberId ? 'caliber' : 'lot',
        itemName,
        lotId: pile.caliberId ? null : pile.lotId,
        locationKind: pile.locationKind,
        coldRoomId: pile.coldRoomId,
        placeName,
        scope: pile.caliberId
          ? String(pile.caliberName || '').trim().toLocaleLowerCase('es-CR')
          : `lot:${pile.lotId}`,
        pending: false,
        piles: [],
      });
    }
    const group = groups.get(key);
    if (pile.pending) group.pending = true;
    group.piles.push(pile);
  });

  return [...groups.values()].map((group) => {
    const book = group.piles.reduce((sum, pile) => sum + pile.kilos, 0);
    const reservedKilos = group.piles.reduce((sum, pile) => sum + pile.reserved, 0);
    return {
      ...group,
      label: lineLabel(group.itemName, group.placeName),
      book,
      reserved: reservedKilos,
      place: { locationKind: group.locationKind, coldRoomId: group.coldRoomId },
      lots: group.piles.map((pile) => ({
        lot_number: pile.lotNumber,
        kilos: fromCents(pile.kilos),
      })),
    };
  }).sort((a, b) => a.placeName.localeCompare(b.placeName, 'es') || a.itemName.localeCompare(b.itemName, 'es'));
}

function mapLine(row) {
  return {
    key: row.line_key,
    item_kind: row.item_kind,
    item_name: row.item_name,
    place_name: row.place_name,
    label: lineLabel(row.item_name, row.place_name),
    book_kg: row.book_kg,
    reserved_kg: row.reserved_kg,
    found_kg: row.found_kg,
    shortage_cause: row.shortage_cause,
    shortage_detail: row.shortage_detail || '',
    selection_pending: row.selection_pending === true,
    move_kg: row.move_kg,
    shrink_kg: row.shrink_kg,
    gain_kg: row.gain_kg,
  };
}

async function readCount(db, clientId, countId) {
  const header = await db.query(
    `SELECT c.id,
            c.fruit_type_id,
            c.status,
            to_char(c.opened_at AT TIME ZONE 'America/Costa_Rica', 'DD/MM/YYYY HH24:MI') AS opened_at,
            to_char(c.closed_at AT TIME ZONE 'America/Costa_Rica', 'DD/MM/YYYY HH24:MI') AS closed_at,
            COALESCE(NULLIF(TRIM(u.first_name || ' ' || COALESCE(u.last_name_1, '')), ''), '') AS closed_by_name
     FROM fruit_inventory_counts c
     LEFT JOIN users u ON u.id = c.closed_by_user_id AND u.client_id = c.client_id
     WHERE c.id = $1 AND c.client_id = $2`,
    [countId, clientId]
  );
  if (!header.rows[0]) httpError('El inventario no existe.', 404);
  const lines = await db.query(
    `SELECT line_key, item_kind, item_name, place_name,
            book_kg::text AS book_kg,
            reserved_kg::text AS reserved_kg,
            found_kg::text AS found_kg,
            shortage_cause, shortage_detail, selection_pending,
            move_kg::text AS move_kg,
            shrink_kg::text AS shrink_kg,
            gain_kg::text AS gain_kg
     FROM fruit_inventory_count_lines
     WHERE count_id = $1 AND client_id = $2
     ORDER BY place_name ASC, item_name ASC`,
    [countId, clientId]
  );
  const mapped = lines.rows.map(mapLine);
  if (header.rows[0].status === 'draft') {
    const live = await loadLiveRows(db, clientId, header.rows[0].fruit_type_id);
    const lotsByKey = new Map(live.map((line) => [line.key, line.lots || []]));
    mapped.forEach((line) => {
      line.lots = lotsByKey.get(line.key) || [];
    });
  }
  return {
    ...header.rows[0],
    lines: mapped,
  };
}

async function insertSnapshot(db, clientId, countId, live, previous) {
  await db.query(
    `DELETE FROM fruit_inventory_count_lines
     WHERE count_id = $1 AND client_id = $2`,
    [countId, clientId]
  );
  for (const line of live) {
    const prior = previous.get(line.key);
    const pending = line.pending === true;
    const found = pending ? fromCents(line.book) : (prior?.found_kg ?? null);
    let cause = pending ? null : (prior?.shortage_cause || null);
    let detail = pending ? null : (prior?.shortage_detail || null);
    if (cause === 'other' && String(detail || '').trim().length < 3) {
      cause = null;
      detail = null;
    }
    await db.query(
      `INSERT INTO fruit_inventory_count_lines (
         client_id, count_id, line_key, item_kind, item_name, lot_id,
         location_kind, cold_room_id, place_name, book_kg, reserved_kg, found_kg,
         shortage_cause, shortage_detail, selection_pending
       )
       VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8, $9, $10::numeric, $11::numeric, $12::numeric,
         $13, $14, $15
       )`,
      [
        clientId,
        countId,
        line.key,
        line.itemKind,
        line.itemName,
        line.lotId,
        line.locationKind,
        line.coldRoomId,
        line.placeName,
        fromCents(line.book),
        fromCents(line.reserved),
        found,
        cause,
        detail,
        pending,
      ]
    );
  }
}

function readEntry(entry) {
  const key = String(entry?.key || '').trim();
  if (!key) httpError('Falta una fila del inventario.', 400);
  const raw = entry?.foundKg ?? entry?.found_kg;
  const text = raw == null ? '' : String(raw).trim();
  const found = text === '' ? null : cents(text);
  if (text !== '' && found == null) httpError('El peso encontrado debe ser un número con hasta 2 decimales.', 400);
  const causeRaw = String(entry?.cause ?? entry?.shortage_cause ?? '').trim();
  const cause = causeRaw === 'shrink' || causeRaw === 'other' ? causeRaw : null;
  const detail = String(entry?.detail ?? entry?.shortage_detail ?? '').trim();
  if (cause === 'other' && detail.length < 3) {
    httpError('Detalle la otra causa, con al menos 3 caracteres.', 400);
  }
  return { key, found, cause, detail: cause === 'other' ? detail : '' };
}

async function applyEntries(db, clientId, countId, entries) {
  const current = await db.query(
    `SELECT line_key, selection_pending, book_kg::text AS book_kg
     FROM fruit_inventory_count_lines
     WHERE count_id = $1 AND client_id = $2
     FOR UPDATE`,
    [countId, clientId]
  );
  const known = new Map(current.rows.map((row) => [row.line_key, row]));
  for (const entry of entries) {
    const row = known.get(entry.key);
    if (!row) httpError('Una fila del inventario ya no está en este conteo.', 400);
    const pending = row.selection_pending === true;
    const found = pending ? row.book_kg : (entry.found == null ? null : fromCents(entry.found));
    const cause = pending || entry.found == null ? null : entry.cause;
    const detail = cause === 'other' ? entry.detail : null;
    await db.query(
      `UPDATE fruit_inventory_count_lines
       SET found_kg = $4::numeric,
           shortage_cause = $5,
           shortage_detail = $6
       WHERE count_id = $1 AND client_id = $2 AND line_key = $3`,
      [countId, clientId, entry.key, found, cause, detail]
    );
  }
}

async function snapshotChanged(stored, live) {
  if (stored.length !== live.length) return true;
  const byKey = new Map(stored.map((row) => [row.line_key, row]));
  return live.some((line) => {
    const row = byKey.get(line.key);
    if (!row) return true;
    return (cents(row.book_kg) || 0) !== line.book
      || (cents(row.reserved_kg) || 0) !== line.reserved
      || row.selection_pending !== line.pending;
  });
}

async function lockLine(db, clientId, lotId, place, caliberId) {
  const res = await db.query(
    `SELECT id, kilos::text AS kilos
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

async function addKilos(db, clientId, userId, lotId, place, caliberId, kilos) {
  const existing = await lockLine(db, clientId, lotId, place, caliberId);
  if (existing) {
    await db.query(
      `UPDATE fruit_stock_lines
       SET kilos = kilos + $3::numeric, updated_by_user_id = $4, updated_at = now()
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
    [clientId, lotId, place.locationKind, place.coldRoomId, caliberId, kilos, userId || null]
  );
}

async function removeKilos(db, clientId, userId, lotId, place, caliberId, kilos) {
  const existing = await lockLine(db, clientId, lotId, place, caliberId);
  const have = cents(existing?.kilos) || 0;
  const amount = cents(kilos) || 0;
  if (!existing || have < amount) httpError('El inventario cambió mientras se cerraba el conteo. Revise las filas.', 409);
  if (have === amount) {
    await db.query(
      `DELETE FROM fruit_stock_lines WHERE id = $1 AND client_id = $2`,
      [existing.id, clientId]
    );
    return;
  }
  await db.query(
    `UPDATE fruit_stock_lines
     SET kilos = kilos - $3::numeric, updated_by_user_id = $4, updated_at = now()
     WHERE id = $1 AND client_id = $2`,
    [existing.id, clientId, kilos, userId || null]
  );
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
        WHERE s.lot_id = l.id AND s.client_id = l.client_id
      ), 0) AS ok
     FROM fruit_lots l
     WHERE l.id = $1 AND l.client_id = $2`,
    [lotId, clientId]
  );
  if (!res.rows[0] || res.rows[0].ok !== true) {
    httpError('La cantidad guardada debe sumar el peso de la fruta, sin la merma prevista del pago.', 409);
  }
}

async function openCount({ clientId, userId, role, fruitTypeId }) {
  assertAdmin(role);
  const fruitId = assertUuid(fruitTypeId, 'Seleccione la fruta.');
  return withTenantTransaction(clientId, async (db) => {
    await loadFruit(db, clientId, fruitId);
    const existing = await db.query(
      `SELECT id
       FROM fruit_inventory_counts
       WHERE client_id = $1 AND fruit_type_id = $2 AND status = 'draft'
       LIMIT 1`,
      [clientId, fruitId]
    );
    if (existing.rows[0]) return readCount(db, clientId, existing.rows[0].id);
    const inserted = await db.query(
      `INSERT INTO fruit_inventory_counts (client_id, fruit_type_id, created_by_user_id)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [clientId, fruitId, userId || null]
    );
    const live = await loadLiveRows(db, clientId, fruitId);
    await insertSnapshot(db, clientId, inserted.rows[0].id, live, new Map());
    return readCount(db, clientId, inserted.rows[0].id);
  });
}

async function listCounts({ clientId, role, fruitTypeId }) {
  assertAdmin(role);
  const fruitId = assertUuid(fruitTypeId, 'Seleccione la fruta.');
  return withTenantTransaction(clientId, async (db) => {
    await loadFruit(db, clientId, fruitId);
    const current = await db.query(
      `SELECT id
       FROM fruit_inventory_counts
       WHERE client_id = $1 AND fruit_type_id = $2 AND status = 'draft'
       LIMIT 1`,
      [clientId, fruitId]
    );
    const history = await db.query(
      `SELECT id
       FROM fruit_inventory_counts
       WHERE client_id = $1 AND fruit_type_id = $2 AND status = 'closed'
       ORDER BY closed_at DESC
       LIMIT 20`,
      [clientId, fruitId]
    );
    const closed = [];
    for (const row of history.rows) closed.push(await readCount(db, clientId, row.id));
    return {
      current: current.rows[0] ? await readCount(db, clientId, current.rows[0].id) : null,
      history: closed,
    };
  });
}

async function saveCount({ clientId, role, countId, body }) {
  assertAdmin(role);
  const id = assertUuid(countId, 'El inventario no es válido.');
  const entries = (Array.isArray(body?.lines) ? body.lines : []).map(readEntry);
  return withTenantTransaction(clientId, async (db) => {
    const header = await db.query(
      `SELECT id, status
       FROM fruit_inventory_counts
       WHERE id = $1 AND client_id = $2
       FOR UPDATE`,
      [id, clientId]
    );
    if (!header.rows[0]) httpError('El inventario no existe.', 404);
    if (header.rows[0].status !== 'draft') httpError('Este inventario ya está cerrado.', 409);
    await applyEntries(db, clientId, id, entries);
    return readCount(db, clientId, id);
  });
}

async function closeCount({ clientId, userId, role, countId, body }) {
  assertAdmin(role);
  const id = assertUuid(countId, 'El inventario no es válido.');
  const entries = (Array.isArray(body?.lines) ? body.lines : []).map(readEntry);
  return withTenantTransaction(clientId, async (db) => {
    const header = await db.query(
      `SELECT id, fruit_type_id, status
       FROM fruit_inventory_counts
       WHERE id = $1 AND client_id = $2
       FOR UPDATE`,
      [id, clientId]
    );
    if (!header.rows[0]) httpError('El inventario no existe.', 404);
    if (header.rows[0].status !== 'draft') httpError('Este inventario ya está cerrado.', 409);
    await applyEntries(db, clientId, id, entries);
    const live = await loadLiveRows(db, clientId, header.rows[0].fruit_type_id, true);
    const stored = await db.query(
      `SELECT line_key, book_kg::text AS book_kg, reserved_kg::text AS reserved_kg,
              selection_pending, found_kg::text AS found_kg,
              shortage_cause, shortage_detail
       FROM fruit_inventory_count_lines
       WHERE count_id = $1 AND client_id = $2`,
      [id, clientId]
    );
    if (await snapshotChanged(stored.rows, live)) {
      const previous = new Map(stored.rows.map((row) => [row.line_key, row]));
      await insertSnapshot(db, clientId, id, live, previous);
      return {
        stale: true,
        message: 'El inventario cambió después de abrir el conteo. Revise el peso registrado y vuelva a cerrar.',
        count: await readCount(db, clientId, id),
      };
    }
    const byKey = new Map(stored.rows.map((row) => [row.line_key, row]));
    const fresh = await db.query(
      `SELECT line_key, found_kg::text AS found_kg, shortage_cause, shortage_detail, selection_pending
       FROM fruit_inventory_count_lines
       WHERE count_id = $1 AND client_id = $2`,
      [id, clientId]
    );
    fresh.rows.forEach((row) => byKey.set(row.line_key, { ...byKey.get(row.line_key), ...row }));
    const plan = planInventoryCount(live.map((line) => {
      const saved = byKey.get(line.key) || {};
      return {
        ...line,
        found: line.pending ? line.book : (saved.found_kg == null ? null : cents(saved.found_kg)),
        cause: saved.shortage_cause || '',
        detail: saved.shortage_detail || '',
      };
    }));
    if (plan.errors.length) httpError(plan.errors[0], 400);

    const lotIds = new Set();
    plan.moves.forEach((move) => move.takes.forEach((take) => lotIds.add(take.lotId)));
    plan.shrinks.forEach((row) => row.parts.forEach((part) => lotIds.add(part.lotId)));
    plan.gains.forEach((row) => lotIds.add(row.lotId));
    for (const lotId of [...lotIds].sort()) {
      await db.query(
        `SELECT id FROM fruit_lots WHERE id = $1 AND client_id = $2 FOR UPDATE`,
        [lotId, clientId]
      );
    }
    const shrinkPlace = { locationKind: 'shrink', coldRoomId: null };
    for (const move of plan.moves) {
      for (const take of move.takes) {
        const kilos = fromCents(take.kilos);
        await removeKilos(db, clientId, userId, take.lotId, move.fromPlace, take.caliberId, kilos);
        await addKilos(db, clientId, userId, take.lotId, move.toPlace, take.caliberId, kilos);
        await db.query(
          `INSERT INTO fruit_inventory_count_adjustments (
             client_id, count_id, lot_id, caliber_id, effect, kilos,
             location_kind, cold_room_id, dest_location_kind, dest_cold_room_id
           )
           VALUES ($1, $2, $3, $4, 'move', $5::numeric, $6, $7, $8, $9)`,
          [
            clientId, id, take.lotId, take.caliberId, kilos,
            move.fromPlace.locationKind, move.fromPlace.coldRoomId,
            move.toPlace.locationKind, move.toPlace.coldRoomId,
          ]
        );
      }
    }
    for (const row of plan.shrinks) {
      for (const part of row.parts) {
        const kilos = fromCents(part.kilos);
        await removeKilos(db, clientId, userId, part.lotId, row.place, part.caliberId, kilos);
        await addKilos(db, clientId, userId, part.lotId, shrinkPlace, part.caliberId, kilos);
        await db.query(
          `INSERT INTO fruit_inventory_count_adjustments (
             client_id, count_id, lot_id, caliber_id, effect, kilos,
             location_kind, cold_room_id, shortage_cause, shortage_detail
           )
           VALUES ($1, $2, $3, $4, 'shrink', $5::numeric, $6, $7, $8, $9)`,
          [
            clientId, id, part.lotId, part.caliberId, kilos,
            row.place.locationKind, row.place.coldRoomId, row.cause, row.detail || null,
          ]
        );
      }
    }
    for (const row of plan.gains) {
      const kilos = fromCents(row.kilos);
      await addKilos(db, clientId, userId, row.lotId, row.place, row.caliberId, kilos);
      await db.query(
        `UPDATE fruit_lots
         SET received_kg = received_kg + $3::numeric,
             updated_by_user_id = $4,
             updated_at = now()
         WHERE id = $1 AND client_id = $2`,
        [row.lotId, clientId, kilos, userId || null]
      );
      await db.query(
        `INSERT INTO fruit_inventory_count_adjustments (
           client_id, count_id, lot_id, caliber_id, effect, kilos,
           location_kind, cold_room_id
         )
         VALUES ($1, $2, $3, $4, 'gain', $5::numeric, $6, $7)`,
        [clientId, id, row.lotId, row.caliberId, kilos, row.place.locationKind, row.place.coldRoomId]
      );
    }
    for (const lotId of [...lotIds].sort()) await assertBalanced(db, clientId, lotId);

    const movedByKey = new Map();
    plan.moves.forEach((move) => {
      movedByKey.set(move.fromKey, (movedByKey.get(move.fromKey) || 0) + move.kilos);
      movedByKey.set(move.toKey, (movedByKey.get(move.toKey) || 0) + move.kilos);
    });
    for (const line of live) {
      const shrink = plan.shrinks.find((row) => row.key === line.key);
      const gain = plan.gains.find((row) => row.key === line.key);
      await db.query(
        `UPDATE fruit_inventory_count_lines
         SET move_kg = $4::numeric, shrink_kg = $5::numeric, gain_kg = $6::numeric
         WHERE count_id = $1 AND client_id = $2 AND line_key = $3`,
        [
          id,
          clientId,
          line.key,
          fromCents(movedByKey.get(line.key) || 0),
          fromCents(shrink?.kilos || 0),
          fromCents(gain?.kilos || 0),
        ]
      );
    }
    await db.query(
      `UPDATE fruit_inventory_counts
       SET status = 'closed', closed_at = now(), closed_by_user_id = $3
       WHERE id = $1 AND client_id = $2`,
      [id, clientId, userId || null]
    );
    return { stale: false, count: await readCount(db, clientId, id) };
  });
}

module.exports = {
  planInventoryCount,
  allocateByWeight,
  assertNoOpenInventoryCount,
  openCount,
  listCounts,
  saveCount,
  closeCount,
};
