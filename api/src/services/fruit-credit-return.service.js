'use strict';

const crypto = require('crypto');
const { httpError } = require('../fe/consecutive');
const { lineAmount, saleTotals } = require('./fruit-sale-math');
const { assertNoOpenInventoryCount } = require('./fruit-inventory-count.service');

function toCents(value) {
  const number = Number(String(value ?? '').trim().replace(',', '.'));
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.round(number * 100);
}

function fromCents(amount) {
  const whole = Math.floor(Math.abs(amount) / 100);
  const frac = String(Math.abs(amount) % 100).padStart(2, '0');
  return `${whole}.${frac}`;
}

function allocateByWeight(weights, amount) {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (amount >= total) return weights.slice();
  const parts = weights.map((weight, index) => {
    const exact = total === 0 ? 0 : (amount * weight) / total;
    const base = Math.floor(exact);
    return { index, base, rest: exact - base, weight };
  });
  const given = parts.reduce((sum, part) => sum + part.base, 0);
  const order = [...parts].sort((a, b) => b.rest - a.rest || b.weight - a.weight || a.index - b.index);
  const left = amount - given;
  for (let i = 0; i < left; i += 1) order[i].base += 1;
  return parts.map((part) => part.base);
}

function planCreditReturn(lines, creditedCents, billedCents) {
  const original = lines.reduce((sum, line) => sum + line.net, 0);
  if (!lines.length || original <= 0) {
    const error = httpError('Esta venta no tiene fruta del alistado para devolver.', 409);
    error.code = 'empty';
    throw error;
  }
  if (!(creditedCents > 0) || !(billedCents > 0)) {
    const error = httpError('Indique los kilos de la nota de crédito.', 400);
    error.code = 'empty';
    throw error;
  }
  const target = creditedCents >= billedCents
    ? original
    : Math.round((original * creditedCents) / billedCents);
  const shares = allocateByWeight(lines.map((line) => line.net), target);
  const parts = lines.map((line, index) => {
    const room = line.net - (line.returned || 0);
    if (shares[index] > room) {
      const error = httpError('Esa fruta ya volvió al inventario.', 409);
      error.code = 'already';
      throw error;
    }
    return { id: line.id, lotId: line.lotId, caliberId: line.caliberId, cents: shares[index] };
  }).filter((part) => part.cents > 0);
  if (!parts.length) {
    const error = httpError('Esta venta no tiene fruta del alistado para devolver.', 409);
    error.code = 'empty';
    throw error;
  }
  return parts;
}

function planSaleReturn(lines, requestedCents, remainingCents) {
  const weights = lines.map((line) => line.room);
  const available = weights.reduce((sum, weight) => sum + weight, 0);
  if (!lines.length || available <= 0 || !(remainingCents > 0)) {
    const error = httpError('Esta venta no tiene fruta del alistado para devolver.', 409);
    error.code = 'empty';
    throw error;
  }
  if (!(requestedCents > 0) || requestedCents > remainingCents) {
    const error = httpError('La devolución supera los kilos que el cliente aún puede devolver.', 400);
    error.code = 'over';
    throw error;
  }
  const commercial = allocateByWeight(weights, requestedCents);
  const inventoryTotal = requestedCents >= remainingCents
    ? available
    : Math.round((available * requestedCents) / remainingCents);
  const inventory = allocateByWeight(weights, inventoryTotal);
  const parts = lines.map((line, index) => ({
    id: line.id,
    lotId: line.lotId,
    caliberId: line.caliberId,
    cents: inventory[index],
    commercial: commercial[index],
  })).filter((part) => part.cents > 0 || part.commercial > 0);
  if (!parts.length) {
    const error = httpError('Esta venta no tiene fruta del alistado para devolver.', 409);
    error.code = 'empty';
    throw error;
  }
  return parts;
}

async function loadPickLines(db, clientId, saleLine) {
  if (saleLine.pack_id) {
    const rows = await db.query(
      `SELECT pl.id, pl.lot_id, pl.caliber_id, pl.net_kg::text AS net_kg
       FROM fruit_pick_list_lines pl
       WHERE pl.client_id = $1
         AND pl.pack_id = $2
         AND pl.net_kg > 0
       ORDER BY pl.sort_order, pl.id`,
      [clientId, saleLine.pack_id]
    );
    return rows.rows;
  }
  const rows = await db.query(
    `SELECT pl.id, pl.lot_id, pl.caliber_id, pl.net_kg::text AS net_kg
     FROM fruit_pick_list_lines pl
     WHERE pl.client_id = $1
       AND pl.id = $2
       AND pl.net_kg > 0`,
    [clientId, saleLine.pick_line_id]
  );
  return rows.rows;
}

async function returnedByLine(db, clientId, pickLineIds) {
  const returned = new Map();
  if (!pickLineIds.length) return returned;
  const rows = await db.query(
    `SELECT pick_line_id, COALESCE(SUM(kilos), 0)::text AS kilos
     FROM (
       SELECT pick_line_id, moved_kg AS kilos
       FROM fruit_sale_returns
       WHERE client_id = $1
         AND pick_line_id = ANY($2::uuid[])
       UNION ALL
       SELECT pick_line_id, kilos
       FROM fruit_credit_returns
       WHERE client_id = $1
         AND pick_line_id = ANY($2::uuid[])
     ) moved
     GROUP BY pick_line_id`,
    [clientId, pickLineIds]
  );
  rows.rows.forEach((row) => returned.set(row.pick_line_id, toCents(row.kilos) || 0));
  return returned;
}

async function repriceSale(db, clientId, saleId) {
  const lines = await db.query(
    `SELECT l.id,
            l.kilos::text AS kilos,
            l.price_per_kg::text AS price_per_kg,
            (
              COALESCE((
                SELECT SUM(r.kilos)
                FROM fruit_sale_returns r
                WHERE r.sale_line_id = l.id AND r.client_id = l.client_id
              ), 0)
              + COALESCE((
                SELECT SUM(r.kilos)
                FROM fruit_credit_returns r
                WHERE r.sale_line_id = l.id AND r.client_id = l.client_id
              ), 0)
            )::text AS returned_kg
     FROM fruit_sale_lines l
     WHERE l.client_id = $1 AND l.sale_id = $2
     ORDER BY l.sort_order, l.id`,
    [clientId, saleId]
  );
  const amounts = [];
  for (const line of lines.rows) {
    const net = Math.max((toCents(line.kilos) || 0) - (toCents(line.returned_kg) || 0), 0);
    const amount = lineAmount(net, toCents(line.price_per_kg) || 0);
    amounts.push(amount);
    await db.query(
      `UPDATE fruit_sale_lines
       SET amount_cents = $3
       WHERE id = $1 AND client_id = $2`,
      [line.id, clientId, amount]
    );
  }
  const sale = await db.query(
    `SELECT charges_iva
     FROM fruit_sales
     WHERE id = $1 AND client_id = $2`,
    [saleId, clientId]
  );
  const totals = saleTotals(amounts, sale.rows[0]?.charges_iva !== false);
  await db.query(
    `UPDATE fruit_sales
     SET subtotal_cents = $3,
         iva_cents = $4,
         total_cents = $5,
         payment_status = 'pendiente',
         paid_on = NULL,
         payment_method = NULL
     WHERE id = $1 AND client_id = $2`,
    [saleId, clientId, totals.subtotal, totals.iva, totals.total]
  );
}

async function takeDelivered(db, { clientId, userId, lotId, caliberId, cents }) {
  const existing = await db.query(
    `SELECT id, kilos::text AS kilos
     FROM fruit_stock_lines
     WHERE client_id = $1
       AND lot_id = $2
       AND caliber_id = $3
       AND location_kind = 'delivered'
       AND cold_room_id IS NULL
     FOR UPDATE`,
    [clientId, lotId, caliberId]
  );
  const have = toCents(existing.rows[0]?.kilos);
  if (!existing.rows[0] || have == null || have < cents) {
    throw httpError('No se puede devolver la fruta porque esos kilos ya no están como entregados.', 409);
  }
  const remain = have - cents;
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

async function addBoxes(db, { clientId, userId, lotId, caliberId, cents }) {
  const existing = await db.query(
    `SELECT id, kilos::text AS kilos
     FROM fruit_stock_lines
     WHERE client_id = $1
       AND lot_id = $2
       AND caliber_id = $3
       AND location_kind = 'boxes'
       AND cold_room_id IS NULL
     FOR UPDATE`,
    [clientId, lotId, caliberId]
  );
  if (existing.rows[0]) {
    const next = (toCents(existing.rows[0].kilos) || 0) + cents;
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
     VALUES ($1, $2, 'boxes', NULL, $3, $4::numeric, $5, $5)`,
    [clientId, lotId, caliberId, fromCents(cents), userId || null]
  );
}

async function returnCreditedFruit(db, { clientId, userId, documentId, saleId, credits }) {
  const sale = await db.query(
    `SELECT id
     FROM fruit_sales
     WHERE id = $1 AND client_id = $2
     FOR UPDATE`,
    [saleId, clientId]
  );
  if (!sale.rows[0]) throw httpError('La venta de esta nota no existe.', 404);
  const stored = await db.query(
    `SELECT id, pack_id, pick_line_id, kilos::text AS kilos, description
     FROM fruit_sale_lines
     WHERE client_id = $1 AND sale_id = $2
     ORDER BY sort_order, description`,
    [clientId, saleId]
  );
  const moves = [];
  for (const credit of credits) {
    const saleLine = stored.rows[credit.index];
    if (!saleLine || String(saleLine.description).trim() !== String(credit.description || '').trim()) {
      throw httpError('La nota no coincide con las líneas de la venta.', 409);
    }
    const billed = toCents(saleLine.kilos);
    const credited = toCents(credit.quantity);
    if (billed == null || credited == null || credited > billed) {
      throw httpError(`La nota de crédito no puede superar los kilos de la línea ${credit.index + 1}.`, 400);
    }
    const pickLines = await loadPickLines(db, clientId, saleLine);
    const returned = await returnedByLine(db, clientId, pickLines.map((line) => line.id));
    let parts;
    try {
      parts = planCreditReturn(pickLines.map((line) => ({
        id: line.id,
        lotId: line.lot_id,
        caliberId: line.caliber_id,
        net: toCents(line.net_kg) || 0,
        returned: returned.get(line.id) || 0,
      })), credited, billed);
    } catch (error) {
      if (error.code === 'already') {
        throw httpError(`La fruta de la línea ${credit.index + 1} ya volvió al inventario.`, 409);
      }
      throw httpError(`La línea ${credit.index + 1} no tiene fruta del alistado para devolver.`, 409);
    }
    parts.forEach((part) => moves.push({ ...part, saleLineId: saleLine.id }));
  }
  const lotIds = [...new Set(moves.map((move) => move.lotId))].sort();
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
  for (const move of moves) {
    await takeDelivered(db, {
      clientId,
      userId,
      lotId: move.lotId,
      caliberId: move.caliberId,
      cents: move.cents,
    });
    await addBoxes(db, {
      clientId,
      userId,
      lotId: move.lotId,
      caliberId: move.caliberId,
      cents: move.cents,
    });
    await db.query(
      `INSERT INTO fruit_credit_returns (
         client_id, document_id, sale_line_id, pick_line_id, kilos, created_by_user_id
       )
       VALUES ($1, $2, $3, $4, $5::numeric, $6)`,
      [clientId, documentId, move.saleLineId, move.id, fromCents(move.cents), userId || null]
    );
  }
  await repriceSale(db, clientId, saleId);
}

async function returnSoldFruit(db, { clientId, userId, saleId, lines, note }) {
  const sale = await db.query(
    `SELECT id, voided_at
     FROM fruit_sales
     WHERE id = $1 AND client_id = $2
     FOR UPDATE`,
    [saleId, clientId]
  );
  if (!sale.rows[0]) throw httpError('El tiquete no existe.', 404);
  if (sale.rows[0].voided_at) throw httpError('Este tiquete está anulado.', 409);
  const noteText = String(note || '').trim();
  if (noteText.length > 200) throw httpError('La nota de la devolución admite hasta 200 caracteres.', 400);
  const requested = (Array.isArray(lines) ? lines : []).map((line) => ({
    saleLineId: String(line?.saleLineId ?? line?.sale_line_id ?? '').trim(),
    kilos: toCents(line?.kilos),
  })).filter((line) => line.kilos > 0);
  if (!requested.length) throw httpError('Indique los kilos que devuelve el cliente.', 400);
  const stored = await db.query(
    `SELECT id, pack_id, pick_line_id, kilos::text AS kilos, description
     FROM fruit_sale_lines
     WHERE client_id = $1 AND sale_id = $2
     ORDER BY sort_order, description`,
    [clientId, saleId]
  );
  const priorRows = await db.query(
    `SELECT sale_line_id, COALESCE(SUM(kilos), 0)::text AS kilos
     FROM (
       SELECT sale_line_id, kilos
       FROM fruit_sale_returns
       WHERE client_id = $1 AND sale_id = $2
       UNION ALL
       SELECT r.sale_line_id, r.kilos
       FROM fruit_credit_returns r
       JOIN fruit_sale_lines l ON l.id = r.sale_line_id AND l.client_id = r.client_id
       WHERE r.client_id = $1 AND l.sale_id = $2
     ) done
     GROUP BY sale_line_id`,
    [clientId, saleId]
  );
  const prior = new Map(priorRows.rows.map((row) => [row.sale_line_id, toCents(row.kilos) || 0]));
  const merged = new Map();
  requested.forEach((line) => {
    merged.set(line.saleLineId, (merged.get(line.saleLineId) || 0) + line.kilos);
  });
  const returnId = crypto.randomUUID();
  const moves = [];
  for (const [saleLineId, kilos] of merged) {
    const saleLine = stored.rows.find((row) => row.id === saleLineId);
    if (!saleLine) throw httpError('Hay una línea que no pertenece a este tiquete.', 400);
    const billed = toCents(saleLine.kilos) || 0;
    const remaining = billed - (prior.get(saleLine.id) || 0);
    if (kilos > remaining) {
      throw httpError(`La devolución de ${saleLine.description} supera los kilos que el cliente aún puede devolver.`, 400);
    }
    const pickLines = await loadPickLines(db, clientId, saleLine);
    const returned = await returnedByLine(db, clientId, pickLines.map((line) => line.id));
    const roomLines = pickLines.map((line) => ({
      id: line.id,
      lotId: line.lot_id,
      caliberId: line.caliber_id,
      room: Math.max((toCents(line.net_kg) || 0) - (returned.get(line.id) || 0), 0),
    })).filter((line) => line.room > 0);
    let parts;
    try {
      parts = planSaleReturn(roomLines, kilos, remaining);
    } catch (error) {
      if (error.code === 'over') throw error;
      throw httpError(`La línea ${saleLine.description} no tiene fruta del alistado para devolver.`, 409);
    }
    parts.forEach((part) => moves.push({ ...part, saleLineId: saleLine.id }));
  }
  const lotIds = [...new Set(moves.map((move) => move.lotId))].sort();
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
  for (const move of moves) {
    if (move.cents > 0) {
      await takeDelivered(db, {
        clientId,
        userId,
        lotId: move.lotId,
        caliberId: move.caliberId,
        cents: move.cents,
      });
      await addBoxes(db, {
        clientId,
        userId,
        lotId: move.lotId,
        caliberId: move.caliberId,
        cents: move.cents,
      });
    }
    await db.query(
      `INSERT INTO fruit_sale_returns (
         client_id, return_id, sale_id, sale_line_id, pick_line_id, kilos, moved_kg, note, created_by_user_id
       )
       VALUES ($1, $2, $3, $4, $5, $6::numeric, $7::numeric, $8, $9)`,
      [
        clientId,
        returnId,
        saleId,
        move.saleLineId,
        move.id,
        fromCents(move.commercial),
        fromCents(move.cents),
        noteText || null,
        userId || null,
      ]
    );
  }
  await repriceSale(db, clientId, saleId);
}

module.exports = {
  planCreditReturn,
  planSaleReturn,
  returnCreditedFruit,
  returnSoldFruit,
};
