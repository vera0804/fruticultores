const { withTenantTransaction } = require('../db/tenantTxn');
const { lineAmount, paymentMethodLabel, parseSalePayment, saleTotals } = require('./fruit-sale-math');
const { returnSoldFruit } = require('./fruit-credit-return.service');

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

async function nextSaleNumber(db, clientId) {
  await db.query(
    `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
    ['fruit-sale', String(clientId)]
  );
  const stamp = await db.query(
    `SELECT to_char(now() AT TIME ZONE 'America/Costa_Rica', 'YYYYMMDDHH24MI') AS stamp`
  );
  const base = `TE${stamp.rows[0].stamp}`;
  for (let n = 0; n < 50; n += 1) {
    const code = n === 0 ? base : `${base}-${n}`;
    const exists = await db.query(
      `SELECT 1 FROM fruit_sales WHERE client_id = $1 AND lower(sale_number) = lower($2)`,
      [clientId, code]
    );
    if (!exists.rows[0]) return code;
  }
  httpError('No se pudo asignar el número de tiquete.', 409);
}

async function commercialLines(db, clientId, pickId) {
  const packs = await db.query(
    `SELECT id,
            caliber_name,
            net_kg::text AS net_kg,
            sort_order
     FROM fruit_pick_list_packs
     WHERE client_id = $1
       AND pick_list_id = $2
       AND box_count >= 1
       AND net_kg > 0
     ORDER BY sort_order, caliber_name`,
    [clientId, pickId]
  );
  if (packs.rows.length) {
    return packs.rows.map((row, index) => ({
      pack_id: row.id,
      pick_line_id: null,
      description: packs.rows.length > 1
        ? `Salida ${index + 1} · ${row.caliber_name}`
        : row.caliber_name,
      net_kg: row.net_kg,
      sort_order: index,
    }));
  }
  const lines = await db.query(
    `SELECT id,
            caliber_name,
            lot_number,
            net_kg::text AS net_kg,
            sort_order
     FROM fruit_pick_list_lines
     WHERE client_id = $1
       AND pick_list_id = $2
       AND box_count >= 1
       AND net_kg > 0
     ORDER BY sort_order, lot_number, caliber_name`,
    [clientId, pickId]
  );
  return lines.rows.map((row, index) => ({
    pack_id: null,
    pick_line_id: row.id,
    description: `${row.caliber_name} · ${row.lot_number}`,
    net_kg: row.net_kg,
    sort_order: index,
  }));
}

function mapSale(row, lines) {
  return {
    id: row.id,
    sale_number: row.sale_number,
    pick_list_id: row.pick_list_id,
    pick_number: row.pick_number,
    customer_id: row.customer_id,
    customer_name: row.customer_name,
    customer_identification: row.customer_identification,
    purchase_order_on: row.purchase_order_on,
    purchase_order_number: row.purchase_order_number,
    organization_name: row.organization_name,
    subtotal: fromCents(Number(row.subtotal_cents)),
    iva: fromCents(Number(row.iva_cents)),
    total: fromCents(Number(row.total_cents)),
    voided: row.voided_at != null,
    payment_status: row.payment_status,
    paid_on: row.paid_on,
    payment_method: row.payment_method,
    payment_method_label: paymentMethodLabel(row.payment_method),
    charges_iva: row.charges_iva !== false,
    issued_at: row.issued_at,
    lines: lines || [],
    returns: row.returns || [],
  };
}

function mapStoredLine(row) {
  return {
    id: row.id,
    description: row.description,
    kilos: row.kilos,
    price_per_kg: row.price_per_kg,
    amount: fromCents(Number(row.amount_cents)),
    returned_kg: row.returned_kg || '0.00',
  };
}

async function readSale(db, clientId, saleId) {
  const header = await db.query(
    `SELECT s.id,
            s.sale_number,
            s.pick_list_id,
            s.pick_number,
            s.customer_id,
            s.customer_name,
            s.customer_identification,
            s.purchase_order_on::text AS purchase_order_on,
            s.purchase_order_number,
            s.subtotal_cents,
            s.iva_cents,
            s.total_cents,
            s.payment_status,
            s.paid_on::text AS paid_on,
            s.payment_method,
            s.charges_iva,
            s.voided_at,
            c.name AS organization_name,
            to_char(s.created_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD HH24:MI') AS issued_at
     FROM fruit_sales s
     JOIN clients c ON c.id = s.client_id
     WHERE s.id = $1 AND s.client_id = $2`,
    [saleId, clientId]
  );
  if (!header.rows[0]) return null;
  const lines = await db.query(
    `SELECT id,
            description,
            kilos::text AS kilos,
            price_per_kg::text AS price_per_kg,
            amount_cents,
            (
              COALESCE((
                SELECT SUM(r.kilos)
                FROM fruit_sale_returns r
                WHERE r.sale_line_id = fruit_sale_lines.id
                  AND r.client_id = fruit_sale_lines.client_id
              ), 0)
              + COALESCE((
                SELECT SUM(r.kilos)
                FROM fruit_credit_returns r
                WHERE r.sale_line_id = fruit_sale_lines.id
                  AND r.client_id = fruit_sale_lines.client_id
              ), 0)
            )::text AS returned_kg
     FROM fruit_sale_lines
     WHERE sale_id = $1 AND client_id = $2
     ORDER BY sort_order, description`,
    [saleId, clientId]
  );
  const returns = await db.query(
    `SELECT r.return_id,
            COALESCE(r.note, '') AS note,
            l.description,
            SUM(r.kilos)::text AS kilos,
            to_char(MIN(r.created_at) AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD HH24:MI') AS returned_at
     FROM fruit_sale_returns r
     JOIN fruit_sale_lines l ON l.id = r.sale_line_id AND l.client_id = r.client_id
     WHERE r.client_id = $1
       AND r.sale_id = $2
     GROUP BY r.return_id, r.note, l.description, l.sort_order
     ORDER BY MIN(r.created_at), l.sort_order, l.description`,
    [clientId, saleId]
  );
  return mapSale(
    { ...header.rows[0], returns: returns.rows },
    lines.rows.map(mapStoredLine),
  );
}

async function listSales({ clientId, limit, offset, search }) {
  const pageSize = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const pageOffset = Math.max(Number(offset) || 0, 0);
  return withTenantTransaction(clientId, async (db) => {
    const params = [clientId];
    let extra = '';
    const term = String(search || '').trim().replace(/[\\%_]/g, '\\$&');
    if (term) {
      params.push(`%${term}%`);
      extra = ` AND (
        s.sale_number ILIKE $${params.length} ESCAPE '\\'
        OR s.customer_name ILIKE $${params.length} ESCAPE '\\'
        OR s.pick_number ILIKE $${params.length} ESCAPE '\\'
      )`;
    }
    const count = await db.query(
      `SELECT COUNT(*)::int AS total
       FROM fruit_sales s
       WHERE s.client_id = $1${extra}`,
      params
    );
    const rows = await db.query(
      `SELECT s.id,
              s.sale_number,
              s.pick_number,
              s.customer_name,
              s.total_cents,
              s.payment_status,
              s.paid_on::text AS paid_on,
              s.payment_method,
              s.voided_at IS NOT NULL AS voided,
              to_char(s.created_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD HH24:MI') AS issued_at
       FROM fruit_sales s
       WHERE s.client_id = $1${extra}
       ORDER BY s.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, pageOffset]
    );
    return {
      rows: rows.rows.map((row) => ({
        ...row,
        total: fromCents(Number(row.total_cents)),
        payment_method_label: paymentMethodLabel(row.payment_method),
        total_cents: undefined,
      })),
      total: count.rows[0].total,
      limit: pageSize,
      offset: pageOffset,
    };
  });
}

async function listReadyPicks({ clientId, search }) {
  return withTenantTransaction(clientId, async (db) => {
    const params = [clientId];
    let extra = '';
    const term = String(search || '').trim().replace(/[\\%_]/g, '\\$&');
    if (term) {
      params.push(`%${term}%`);
      extra = ` AND (
        p.pick_number ILIKE $${params.length} ESCAPE '\\'
        OR p.customer_name ILIKE $${params.length} ESCAPE '\\'
        OR COALESCE(p.purchase_order_number, '') ILIKE $${params.length} ESCAPE '\\'
      )`;
    }
    const rows = await db.query(
      `SELECT p.id,
              p.pick_number,
              p.customer_name,
              p.purchase_order_number
       FROM fruit_pick_lists p
       WHERE p.client_id = $1
         AND p.status = 'ready'
         AND p.invoiced_at IS NULL
         AND NOT EXISTS (
           SELECT 1
           FROM fruit_sales s
           WHERE s.pick_list_id = p.id
             AND s.client_id = p.client_id
             AND s.voided_at IS NULL
         )
         ${extra}
       ORDER BY p.customer_name, p.pick_number
       LIMIT 100`,
      params
    );
    return rows.rows;
  });
}

async function getReadyPick({ clientId, pickId }) {
  const id = assertUuid(pickId, 'Seleccione el alistado.');
  return withTenantTransaction(clientId, async (db) => {
    const header = await db.query(
      `SELECT p.id,
              p.pick_number,
              p.customer_name,
              cu.identification AS customer_identification,
              cu.requires_electronic_invoice,
              p.purchase_order_on::text AS purchase_order_on,
              p.purchase_order_number
       FROM fruit_pick_lists p
       JOIN customers cu ON cu.id = p.customer_id AND cu.client_id = p.client_id
       WHERE p.id = $1
         AND p.client_id = $2
         AND p.status = 'ready'
         AND p.invoiced_at IS NULL`,
      [id, clientId]
    );
    if (!header.rows[0]) httpError('Elija un alistado listo que todavía no tenga tiquete.', 404);
    const lines = await commercialLines(db, clientId, id);
    if (!lines.length) httpError('Ese alistado no tiene kilos para vender.', 409);
    return {
      ...header.rows[0],
      lines: lines.map((line) => ({
        pack_id: line.pack_id,
        pick_line_id: line.pick_line_id,
        description: line.description,
        net_kg: line.net_kg,
      })),
    };
  });
}

function pricedLines(source, bodyLines) {
  const incoming = Array.isArray(bodyLines) ? bodyLines : [];
  if (incoming.length !== source.length) {
    httpError('Indique el precio de cada línea del alistado.', 400);
  }
  const used = new Set();
  return source.map((line) => {
    const match = incoming.find((item) => {
      const packId = String(item?.packId ?? item?.pack_id ?? '').trim();
      const lineId = String(item?.pickLineId ?? item?.pick_line_id ?? '').trim();
      if (line.pack_id) return packId === line.pack_id;
      return lineId === line.pick_line_id;
    });
    const key = line.pack_id || line.pick_line_id;
    if (!match || used.has(key)) httpError(`Indique el precio de ${line.description}.`, 400);
    used.add(key);
    const kilosCents = cents(line.net_kg);
    const priceCents = cents(match.pricePerKg ?? match.price_per_kg);
    if (kilosCents == null || kilosCents <= 0) httpError(`${line.description} no tiene kilos.`, 409);
    if (priceCents == null || priceCents <= 0) {
      httpError(`El precio por kilogramo de ${line.description} debe ser mayor que 0.`, 400);
    }
    if (priceCents > 999999999) httpError(`El precio de ${line.description} supera el máximo permitido.`, 400);
    return {
      ...line,
      kilosCents,
      priceCents,
      amount: lineAmount(kilosCents, priceCents),
    };
  });
}

async function createSale({ clientId, userId, body }) {
  const pickId = assertUuid(body?.pickListId ?? body?.pick_list_id, 'Seleccione el alistado.');
  return withTenantTransaction(clientId, async (db) => {
    const pick = await db.query(
      `SELECT p.id,
              p.pick_number,
              p.customer_id,
              p.customer_name,
              p.status,
              p.invoiced_at,
              p.purchase_order_on::text AS purchase_order_on,
              p.purchase_order_number,
              cu.identification AS customer_identification,
              cu.requires_electronic_invoice
       FROM fruit_pick_lists p
       JOIN customers cu ON cu.id = p.customer_id AND cu.client_id = p.client_id
       WHERE p.id = $1 AND p.client_id = $2
       FOR UPDATE`,
      [pickId, clientId]
    );
    const row = pick.rows[0];
    if (!row || row.status !== 'ready') httpError('Solo se vende un alistado listo.', 400);
    if (row.invoiced_at) httpError('Ese alistado ya tiene tiquete.', 409);
    const open = await db.query(
      `SELECT id FROM fruit_sales
       WHERE client_id = $1 AND pick_list_id = $2 AND voided_at IS NULL`,
      [clientId, pickId]
    );
    if (open.rows[0]) httpError('Ese alistado ya tiene tiquete.', 409);
    const source = await commercialLines(db, clientId, pickId);
    if (!source.length) httpError('Ese alistado no tiene kilos para vender.', 409);
    const payment = parseSalePayment(body);
    const lines = pricedLines(source, body?.lines);
    const chargesIva = row.requires_electronic_invoice !== false;
    const totals = saleTotals(lines.map((line) => line.amount), chargesIva);
    if (totals.subtotal <= 0) httpError('El total de la venta debe ser mayor que 0.', 400);
    const saleNumber = await nextSaleNumber(db, clientId);
    const inserted = await db.query(
      `INSERT INTO fruit_sales (
         client_id, sale_number, pick_list_id, pick_number, customer_id, customer_name,
         customer_identification, purchase_order_on, purchase_order_number,
         subtotal_cents, iva_cents, total_cents, charges_iva,
         payment_status, paid_on, payment_method, created_by_user_id
       )
       VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8::date, $9,
         $10, $11, $12, $13,
         $14, $15::date, $16, $17
       )
       RETURNING id`,
      [
        clientId,
        saleNumber,
        row.id,
        row.pick_number,
        row.customer_id,
        row.customer_name,
        row.customer_identification,
        row.purchase_order_on,
        row.purchase_order_number,
        totals.subtotal,
        totals.iva,
        totals.total,
        chargesIva,
        payment.paymentStatus,
        payment.paidOn,
        payment.paymentMethod,
        userId || null,
      ]
    );
    for (const line of lines) {
      await db.query(
        `INSERT INTO fruit_sale_lines (
           client_id, sale_id, pack_id, pick_line_id, description, kilos, price_per_kg, amount_cents, sort_order
         )
         VALUES ($1, $2, $3, $4, $5, $6::numeric, $7::numeric, $8, $9)`,
        [
          clientId,
          inserted.rows[0].id,
          line.pack_id,
          line.pick_line_id,
          line.description,
          fromCents(line.kilosCents),
          fromCents(line.priceCents),
          line.amount,
          line.sort_order,
        ]
      );
    }
    await db.query(
      `UPDATE fruit_pick_lists
       SET invoiced_at = now(), updated_by_user_id = $3, updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [pickId, clientId, userId || null]
    );
    return readSale(db, clientId, inserted.rows[0].id);
  });
}

async function getSale({ clientId, saleId }) {
  const id = assertUuid(saleId, 'El tiquete no es válido.');
  return withTenantTransaction(clientId, async (db) => readSale(db, clientId, id));
}

async function updateSalePayment({ clientId, saleId, body }) {
  const id = assertUuid(saleId, 'El tiquete no es válido.');
  const payment = parseSalePayment(body);
  return withTenantTransaction(clientId, async (db) => {
    const current = await db.query(
      `SELECT id, voided_at
       FROM fruit_sales
       WHERE id = $1 AND client_id = $2
       FOR UPDATE`,
      [id, clientId]
    );
    if (!current.rows[0]) httpError('El tiquete no existe.', 404);
    if (current.rows[0].voided_at) httpError('El tiquete anulado no cambia el cobro.', 409);
    await db.query(
      `UPDATE fruit_sales
       SET payment_status = $3, paid_on = $4::date, payment_method = $5
       WHERE id = $1 AND client_id = $2`,
      [id, clientId, payment.paymentStatus, payment.paidOn, payment.paymentMethod]
    );
    return readSale(db, clientId, id);
  });
}

async function voidSale({ clientId, userId, saleId }) {
  const id = assertUuid(saleId, 'El tiquete no es válido.');
  return withTenantTransaction(clientId, async (db) => {
    const current = await db.query(
      `SELECT id, pick_list_id, voided_at
       FROM fruit_sales
       WHERE id = $1 AND client_id = $2
       FOR UPDATE`,
      [id, clientId]
    );
    if (!current.rows[0]) httpError('El tiquete no existe.', 404);
    if (current.rows[0].voided_at) httpError('Este tiquete ya está anulado.', 409);
    const returned = await db.query(
      `SELECT 1
       WHERE EXISTS (
         SELECT 1 FROM fruit_sale_returns r
         WHERE r.sale_id = $1 AND r.client_id = $2
       )
       OR EXISTS (
         SELECT 1
         FROM fruit_credit_returns r
         JOIN fruit_sale_lines l ON l.id = r.sale_line_id AND l.client_id = r.client_id
         WHERE l.sale_id = $1 AND r.client_id = $2
       )`,
      [id, clientId]
    );
    if (returned.rows[0]) {
      httpError('Este tiquete tiene una devolución. La fruta ya volvió al inventario.', 409);
    }
    await db.query(
      `UPDATE fruit_sales
       SET voided_at = now()
       WHERE id = $1 AND client_id = $2`,
      [id, clientId]
    );
    await db.query(
      `UPDATE fruit_pick_lists
       SET invoiced_at = NULL, updated_by_user_id = $3, updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [current.rows[0].pick_list_id, clientId, userId || null]
    );
    return readSale(db, clientId, id);
  });
}

async function returnSale({ clientId, userId, saleId, body }) {
  const id = assertUuid(saleId, 'El tiquete no es válido.');
  return withTenantTransaction(clientId, async (db) => {
    await returnSoldFruit(db, {
      clientId,
      userId,
      saleId: id,
      lines: body?.lines,
      note: body?.note,
    });
    return readSale(db, clientId, id);
  });
}

async function returnEntireSale({ clientId, userId, saleId }) {
  const id = assertUuid(saleId, 'El tiquete no es válido.');
  return withTenantTransaction(clientId, async (db) => {
    const current = await db.query(
      `SELECT id, voided_at
       FROM fruit_sales
       WHERE id = $1 AND client_id = $2
       FOR UPDATE`,
      [id, clientId]
    );
    if (!current.rows[0]) httpError('El tiquete no existe.', 404);
    if (current.rows[0].voided_at) httpError('Este tiquete ya está anulado.', 409);
    const lines = await db.query(
      `SELECT l.id,
              l.kilos::text AS kilos,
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
       WHERE l.sale_id = $1 AND l.client_id = $2`,
      [id, clientId]
    );
    const pending = lines.rows.flatMap((line) => {
      const left = Math.max((cents(line.kilos) || 0) - (cents(line.returned_kg) || 0), 0);
      return left > 0 ? [{ saleLineId: line.id, kilos: fromCents(left) }] : [];
    });
    if (pending.length) {
      await returnSoldFruit(db, {
        clientId,
        userId,
        saleId: id,
        lines: pending,
        note: 'Devolución total',
      });
    }
    await db.query(
      `UPDATE fruit_sales
       SET voided_at = now()
       WHERE id = $1 AND client_id = $2`,
      [id, clientId]
    );
    return readSale(db, clientId, id);
  });
}

module.exports = {
  listSales,
  listReadyPicks,
  getReadyPick,
  createSale,
  getSale,
  updateSalePayment,
  voidSale,
  returnSale,
  returnEntireSale,
};
