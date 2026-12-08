const { pool } = require('../db');
const { excludeDiscardStock } = require('./fruit-discard');

function costaRicaToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
}

function monthBounds(year, month) {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  return {
    from: `${year}-${mm}-01`,
    to: `${year}-${mm}-${String(last).padStart(2, '0')}`,
  };
}

function periodAround(today) {
  const [year, month] = today.split('-').map(Number);
  const current = monthBounds(year, month);
  const previousDate = new Date(Date.UTC(year, month - 2, 1));
  const previous = monthBounds(previousDate.getUTCFullYear(), previousDate.getUTCMonth() + 1);
  const label = new Intl.DateTimeFormat('es-CR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Costa_Rica',
  }).format(new Date(`${today}T12:00:00Z`));
  return { today, label, current, previous };
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function int(value) {
  const n = Number(value);
  return Number.isInteger(n) ? n : 0;
}

async function receptionTotals(clientId, from, to) {
  const res = await pool.query(
    `SELECT COUNT(*)::int AS lots,
            COALESCE(SUM(received_kg), 0)::text AS kg,
            COALESCE(SUM(waste_kg), 0)::text AS waste_kg,
            COALESCE(SUM(box_count), 0)::int AS boxes
     FROM fruit_lots
     WHERE client_id = $1
       AND voided_at IS NULL
       AND received_at IS NOT NULL
       AND received_on >= $2::date
       AND received_on <= $3::date`,
    [clientId, from, to]
  );
  const row = res.rows[0];
  return { lots: int(row.lots), kg: num(row.kg), waste_kg: num(row.waste_kg), boxes: int(row.boxes) };
}

async function selectionTotals(clientId, from, to) {
  const res = await pool.query(
    `SELECT COUNT(*)::int AS receipts,
            COALESCE(SUM(total_kilos), 0)::text AS kg,
            COALESCE(SUM(COALESCE(amount_payable, total)), 0)::text AS amount
     FROM fruit_selection_receipts
     WHERE client_id = $1
       AND voided_at IS NULL
       AND (created_at AT TIME ZONE 'America/Costa_Rica')::date >= $2::date
       AND (created_at AT TIME ZONE 'America/Costa_Rica')::date <= $3::date`,
    [clientId, from, to]
  );
  const row = res.rows[0];
  return { receipts: int(row.receipts), kg: num(row.kg), amount: num(row.amount) };
}

async function pickTotals(clientId, from, to) {
  const res = await pool.query(
    `SELECT COUNT(*)::int AS lists,
            COALESCE(SUM(
              CASE WHEN pack.kg IS NOT NULL THEN pack.kg ELSE COALESCE(line.kg, 0) END
            ), 0)::text AS kg
     FROM fruit_pick_lists p
     LEFT JOIN LATERAL (
       SELECT SUM(net_kg) AS kg
       FROM fruit_pick_list_packs pk
       WHERE pk.pick_list_id = p.id
         AND pk.client_id = p.client_id
     ) pack ON true
     LEFT JOIN LATERAL (
       SELECT SUM(net_kg) AS kg
       FROM fruit_pick_list_lines ln
       WHERE ln.pick_list_id = p.id
         AND ln.client_id = p.client_id
     ) line ON true
     WHERE p.client_id = $1
       AND p.status <> 'voided'
       AND (p.created_at AT TIME ZONE 'America/Costa_Rica')::date >= $2::date
       AND (p.created_at AT TIME ZONE 'America/Costa_Rica')::date <= $3::date`,
    [clientId, from, to]
  );
  const row = res.rows[0];
  return { lists: int(row.lists), kg: num(row.kg) };
}

async function getHomeDashboard({ clientId }) {
  const period = periodAround(costaRicaToday());
  const { current, previous } = period;

  const directory = await pool.query(
    `SELECT
       (SELECT COUNT(*)::int FROM associates WHERE client_id = $1 AND is_active = true) AS associates,
       (SELECT COUNT(*)::int FROM customers WHERE client_id = $1 AND is_active = true) AS customers`,
    [clientId]
  );
  const reception = await receptionTotals(clientId, current.from, current.to);
  const previousReception = await receptionTotals(clientId, previous.from, previous.to);
  const selection = await selectionTotals(clientId, current.from, current.to);
  const previousSelection = await selectionTotals(clientId, previous.from, previous.to);
  const picks = await pickTotals(clientId, current.from, current.to);
  const previousPicks = await pickTotals(clientId, previous.from, previous.to);

  const pending = await pool.query(
    `SELECT COUNT(*)::int AS n
     FROM fruit_lots l
     JOIN fruit_types t ON t.id = l.fruit_type_id AND t.client_id = l.client_id
     WHERE l.client_id = $1
       AND l.voided_at IS NULL
       AND l.received_at IS NOT NULL
       AND t.storage_mode = 'calibers'
       AND NOT EXISTS (
         SELECT 1
         FROM fruit_selection_receipts r
         WHERE r.lot_id = l.id
           AND r.client_id = l.client_id
           AND r.voided_at IS NULL
       )`,
    [clientId]
  );
  const guides = await pool.query(
    `SELECT COUNT(*)::int AS n
     FROM transport_guides
     WHERE client_id = $1
       AND voided_at IS NULL
       AND departure_on >= $2::date
       AND departure_on <= $3::date`,
    [clientId, current.from, current.to]
  );
  const stock = await pool.query(
    `SELECT COALESCE(SUM(kilos), 0)::text AS kg
     FROM fruit_stock_lines
     WHERE client_id = $1
       AND location_kind IN ('chamber', 'boxes')
       AND ${excludeDiscardStock('fruit_stock_lines')}`,
    [clientId]
  );
  const daily = await pool.query(
    `SELECT received_on::text AS date, COALESCE(SUM(received_kg), 0)::text AS kg
     FROM fruit_lots
     WHERE client_id = $1
       AND voided_at IS NULL
       AND received_at IS NOT NULL
       AND received_on >= $2::date
       AND received_on <= $3::date
     GROUP BY received_on
     ORDER BY received_on`,
    [clientId, current.from, current.to]
  );
  const fruits = await pool.query(
    `SELECT t.name, COUNT(*)::int AS lots, COALESCE(SUM(l.received_kg), 0)::text AS kg
     FROM fruit_lots l
     JOIN fruit_types t ON t.id = l.fruit_type_id AND t.client_id = l.client_id
     WHERE l.client_id = $1
       AND l.voided_at IS NULL
       AND l.received_at IS NOT NULL
       AND l.received_on >= $2::date
       AND l.received_on <= $3::date
     GROUP BY t.name
     ORDER BY SUM(l.received_kg) DESC`,
    [clientId, current.from, current.to]
  );
  const calibers = await pool.query(
    `SELECT ln.caliber_name AS name,
            COALESCE(SUM(ln.kilos), 0)::text AS kg,
            COALESCE(SUM(ln.line_total), 0)::text AS amount
     FROM fruit_selection_receipt_lines ln
     JOIN fruit_selection_receipts r ON r.id = ln.receipt_id AND r.client_id = ln.client_id
     WHERE ln.client_id = $1
       AND r.voided_at IS NULL
       AND (r.created_at AT TIME ZONE 'America/Costa_Rica')::date >= $2::date
       AND (r.created_at AT TIME ZONE 'America/Costa_Rica')::date <= $3::date
     GROUP BY ln.caliber_name
     ORDER BY SUM(ln.kilos) DESC`,
    [clientId, current.from, current.to]
  );
  const stockByCaliber = await pool.query(
    `SELECT COALESCE(c.name, 'Sin clasificar') AS name, COALESCE(SUM(s.kilos), 0)::text AS kg
     FROM fruit_stock_lines s
     LEFT JOIN calibers c ON c.id = s.caliber_id AND c.client_id = s.client_id
     WHERE s.client_id = $1
       AND s.location_kind IN ('chamber', 'boxes')
       AND ${excludeDiscardStock('s')}
     GROUP BY 1
     ORDER BY SUM(s.kilos) DESC`,
    [clientId]
  );
  const associates = await pool.query(
    `SELECT a.id,
            COALESCE(NULLIF(btrim(a.full_name), ''), NULLIF(btrim(a.legal_name), ''), 'Asociado') AS name,
            COUNT(*)::int AS lots,
            COALESCE(SUM(l.received_kg), 0)::text AS kg
     FROM fruit_lots l
     JOIN associates a ON a.id = l.associate_id AND a.client_id = l.client_id
     WHERE l.client_id = $1
       AND l.voided_at IS NULL
       AND l.received_at IS NOT NULL
       AND l.received_on >= $2::date
       AND l.received_on <= $3::date
     GROUP BY a.id, 2
     ORDER BY SUM(l.received_kg) DESC
     LIMIT 5`,
    [clientId, current.from, current.to]
  );
  const customers = await pool.query(
    `SELECT p.customer_id AS id,
            MAX(p.customer_name) AS name,
            COUNT(*)::int AS lists,
            COALESCE(SUM(
              CASE WHEN pack.kg IS NOT NULL THEN pack.kg ELSE COALESCE(line.kg, 0) END
            ), 0)::text AS kg
     FROM fruit_pick_lists p
     LEFT JOIN LATERAL (
       SELECT SUM(net_kg) AS kg
       FROM fruit_pick_list_packs pk
       WHERE pk.pick_list_id = p.id AND pk.client_id = p.client_id
     ) pack ON true
     LEFT JOIN LATERAL (
       SELECT SUM(net_kg) AS kg
       FROM fruit_pick_list_lines ln
       WHERE ln.pick_list_id = p.id AND ln.client_id = p.client_id
     ) line ON true
     WHERE p.client_id = $1
       AND p.status <> 'voided'
       AND (p.created_at AT TIME ZONE 'America/Costa_Rica')::date >= $2::date
       AND (p.created_at AT TIME ZONE 'America/Costa_Rica')::date <= $3::date
     GROUP BY p.customer_id
     ORDER BY SUM(CASE WHEN pack.kg IS NOT NULL THEN pack.kg ELSE COALESCE(line.kg, 0) END) DESC
     LIMIT 5`,
    [clientId, current.from, current.to]
  );

  return {
    period: { label: period.label, from: current.from, to: current.to, today: period.today },
    previous: previous,
    reception,
    previous_reception: previousReception,
    selection,
    previous_selection: previousSelection,
    picks,
    previous_picks: previousPicks,
    pending_classification: int(pending.rows[0].n),
    guides: int(guides.rows[0].n),
    stock_kg: num(stock.rows[0].kg),
    associates: int(directory.rows[0].associates),
    customers: int(directory.rows[0].customers),
    daily: daily.rows.map((row) => ({ date: row.date, kg: num(row.kg) })),
    fruits: fruits.rows.map((row) => ({ name: row.name, lots: int(row.lots), kg: num(row.kg) })),
    calibers: calibers.rows.map((row) => ({ name: row.name, kg: num(row.kg), amount: num(row.amount) })),
    stock_by_caliber: stockByCaliber.rows.map((row) => ({ name: row.name, kg: num(row.kg) })),
    associates_top: associates.rows.map((row) => ({ id: row.id, name: row.name, lots: int(row.lots), kg: num(row.kg) })),
    customers_top: customers.rows.map((row) => ({ id: row.id, name: row.name, lists: int(row.lists), kg: num(row.kg) })),
  };
}

module.exports = { getHomeDashboard };
