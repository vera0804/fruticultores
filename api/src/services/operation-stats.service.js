'use strict';

const { withTenantTransaction } = require('../db/tenantTxn');
const { excludeDiscardStock } = require('./fruit-discard');
const { paymentMethodLabel } = require('./fruit-sale-math');
const {
  bucketFor,
  mermaResult,
  presetRange,
  previousCalendarMonth,
  previousRange,
  round2,
} = require('./operation-stats-math');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VIEWS = new Set(['board', 'fruit', 'merma', 'associates', 'sales', 'money', 'avocado']);
const BUCKETS = new Set(['day', 'week', 'month']);
const ASSOCIATE_NAME = `CASE WHEN a.person_type = 'juridico' THEN a.legal_name ELSE a.full_name END`;

function httpError(message, status) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function num(value) {
  const number = Number(value);
  return Number.isFinite(number) ? round2(number) : 0;
}

function moneyFromCents(value) {
  return round2(Number(value || 0) / 100);
}

function fruitClause(column, fruitId, params) {
  if (!fruitId) return '';
  params.push(fruitId);
  return ` AND ${column} = $${params.length}::uuid`;
}

async function today(db) {
  const row = await db.query(
    `SELECT (now() AT TIME ZONE 'America/Costa_Rica')::date::text AS today`
  );
  return row.rows[0].today;
}

async function resolveRange(db, query) {
  const current = await today(db);
  const preset = String(query.preset || 'week');
  let from = String(query.from || '').slice(0, 10);
  let to = String(query.to || '').slice(0, 10);
  if (preset === 'harvest') {
    const periodId = String(query.periodId || query.period_id || '');
    if (!UUID_RE.test(periodId)) httpError('Seleccione el periodo de cosecha.', 400);
    const period = await db.query(
      `SELECT starts_on::text AS starts_on, ends_on::text AS ends_on
       FROM harvest_estimate_periods
       WHERE id = $1 AND client_id = $2`,
      [periodId, query.clientId]
    );
    if (!period.rows[0]) httpError('Ese periodo de cosecha no existe.', 404);
    from = period.rows[0].starts_on;
    to = period.rows[0].ends_on;
  } else if (preset === 'range') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      httpError('Indique el rango de fechas.', 400);
    }
  } else {
    const span = presetRange(preset === 'month' ? 'month' : 'week', current);
    from = span.from;
    to = span.to;
  }
  if (from > to) httpError('La fecha inicial no puede ser posterior a la final.', 400);
  const fruitId = String(query.fruitTypeId || query.fruit_type_id || '');
  if (fruitId && !UUID_RE.test(fruitId)) httpError('La fruta no es válida.', 400);
  const bucket = BUCKETS.has(query.bucket) ? query.bucket : bucketFor(from, to);
  return {
    from,
    to,
    previous: preset === 'month' ? previousCalendarMonth(from) : previousRange(from, to),
    preset: preset === 'month' || preset === 'range' || preset === 'harvest' ? preset : 'week',
    bucket,
    fruitId: fruitId || null,
    today: current,
  };
}

async function meta(db, clientId) {
  const fruits = await db.query(
    `SELECT id, name
     FROM fruit_types
     WHERE client_id = $1 AND is_active = true
     ORDER BY is_system DESC, lower(name)`,
    [clientId]
  );
  const periods = await db.query(
    `SELECT id,
            COALESCE(NULLIF(btrim(name), ''), '') AS name,
            starts_on::text AS starts_on,
            ends_on::text AS ends_on
     FROM harvest_estimate_periods
     WHERE client_id = $1
     ORDER BY starts_on DESC
     LIMIT 24`,
    [clientId]
  );
  return {
    fruitTypes: fruits.rows,
    harvestPeriods: periods.rows.map((row) => ({
      ...row,
      label: row.name || `${row.starts_on} a ${row.ends_on}`,
    })),
  };
}

async function receivedKg(db, clientId, from, to, fruitId) {
  const params = [clientId, from, to];
  const fruit = fruitClause('l.fruit_type_id', fruitId, params);
  const row = await db.query(
    `SELECT COALESCE(SUM(l.received_kg), 0)::text AS kg, COUNT(*)::int AS lots
     FROM fruit_lots l
     WHERE l.client_id = $1
       AND l.voided_at IS NULL
       AND l.received_at IS NOT NULL
       AND l.received_on >= $2::date
       AND l.received_on <= $3::date
       ${fruit}`,
    params
  );
  return { kg: num(row.rows[0].kg), lots: row.rows[0].lots };
}

async function stockKg(db, clientId, fruitId, classified) {
  const params = [clientId];
  const fruit = fruitClause('l.fruit_type_id', fruitId, params);
  const caliber = classified ? 's.caliber_id IS NOT NULL' : 's.caliber_id IS NULL';
  const row = await db.query(
    `SELECT COALESCE(SUM(s.kilos), 0)::text AS kg
     FROM fruit_stock_lines s
     JOIN fruit_lots l ON l.id = s.lot_id AND l.client_id = s.client_id
     WHERE s.client_id = $1
       AND l.voided_at IS NULL
       AND s.location_kind IN ('chamber', 'boxes')
       AND ${excludeDiscardStock('s')}
       AND ${caliber}
       ${fruit}`,
    params
  );
  return num(row.rows[0].kg);
}

async function readyWithoutSale(db, clientId, fruitId) {
  const params = [clientId];
  if (fruitId) params.push(fruitId);
  const row = await db.query(
    `SELECT COUNT(*)::int AS picks
     FROM fruit_pick_lists p
     WHERE p.client_id = $1
       AND p.status = 'ready'
       AND NOT EXISTS (
         SELECT 1 FROM fruit_sales s
         WHERE s.client_id = p.client_id
           AND s.pick_list_id = p.id
           AND s.voided_at IS NULL
       )
       ${fruitId ? `AND EXISTS (
         SELECT 1
         FROM fruit_pick_list_lines pl
         JOIN fruit_lots l ON l.id = pl.lot_id AND l.client_id = pl.client_id
         WHERE pl.pick_list_id = p.id AND pl.client_id = p.client_id
           AND l.fruit_type_id = $${params.length}::uuid
       )` : ''}`,
    params
  );
  return row.rows[0].picks;
}

async function sold(db, clientId, from, to, fruitId) {
  const params = [clientId, from, to];
  const fruit = fruitId ? fruitClause('l.fruit_type_id', fruitId, params) : '';
  const headers = await db.query(
    `SELECT COUNT(*)::int AS sales,
            COALESCE(SUM(s.subtotal_cents), 0)::text AS subtotal_cents,
            COALESCE(SUM(s.iva_cents), 0)::text AS iva_cents,
            COALESCE(SUM(s.total_cents), 0)::text AS total_cents
     FROM fruit_sales s
     WHERE s.client_id = $1
       AND s.voided_at IS NULL
       AND (s.created_at AT TIME ZONE 'America/Costa_Rica')::date >= $2::date
       AND (s.created_at AT TIME ZONE 'America/Costa_Rica')::date <= $3::date
       ${fruitId ? `AND EXISTS (
         SELECT 1
         FROM fruit_sale_lines sl
         LEFT JOIN fruit_pick_list_lines one_line
           ON one_line.id = sl.pick_line_id AND one_line.client_id = sl.client_id
         LEFT JOIN fruit_pick_list_lines pack_line
           ON pack_line.pack_id = sl.pack_id AND pack_line.client_id = sl.client_id
         JOIN fruit_lots l
           ON l.client_id = sl.client_id
          AND l.id = COALESCE(one_line.lot_id, pack_line.lot_id)
         WHERE sl.sale_id = s.id AND sl.client_id = s.client_id
           ${fruit}
       )` : ''}`,
    params
  );
  const kilos = await db.query(
    `SELECT COALESCE(SUM(public.fruit_sale_line_billable_kg(sl.client_id, sl.id)), 0)::text AS kg
     FROM fruit_sale_lines sl
     JOIN fruit_sales s ON s.id = sl.sale_id AND s.client_id = sl.client_id
     WHERE sl.client_id = $1
       AND s.voided_at IS NULL
       AND (s.created_at AT TIME ZONE 'America/Costa_Rica')::date >= $2::date
       AND (s.created_at AT TIME ZONE 'America/Costa_Rica')::date <= $3::date
       ${fruitId ? `AND EXISTS (
         SELECT 1
         FROM fruit_sale_lines sl2
         LEFT JOIN fruit_pick_list_lines one_line
           ON one_line.id = sl2.pick_line_id AND one_line.client_id = sl2.client_id
         LEFT JOIN fruit_pick_list_lines pack_line
           ON pack_line.pack_id = sl2.pack_id AND pack_line.client_id = sl2.client_id
         JOIN fruit_lots l
           ON l.client_id = sl2.client_id
          AND l.id = COALESCE(one_line.lot_id, pack_line.lot_id)
         WHERE sl2.id = sl.id AND sl2.client_id = sl.client_id
           ${fruit}
       )` : ''}`,
    params
  );
  const row = headers.rows[0];
  return {
    sales: row.sales,
    kg: num(kilos.rows[0].kg),
    subtotal: moneyFromCents(row.subtotal_cents),
    iva: moneyFromCents(row.iva_cents),
    total: moneyFromCents(row.total_cents),
  };
}

async function attention(db, clientId, fruitId, todayIso) {
  const items = [];
  const lotParams = [clientId, todayIso];
  const fruit = fruitClause('l.fruit_type_id', fruitId, lotParams);
  const oldLots = await db.query(
    `SELECT l.lot_number,
            l.received_on::text AS received_on,
            ${ASSOCIATE_NAME} AS associate_name
     FROM fruit_lots l
     JOIN associates a ON a.id = l.associate_id AND a.client_id = l.client_id
     WHERE l.client_id = $1
       AND l.voided_at IS NULL
       AND l.received_at IS NOT NULL
       AND l.received_on <= $2::date - 2
       AND NOT EXISTS (
         SELECT 1 FROM fruit_selection_receipts r
         WHERE r.lot_id = l.id AND r.client_id = l.client_id AND r.voided_at IS NULL
       )
       ${fruit}
     ORDER BY l.received_on
     LIMIT 3`,
    lotParams
  );
  oldLots.rows.forEach((row) => {
    items.push({
      kind: 'recepcion',
      title: `Recepción sin clasificar · ${row.lot_number}`,
      detail: `${row.associate_name} · ${row.received_on}`,
    });
  });

  const quiet = await db.query(
    `SELECT l.lot_number,
            l.received_on::text AS received_on,
            c.name AS caliber_name,
            COALESCE(SUM(s.kilos), 0)::text AS kg
     FROM fruit_stock_lines s
     JOIN fruit_lots l ON l.id = s.lot_id AND l.client_id = s.client_id
     JOIN calibers c ON c.id = s.caliber_id AND c.client_id = s.client_id
     WHERE s.client_id = $1
       AND l.voided_at IS NULL
       AND s.location_kind = 'chamber'
       AND s.caliber_id IS NOT NULL
       AND l.received_on <= $2::date - 7
       ${fruit}
     GROUP BY l.lot_number, l.received_on, c.name
     ORDER BY l.received_on
     LIMIT 3`,
    lotParams
  );
  quiet.rows.forEach((row) => {
    items.push({
      kind: 'existencia',
      title: `Fruta quieta en cámara · ${row.lot_number}`,
      detail: `${row.caliber_name} · ${num(row.kg)} kg · recibida ${row.received_on}`,
    });
  });

  const noGuide = await db.query(
    `SELECT p.pick_number, p.customer_name
     FROM fruit_pick_lists p
     WHERE p.client_id = $1
       AND p.status = 'ready'
       AND NOT EXISTS (
         SELECT 1
         FROM transport_guide_lines gl
         JOIN transport_guides g ON g.id = gl.guide_id AND g.client_id = gl.client_id
         WHERE gl.pick_list_id = p.id AND gl.client_id = p.client_id AND g.voided_at IS NULL
       )
     ORDER BY p.created_at DESC
     LIMIT 3`,
    [clientId]
  );
  noGuide.rows.forEach((row) => {
    items.push({
      kind: 'guia',
      title: `Alistado sin guía · ${row.pick_number}`,
      detail: row.customer_name,
    });
  });

  const hacienda = await db.query(
    `SELECT s.sale_number, d.fiscal_status, d.document_type
     FROM fe_documents d
     JOIN fruit_sales s ON s.id = d.source_id AND s.client_id = d.client_id
     WHERE d.client_id = $1
       AND d.source_kind = 'fruit_sale'
       AND d.document_type IN ('01', '04')
       AND d.fiscal_status IN ('queued', 'sent', 'error', 'rejected')
       AND s.voided_at IS NULL
     ORDER BY d.created_at DESC
     LIMIT 3`,
    [clientId]
  );
  const fiscal = { queued: 'en cola', sent: 'enviado', error: 'con error', rejected: 'rechazado' };
  hacienda.rows.forEach((row) => {
    items.push({
      kind: 'hacienda',
      title: `Hacienda ${fiscal[row.fiscal_status] || row.fiscal_status} · ${row.sale_number}`,
      detail: row.document_type === '01' ? 'Factura' : 'Tiquete de Hacienda',
    });
  });

  const unpaid = await db.query(
    `SELECT s.sale_number,
            s.customer_name,
            s.total_cents::text AS total_cents,
            to_char(s.created_at AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD') AS issued_on
     FROM fruit_sales s
     WHERE s.client_id = $1
       AND s.voided_at IS NULL
       AND s.payment_status = 'pendiente'
     ORDER BY s.created_at
     LIMIT 3`,
    [clientId]
  );
  unpaid.rows.forEach((row) => {
    items.push({
      kind: 'cobro',
      title: `Venta sin cobrar · ${row.sale_number}`,
      detail: `${row.customer_name} · ${moneyFromCents(row.total_cents)} · ${row.issued_on}`,
    });
  });

  const affiliation = await db.query(
    `SELECT ${ASSOCIATE_NAME} AS associate_name,
            (acc.original_amount - COALESCE(SUM(m.amount), 0))::text AS balance
     FROM associate_affiliation_accounts acc
     JOIN associates a ON a.id = acc.associate_id AND a.client_id = acc.client_id
     LEFT JOIN associate_affiliation_movements m
       ON m.account_id = acc.id AND m.client_id = acc.client_id
     WHERE acc.client_id = $1
     GROUP BY a.person_type, a.legal_name, a.full_name, acc.original_amount
     HAVING acc.original_amount - COALESCE(SUM(m.amount), 0) > 0
     ORDER BY acc.original_amount - COALESCE(SUM(m.amount), 0) DESC
     LIMIT 3`,
    [clientId]
  );
  affiliation.rows.forEach((row) => {
    items.push({
      kind: 'afiliacion',
      title: `Afiliación con saldo · ${row.associate_name}`,
      detail: `${num(row.balance)}`,
    });
  });
  return items.slice(0, 10);
}

async function series(db, clientId, range) {
  const bucket = range.bucket;
  const params = [clientId, range.from, range.to];
  const fruit = fruitClause('l.fruit_type_id', range.fruitId, params);
  const received = await db.query(
    `SELECT to_char(date_trunc('${bucket}', l.received_on)::date, 'YYYY-MM-DD') AS bucket,
            COALESCE(SUM(l.received_kg), 0)::text AS kg
     FROM fruit_lots l
     WHERE l.client_id = $1
       AND l.voided_at IS NULL
       AND l.received_at IS NOT NULL
       AND l.received_on >= $2::date
       AND l.received_on <= $3::date
       ${fruit}
     GROUP BY 1
     ORDER BY 1`,
    params
  );
  const soldRows = await db.query(
    `SELECT to_char(date_trunc('${bucket}', (s.created_at AT TIME ZONE 'America/Costa_Rica')::date)::date, 'YYYY-MM-DD') AS bucket,
            COALESCE(SUM(public.fruit_sale_line_billable_kg(sl.client_id, sl.id)), 0)::text AS kg
     FROM fruit_sale_lines sl
     JOIN fruit_sales s ON s.id = sl.sale_id AND s.client_id = sl.client_id
     WHERE sl.client_id = $1
       AND s.voided_at IS NULL
       AND (s.created_at AT TIME ZONE 'America/Costa_Rica')::date >= $2::date
       AND (s.created_at AT TIME ZONE 'America/Costa_Rica')::date <= $3::date
       ${range.fruitId ? `AND EXISTS (
         SELECT 1
         FROM fruit_sale_lines sl2
         LEFT JOIN fruit_pick_list_lines one_line
           ON one_line.id = sl2.pick_line_id AND one_line.client_id = sl2.client_id
         LEFT JOIN fruit_pick_list_lines pack_line
           ON pack_line.pack_id = sl2.pack_id AND pack_line.client_id = sl2.client_id
         JOIN fruit_lots l
           ON l.client_id = sl2.client_id
          AND l.id = COALESCE(one_line.lot_id, pack_line.lot_id)
         WHERE sl2.id = sl.id AND sl2.client_id = sl.client_id
           ${fruit}
       )` : ''}
     GROUP BY 1
     ORDER BY 1`,
    params
  );
  const receivedMap = new Map(received.rows.map((row) => [row.bucket, num(row.kg)]));
  const soldMap = new Map(soldRows.rows.map((row) => [row.bucket, num(row.kg)]));
  const keys = [...new Set([...receivedMap.keys(), ...soldMap.keys()])].sort();
  return keys.map((key) => ({
    bucket: key,
    receivedKg: receivedMap.get(key) || 0,
    soldKg: soldMap.get(key) || 0,
  }));
}

async function lotMerma(db, clientId, range) {
  const params = [clientId, range.from, range.to];
  const fruit = fruitClause('l.fruit_type_id', range.fruitId, params);
  const rows = await db.query(
    `WITH ready_lines AS (
       SELECT pl.lot_id, pl.pack_id, pl.book_kg, pl.shrink_kg, pl.box_count, p.box_shrink_kg
       FROM fruit_pick_list_lines pl
       JOIN fruit_pick_lists p ON p.id = pl.pick_list_id AND p.client_id = pl.client_id
       WHERE pl.client_id = $1 AND p.status = 'ready'
     ),
     summed AS (
       SELECT rl.lot_id,
              COALESCE(SUM(rl.shrink_kg), 0) AS pick_kg,
              COALESCE(SUM(
                CASE
                  WHEN rl.pack_id IS NULL THEN round(rl.box_count * COALESCE(rl.box_shrink_kg, 0), 2)
                  WHEN pk.book_kg > 0 THEN round(pk.box_count * COALESCE(rl.box_shrink_kg, 0) * rl.book_kg / pk.book_kg, 2)
                  ELSE 0
                END
              ), 0) AS customer_kg
       FROM ready_lines rl
       LEFT JOIN fruit_pick_list_packs pk
         ON pk.id = rl.pack_id AND pk.client_id = $1
       GROUP BY rl.lot_id
     ),
     counted AS (
       SELECT a.lot_id, COALESCE(SUM(a.kilos), 0) AS count_kg
       FROM fruit_inventory_count_adjustments a
       JOIN fruit_inventory_counts c
         ON c.id = a.count_id AND c.client_id = a.client_id
       WHERE a.client_id = $1
         AND c.status = 'closed'
         AND a.effect = 'shrink'
         AND a.shortage_cause = 'shrink'
       GROUP BY a.lot_id
     ),
     selection AS (
       SELECT r.lot_id,
              GREATEST(
                CASE
                  WHEN EXISTS (
                    SELECT 1
                    FROM fruit_selection_receipt_lines rl
                    WHERE rl.receipt_id = r.id
                      AND rl.client_id = r.client_id
                      AND rl.gross_kg IS NOT NULL
                  )
                  THEN l.received_kg + COALESCE(l.waste_kg, 0) - COALESCE((
                    SELECT SUM(rl.gross_kg - rl.tare_kg)
                    FROM fruit_selection_receipt_lines rl
                    WHERE rl.receipt_id = r.id
                      AND rl.client_id = r.client_id
                      AND rl.gross_kg IS NOT NULL
                  ), 0)
                  ELSE 0
                END,
                0
              ) AS selection_kg
       FROM fruit_selection_receipts r
       JOIN fruit_lots l ON l.id = r.lot_id AND l.client_id = r.client_id
       WHERE r.client_id = $1
         AND r.voided_at IS NULL
     )
     SELECT l.lot_number,
            l.received_on::text AS received_on,
            ${ASSOCIATE_NAME} AS associate_name,
            t.name AS fruit_name,
            l.waste_kg::text AS reception_kg,
            (COALESCE(s.pick_kg, 0) + COALESCE(n.count_kg, 0) + COALESCE(sel.selection_kg, 0))::text AS real_kg,
            COALESCE(s.customer_kg, 0)::text AS customer_kg,
            NOT EXISTS (
              SELECT 1
              FROM fruit_stock_lines st
              WHERE st.lot_id = l.id
                AND st.client_id = l.client_id
                AND st.location_kind IN ('chamber', 'boxes')
                AND st.kilos > 0
            ) AS complete
     FROM fruit_lots l
     JOIN associates a ON a.id = l.associate_id AND a.client_id = l.client_id
     JOIN fruit_types t ON t.id = l.fruit_type_id AND t.client_id = l.client_id
     LEFT JOIN summed s ON s.lot_id = l.id
     LEFT JOIN counted n ON n.lot_id = l.id
     LEFT JOIN selection sel ON sel.lot_id = l.id
     WHERE l.client_id = $1
       AND l.voided_at IS NULL
       AND l.received_at IS NOT NULL
       AND l.received_on >= $2::date
       AND l.received_on <= $3::date
       ${fruit}
     ORDER BY l.received_on DESC, l.lot_number`,
    params
  );
  return rows.rows.map((row) => {
    const reception = num(row.reception_kg);
    const real = num(row.real_kg);
    const customer = num(row.customer_kg);
    const complete = row.complete === true;
    return {
      lotNumber: row.lot_number,
      receivedOn: row.received_on,
      associateName: row.associate_name,
      fruitName: row.fruit_name,
      receptionKg: reception,
      realKg: real,
      customerKg: customer,
      resultKg: mermaResult(reception, real),
      complete,
    };
  });
}

async function mermaSummary(db, clientId, range) {
  const params = [clientId, range.from, range.to];
  const fruit = fruitClause('l.fruit_type_id', range.fruitId, params);
  const totals = await db.query(
    `WITH period_lots AS (
       SELECT l.id,
              l.waste_kg,
              NOT EXISTS (
                SELECT 1
                FROM fruit_stock_lines st
                WHERE st.lot_id = l.id
                  AND st.client_id = l.client_id
                  AND st.location_kind IN ('chamber', 'boxes')
                  AND st.kilos > 0
              ) AS complete
       FROM fruit_lots l
       WHERE l.client_id = $1
         AND l.voided_at IS NULL
         AND l.received_at IS NOT NULL
         AND l.received_on >= $2::date
         AND l.received_on <= $3::date
         ${fruit}
     )
     SELECT COUNT(*)::int AS lots,
            COUNT(*) FILTER (WHERE NOT complete)::int AS open_lots,
            COALESCE(SUM(period_lots.waste_kg), 0)::text AS expected_kg,
            COALESCE((
              SELECT SUM(pl.shrink_kg)
              FROM fruit_pick_list_lines pl
              JOIN fruit_pick_lists p ON p.id = pl.pick_list_id AND p.client_id = pl.client_id
              JOIN period_lots lot ON lot.id = pl.lot_id
              WHERE pl.client_id = $1 AND p.status = 'ready'
            ), 0)::text AS pick_kg,
            COALESCE((
              SELECT SUM(a.kilos)
              FROM fruit_inventory_count_adjustments a
              JOIN fruit_inventory_counts c ON c.id = a.count_id AND c.client_id = a.client_id
              JOIN period_lots lot ON lot.id = a.lot_id
              WHERE a.client_id = $1
                AND c.status = 'closed'
                AND a.effect = 'shrink'
                AND a.shortage_cause = 'shrink'
            ), 0)::text AS count_kg,
            COALESCE((
              SELECT SUM(a.kilos)
              FROM fruit_inventory_count_adjustments a
              JOIN fruit_inventory_counts c ON c.id = a.count_id AND c.client_id = a.client_id
              JOIN period_lots lot ON lot.id = a.lot_id
              WHERE a.client_id = $1
                AND c.status = 'closed'
                AND a.effect = 'shrink'
                AND a.shortage_cause = 'other'
            ), 0)::text AS other_kg,
            COALESCE((
              SELECT SUM(src.selection_kg)
              FROM (
                SELECT GREATEST(
                  CASE
                    WHEN EXISTS (
                      SELECT 1
                      FROM fruit_selection_receipt_lines rl
                      WHERE rl.receipt_id = r.id
                        AND rl.client_id = r.client_id
                        AND rl.gross_kg IS NOT NULL
                    )
                    THEN l2.received_kg + COALESCE(l2.waste_kg, 0) - COALESCE((
                      SELECT SUM(rl.gross_kg - rl.tare_kg)
                      FROM fruit_selection_receipt_lines rl
                      WHERE rl.receipt_id = r.id
                        AND rl.client_id = r.client_id
                        AND rl.gross_kg IS NOT NULL
                    ), 0)
                    ELSE 0
                  END,
                  0
                ) AS selection_kg
                FROM fruit_selection_receipts r
                JOIN fruit_lots l2 ON l2.id = r.lot_id AND l2.client_id = r.client_id
                JOIN period_lots lot ON lot.id = r.lot_id
                WHERE r.client_id = $1
                  AND r.voided_at IS NULL
              ) src
            ), 0)::text AS selection_kg
     FROM period_lots`,
    params
  );
  const row = totals.rows[0] || {};
  const expected = num(row.expected_kg);
  const pick = num(row.pick_kg);
  const counted = num(row.count_kg);
  const selection = num(row.selection_kg);
  const real = round2(pick + counted + selection);
  return {
    lots: row.lots || 0,
    openLots: row.open_lots || 0,
    expectedKg: expected,
    pickKg: pick,
    countKg: counted,
    selectionKg: selection,
    realKg: real,
    gapKg: mermaResult(expected, real),
    otherKg: num(row.other_kg),
  };
}

async function salidas(db, clientId, range) {
  const params = [clientId, range.from, range.to];
  const fruit = fruitClause('l.fruit_type_id', range.fruitId, params);
  const rows = await db.query(
    `SELECT p.pick_number,
            p.customer_name,
            pk.caliber_name,
            pk.box_count,
            pk.net_kg::text AS net_kg,
            pk.shrink_kg::text AS shrink_kg,
            round(pk.box_count * COALESCE(p.box_shrink_kg, 0), 2)::text AS customer_kg,
            to_char(COALESCE(p.approved_at, p.updated_at) AT TIME ZONE 'America/Costa_Rica', 'YYYY-MM-DD') AS issued_on
     FROM fruit_pick_list_packs pk
     JOIN fruit_pick_lists p ON p.id = pk.pick_list_id AND p.client_id = pk.client_id
     WHERE pk.client_id = $1
       AND p.status = 'ready'
       AND pk.box_count >= 1
       AND (COALESCE(p.approved_at, p.updated_at) AT TIME ZONE 'America/Costa_Rica')::date >= $2::date
       AND (COALESCE(p.approved_at, p.updated_at) AT TIME ZONE 'America/Costa_Rica')::date <= $3::date
       ${range.fruitId ? `AND EXISTS (
         SELECT 1
         FROM fruit_pick_list_lines pl
         JOIN fruit_lots l ON l.id = pl.lot_id AND l.client_id = pl.client_id
         WHERE pl.pack_id = pk.id AND pl.client_id = pk.client_id
           ${fruit}
       )` : ''}
     ORDER BY issued_on DESC, p.pick_number
     LIMIT 100`,
    params
  );
  return rows.rows.map((row) => ({
    pickNumber: row.pick_number,
    customerName: row.customer_name,
    caliberName: row.caliber_name,
    issuedOn: row.issued_on,
    boxes: row.box_count,
    netKg: num(row.net_kg),
    weighKg: num(row.shrink_kg),
    customerKg: num(row.customer_kg),
  }));
}

async function stockByCaliber(db, clientId, fruitId) {
  const params = [clientId];
  const fruit = fruitClause('l.fruit_type_id', fruitId, params);
  const rows = await db.query(
    `SELECT c.name AS caliber_name, COALESCE(SUM(s.kilos), 0)::text AS kg
     FROM fruit_stock_lines s
     JOIN fruit_lots l ON l.id = s.lot_id AND l.client_id = s.client_id
     JOIN calibers c ON c.id = s.caliber_id AND c.client_id = s.client_id
     WHERE s.client_id = $1
       AND l.voided_at IS NULL
       AND s.location_kind IN ('chamber', 'boxes')
       AND ${excludeDiscardStock('s')}
       AND s.caliber_id IS NOT NULL
       ${fruit}
     GROUP BY c.name
     ORDER BY SUM(s.kilos) DESC`,
    params
  );
  return rows.rows.map((row) => ({ caliberName: row.caliber_name, kg: num(row.kg) }));
}

async function associates(db, clientId, range) {
  const params = [clientId, range.from, range.to];
  const fruit = fruitClause('l.fruit_type_id', range.fruitId, params);
  const received = await db.query(
    `SELECT l.associate_id,
            ${ASSOCIATE_NAME} AS associate_name,
            COALESCE(SUM(l.received_kg), 0)::text AS kg
     FROM fruit_lots l
     JOIN associates a ON a.id = l.associate_id AND a.client_id = l.client_id
     WHERE l.client_id = $1
       AND l.voided_at IS NULL
       AND l.received_at IS NOT NULL
       AND l.received_on >= $2::date
       AND l.received_on <= $3::date
       ${fruit}
     GROUP BY l.associate_id, a.person_type, a.legal_name, a.full_name
     ORDER BY SUM(l.received_kg) DESC`,
    params
  );
  const settled = await db.query(
    `SELECT r.associate_id,
            ${ASSOCIATE_NAME} AS associate_name,
            COALESCE(SUM(COALESCE(r.amount_payable, r.total)), 0)::text AS payable,
            COALESCE(SUM(r.affiliation_withholding), 0)::text AS withholding,
            COALESCE(SUM(r.total), 0)::text AS total,
            COALESCE(SUM(r.total_kilos), 0)::text AS kg
     FROM fruit_selection_receipts r
     JOIN associates a ON a.id = r.associate_id AND a.client_id = r.client_id
     WHERE r.client_id = $1
       AND r.voided_at IS NULL
       AND (r.created_at AT TIME ZONE 'America/Costa_Rica')::date >= $2::date
       AND (r.created_at AT TIME ZONE 'America/Costa_Rica')::date <= $3::date
       ${fruit.replaceAll('l.fruit_type_id', 'r.fruit_type_id')}
     GROUP BY r.associate_id, a.person_type, a.legal_name, a.full_name`,
    params
  );
  const prices = await db.query(
    `SELECT rl.caliber_name,
            COALESCE(SUM(rl.kilos), 0)::text AS kg,
            CASE WHEN SUM(rl.kilos) > 0 THEN (SUM(rl.subtotal) / SUM(rl.kilos))::text ELSE '0' END AS price
     FROM fruit_selection_receipt_lines rl
     JOIN fruit_selection_receipts r ON r.id = rl.receipt_id AND r.client_id = rl.client_id
     WHERE rl.client_id = $1
       AND r.voided_at IS NULL
       AND (r.created_at AT TIME ZONE 'America/Costa_Rica')::date >= $2::date
       AND (r.created_at AT TIME ZONE 'America/Costa_Rica')::date <= $3::date
       ${fruit.replaceAll('l.fruit_type_id', 'r.fruit_type_id')}
     GROUP BY rl.caliber_name
     ORDER BY SUM(rl.kilos) DESC`,
    params
  );
  const byId = new Map();
  received.rows.forEach((row) => {
    byId.set(row.associate_id, {
      associateId: row.associate_id,
      associateName: row.associate_name,
      receivedKg: num(row.kg),
      payable: 0,
      withholding: 0,
      settledTotal: 0,
      settledKg: 0,
    });
  });
  settled.rows.forEach((row) => {
    const current = byId.get(row.associate_id) || {
      associateId: row.associate_id,
      associateName: row.associate_name,
      receivedKg: 0,
      payable: 0,
      withholding: 0,
      settledTotal: 0,
      settledKg: 0,
    };
    current.payable = num(row.payable);
    current.withholding = num(row.withholding);
    current.settledTotal = num(row.total);
    current.settledKg = num(row.kg);
    byId.set(row.associate_id, current);
  });
  return {
    associates: [...byId.values()].sort((a, b) => b.receivedKg - a.receivedKg || b.payable - a.payable),
    prices: prices.rows.map((row) => ({
      caliberName: row.caliber_name,
      kg: num(row.kg),
      pricePerKg: num(row.price),
    })),
  };
}

async function salesView(db, clientId, range) {
  const params = [clientId, range.from, range.to];
  const fruit = fruitClause('l.fruit_type_id', range.fruitId, params);
  const fruitExists = range.fruitId ? `AND EXISTS (
    SELECT 1
    FROM fruit_sale_lines sl
    LEFT JOIN fruit_pick_list_lines one_line
      ON one_line.id = sl.pick_line_id AND one_line.client_id = sl.client_id
    LEFT JOIN fruit_pick_list_lines pack_line
      ON pack_line.pack_id = sl.pack_id AND pack_line.client_id = sl.client_id
    JOIN fruit_lots l
      ON l.client_id = sl.client_id
     AND l.id = COALESCE(one_line.lot_id, pack_line.lot_id)
    WHERE sl.sale_id = s.id AND sl.client_id = s.client_id
      ${fruit}
  )` : '';
  const totals = await sold(db, clientId, range.from, range.to, range.fruitId);
  const collected = await db.query(
    `SELECT COALESCE(SUM(s.total_cents), 0)::text AS total_cents, COUNT(*)::int AS sales
     FROM fruit_sales s
     WHERE s.client_id = $1
       AND s.voided_at IS NULL
       AND s.payment_status = 'pagado'
       AND s.paid_on >= $2::date
       AND s.paid_on <= $3::date
       ${fruitExists}`,
    params
  );
  const pending = await db.query(
    `SELECT COALESCE(SUM(s.total_cents), 0)::text AS total_cents, COUNT(*)::int AS sales
     FROM fruit_sales s
     WHERE s.client_id = $1
       AND s.voided_at IS NULL
       AND s.payment_status = 'pendiente'
       AND (s.created_at AT TIME ZONE 'America/Costa_Rica')::date >= $2::date
       AND (s.created_at AT TIME ZONE 'America/Costa_Rica')::date <= $3::date
       ${fruitExists}`,
    params
  );
  const customers = await db.query(
    `SELECT s.customer_id,
            MAX(s.customer_name) AS customer_name,
            COALESCE(SUM(public.fruit_sale_line_billable_kg(sl.client_id, sl.id)), 0)::text AS kg,
            COALESCE(SUM(sl.amount_cents), 0)::text AS amount_cents
     FROM fruit_sale_lines sl
     JOIN fruit_sales s ON s.id = sl.sale_id AND s.client_id = sl.client_id
     WHERE sl.client_id = $1
       AND s.voided_at IS NULL
       AND (s.created_at AT TIME ZONE 'America/Costa_Rica')::date >= $2::date
       AND (s.created_at AT TIME ZONE 'America/Costa_Rica')::date <= $3::date
       ${range.fruitId ? `AND EXISTS (
         SELECT 1
         FROM fruit_sale_lines sl2
         LEFT JOIN fruit_pick_list_lines one_line
           ON one_line.id = sl2.pick_line_id AND one_line.client_id = sl2.client_id
         LEFT JOIN fruit_pick_list_lines pack_line
           ON pack_line.pack_id = sl2.pack_id AND pack_line.client_id = sl2.client_id
         JOIN fruit_lots l
           ON l.client_id = sl2.client_id
          AND l.id = COALESCE(one_line.lot_id, pack_line.lot_id)
         WHERE sl2.id = sl.id AND sl2.client_id = sl.client_id
           ${fruit}
       )` : ''}
     GROUP BY s.customer_id
     ORDER BY SUM(sl.amount_cents) DESC
     LIMIT 50`,
    params
  );
  const lines = await db.query(
    `SELECT s.sale_number,
            s.customer_name,
            s.payment_status,
            s.paid_on::text AS paid_on,
            s.payment_method,
            sl.description,
            public.fruit_sale_line_billable_kg(sl.client_id, sl.id)::text AS kilos,
            sl.price_per_kg::text AS price_per_kg,
            sl.amount_cents::text AS amount_cents,
            liq.price::text AS liquidation_price
     FROM fruit_sale_lines sl
     JOIN fruit_sales s ON s.id = sl.sale_id AND s.client_id = sl.client_id
     LEFT JOIN LATERAL (
       SELECT CASE WHEN SUM(pl.book_kg) > 0
              THEN SUM(pl.book_kg * rl.price_per_kg) / SUM(pl.book_kg)
              ELSE NULL END AS price
       FROM fruit_pick_list_lines pl
       JOIN fruit_selection_receipts r
         ON r.lot_id = pl.lot_id AND r.client_id = pl.client_id AND r.voided_at IS NULL
       JOIN fruit_selection_receipt_lines rl
         ON rl.receipt_id = r.id AND rl.client_id = r.client_id AND rl.caliber_id = pl.caliber_id
       WHERE pl.client_id = sl.client_id
         AND (
           (sl.pick_line_id IS NOT NULL AND pl.id = sl.pick_line_id)
           OR (sl.pack_id IS NOT NULL AND pl.pack_id = sl.pack_id)
         )
     ) liq ON true
     WHERE sl.client_id = $1
       AND s.voided_at IS NULL
       AND (s.created_at AT TIME ZONE 'America/Costa_Rica')::date >= $2::date
       AND (s.created_at AT TIME ZONE 'America/Costa_Rica')::date <= $3::date
       ${range.fruitId ? `AND EXISTS (
         SELECT 1
         FROM fruit_sale_lines sl2
         LEFT JOIN fruit_pick_list_lines one_line
           ON one_line.id = sl2.pick_line_id AND one_line.client_id = sl2.client_id
         LEFT JOIN fruit_pick_list_lines pack_line
           ON pack_line.pack_id = sl2.pack_id AND pack_line.client_id = sl2.client_id
         JOIN fruit_lots l
           ON l.client_id = sl2.client_id
          AND l.id = COALESCE(one_line.lot_id, pack_line.lot_id)
         WHERE sl2.id = sl.id AND sl2.client_id = sl.client_id
           ${fruit}
       )` : ''}
     ORDER BY s.created_at DESC, sl.sort_order
     LIMIT 100`,
    params
  );
  return {
    sold: totals,
    collected: { sales: collected.rows[0].sales, total: moneyFromCents(collected.rows[0].total_cents) },
    pending: { sales: pending.rows[0].sales, total: moneyFromCents(pending.rows[0].total_cents) },
    customers: customers.rows.map((row) => {
      const kg = num(row.kg);
      const amount = moneyFromCents(row.amount_cents);
      return {
        customerId: row.customer_id,
        customerName: row.customer_name,
        kg,
        amount,
        pricePerKg: kg > 0 ? round2(amount / kg) : 0,
      };
    }),
    lines: lines.rows.map((row) => {
      const kg = num(row.kilos);
      const salePrice = num(row.price_per_kg);
      const liquidation = row.liquidation_price == null ? null : num(row.liquidation_price);
      return {
        saleNumber: row.sale_number,
        customerName: row.customer_name,
        description: row.description,
        kg,
        salePrice,
        liquidationPrice: liquidation,
        spreadPerKg: liquidation == null ? null : round2(salePrice - liquidation),
        amount: moneyFromCents(row.amount_cents),
        paymentStatus: row.payment_status,
        paidOn: row.paid_on,
        paymentMethod: paymentMethodLabel(row.payment_method),
      };
    }),
  };
}

async function money(db, clientId, range) {
  const soldNow = await sold(db, clientId, range.from, range.to, null);
  const receipts = await db.query(
    `SELECT COALESCE(SUM(COALESCE(amount_payable, total)), 0)::text AS payable,
            COALESCE(SUM(affiliation_withholding), 0)::text AS withholding,
            COALESCE(SUM(total), 0)::text AS total
     FROM fruit_selection_receipts
     WHERE client_id = $1
       AND voided_at IS NULL
       AND (created_at AT TIME ZONE 'America/Costa_Rica')::date >= $2::date
       AND (created_at AT TIME ZONE 'America/Costa_Rica')::date <= $3::date`,
    [clientId, range.from, range.to]
  );
  const expenses = await db.query(
    `SELECT c.name AS category_name, COALESCE(SUM(e.amount_crc), 0)::text AS amount
     FROM association_expenses e
     JOIN expense_categories c ON c.id = e.category_id AND c.client_id = e.client_id
     WHERE e.client_id = $1
       AND e.is_active = true
       AND e.exp_date >= $2::date
       AND e.exp_date <= $3::date
     GROUP BY c.name
     ORDER BY SUM(e.amount_crc) DESC`,
    [clientId, range.from, range.to]
  );
  const payroll = await db.query(
    `SELECT COALESCE(SUM(COALESCE(ps.net_pay, ps.gross_total - ps.employee_ccss_amount)), 0)::text AS net_pay,
            COALESCE(SUM(ps.gross_total), 0)::text AS gross,
            COALESCE(SUM(ps.total_employer_liability - ps.gross_total), 0)::text AS employer,
            COALESCE(SUM(ps.total_employer_liability), 0)::text AS liability,
            COUNT(*)::int AS slips
     FROM payroll_slips ps
     JOIN workers w ON w.id = ps.worker_id AND w.client_id = ps.client_id
     WHERE ps.client_id = $1
       AND w.worker_type = 'fijo'
       AND ps.status <> 'cancelada'
       AND ps.period_to >= $2::date
       AND ps.period_to <= $3::date`,
    [clientId, range.from, range.to]
  );
  const hours = await db.query(
    `SELECT COALESCE(SUM(worked_minutes), 0)::text AS minutes,
            COALESCE(SUM(amount), 0)::text AS amount
     FROM (
       SELECT DISTINCT ON (d.worker_id, d.work_date)
              d.worked_minutes, d.amount, w.worker_type
       FROM attendance_days d
       JOIN attendance_imports i ON i.id = d.import_id AND i.client_id = d.client_id
       JOIN workers w ON w.id = d.worker_id AND w.client_id = d.client_id
       WHERE d.client_id = $1
         AND i.status = 'cerrado'
         AND d.status = 'completa'
         AND d.work_date >= $2::date
         AND d.work_date <= $3::date
       ORDER BY d.worker_id, d.work_date, i.closed_at DESC NULLS LAST, i.created_at DESC
     ) closed_days`,
    [clientId, range.from, range.to]
  );
  const occasionalPay = await db.query(
    `SELECT COALESCE(SUM(amount), 0)::text AS amount
     FROM (
       SELECT DISTINCT ON (d.worker_id, d.work_date) d.amount
       FROM attendance_days d
       JOIN attendance_imports i ON i.id = d.import_id AND i.client_id = d.client_id
       JOIN workers w ON w.id = d.worker_id AND w.client_id = d.client_id
       WHERE d.client_id = $1
         AND i.status = 'cerrado'
         AND d.status = 'completa'
         AND w.worker_type = 'ocasional'
         AND d.work_date >= $2::date
         AND d.work_date <= $3::date
       ORDER BY d.worker_id, d.work_date, i.closed_at DESC NULLS LAST, i.created_at DESC
     ) closed_days`,
    [clientId, range.from, range.to]
  );
  const aguinaldoPaid = await db.query(
    `SELECT COALESCE(SUM(a.aguinaldo_amount), 0)::text AS amount
     FROM aguinaldo_statements a
     WHERE a.client_id = $1
       AND a.status = 'pagado'
       AND COALESCE(a.paid_on, (a.updated_at AT TIME ZONE 'America/Costa_Rica')::date) >= $2::date
       AND COALESCE(a.paid_on, (a.updated_at AT TIME ZONE 'America/Costa_Rica')::date) <= $3::date`,
    [clientId, range.from, range.to]
  );
  const expenseRows = expenses.rows.map((row) => ({ categoryName: row.category_name, amount: num(row.amount) }));
  const aguinaldoAmount = num(aguinaldoPaid.rows[0].amount);
  if (aguinaldoAmount > 0) {
    expenseRows.push({ categoryName: 'Aguinaldo', amount: aguinaldoAmount });
  }
  const expenseTotal = round2(expenseRows.reduce((sum, row) => sum + row.amount, 0));
  const payable = num(receipts.rows[0].payable);
  const fixedCost = num(payroll.rows[0].liability);
  const occasionalCost = num(occasionalPay.rows[0].amount);
  const payrollCost = round2(fixedCost + occasionalCost);
  return {
    salesTotal: soldNow.total,
    salesSubtotal: soldNow.subtotal,
    salesIva: soldNow.iva,
    payable,
    withholding: num(receipts.rows[0].withholding),
    settlementTotal: num(receipts.rows[0].total),
    expenses: expenseRows,
    expenseTotal,
    payrollNet: num(payroll.rows[0].net_pay),
    payrollGross: round2(num(payroll.rows[0].gross) + occasionalCost),
    payrollEmployer: num(payroll.rows[0].employer),
    payrollCost,
    payrollSlips: payroll.rows[0].slips,
    laborHours: round2(num(hours.rows[0].minutes) / 60),
    jornadaPay: num(hours.rows[0].amount),
    occasionalPay: occasionalCost,
    aguinaldoPaid: aguinaldoAmount,
    periodResult: round2(soldNow.total - payable - expenseTotal - payrollCost),
  };
}

async function avocado(db, clientId, range) {
  const fruit = await db.query(
    `SELECT id, name
     FROM fruit_types
     WHERE client_id = $1 AND is_system = true
     ORDER BY created_at
     LIMIT 1`,
    [clientId]
  );
  if (!fruit.rows[0]) return { fruitName: null, periods: [] };
  const periods = await db.query(
    `SELECT p.id,
            COALESCE(NULLIF(btrim(p.name), ''), '') AS name,
            p.starts_on::text AS starts_on,
            p.ends_on::text AS ends_on
     FROM harvest_estimate_periods p
     WHERE p.client_id = $1
       AND p.starts_on <= $3::date
       AND p.ends_on >= $2::date
     ORDER BY p.starts_on`,
    [clientId, range.from, range.to]
  );
  const detailed = [];
  for (const period of periods.rows) {
    const estimates = await db.query(
      `SELECT e.scope,
              e.associate_id,
              e.kilos::text AS kilos,
              ${ASSOCIATE_NAME} AS associate_name,
              f.name AS farm_name
       FROM harvest_estimates e
       LEFT JOIN associates a ON a.id = e.associate_id AND a.client_id = e.client_id
       LEFT JOIN associate_farms f ON f.id = e.associate_farm_id AND f.client_id = e.client_id
       WHERE e.client_id = $1 AND e.period_id = $2
       ORDER BY e.scope, associate_name, farm_name`,
      [clientId, period.id]
    );
    const received = await db.query(
      `SELECT l.associate_id,
              ${ASSOCIATE_NAME} AS associate_name,
              COALESCE(SUM(l.received_kg), 0)::text AS kg
       FROM fruit_lots l
       JOIN associates a ON a.id = l.associate_id AND a.client_id = l.client_id
       WHERE l.client_id = $1
         AND l.voided_at IS NULL
         AND l.received_at IS NOT NULL
         AND l.fruit_type_id = $2
         AND l.received_on >= $3::date
         AND l.received_on <= $4::date
       GROUP BY l.associate_id, a.person_type, a.legal_name, a.full_name`,
      [clientId, fruit.rows[0].id, period.starts_on, period.ends_on]
    );
    const receivedById = new Map(received.rows.map((row) => [row.associate_id, num(row.kg)]));
    const receivedTotal = round2(received.rows.reduce((sum, row) => sum + num(row.kg), 0));
    const general = estimates.rows.find((row) => row.scope === 'general');
    detailed.push({
      id: period.id,
      label: period.name || `${period.starts_on} a ${period.ends_on}`,
      startsOn: period.starts_on,
      endsOn: period.ends_on,
      estimatedKg: general ? num(general.kilos) : null,
      receivedKg: receivedTotal,
      associates: estimates.rows.filter((row) => row.scope === 'associate').map((row) => ({
        associateId: row.associate_id,
        associateName: row.associate_name,
        estimatedKg: num(row.kilos),
        receivedKg: receivedById.get(row.associate_id) || 0,
      })),
      farms: estimates.rows.filter((row) => row.scope === 'farm').map((row) => ({
        associateName: row.associate_name,
        farmName: row.farm_name,
        estimatedKg: num(row.kilos),
      })),
    });
  }
  return { fruitName: fruit.rows[0].name, periods: detailed };
}

async function board(db, clientId, range) {
  const received = await receivedKg(db, clientId, range.from, range.to, range.fruitId);
  const receivedBefore = await receivedKg(db, clientId, range.previous.from, range.previous.to, range.fruitId);
  const soldNow = await sold(db, clientId, range.from, range.to, range.fruitId);
  const soldBefore = await sold(db, clientId, range.previous.from, range.previous.to, range.fruitId);
  return {
    signals: {
      receivedKg: received.kg,
      receivedLots: received.lots,
      receivedKgPrevious: receivedBefore.kg,
      unclassifiedKg: await stockKg(db, clientId, range.fruitId, false),
      availableKg: await stockKg(db, clientId, range.fruitId, true),
      readyWithoutSale: await readyWithoutSale(db, clientId, range.fruitId),
      soldKg: soldNow.kg,
      soldTotal: soldNow.total,
      soldKgPrevious: soldBefore.kg,
    },
    attention: await attention(db, clientId, range.fruitId, range.today),
    series: await series(db, clientId, range),
  };
}

async function getOperationStats({ clientId, query }) {
  const view = String(query.view || 'board');
  if (!VIEWS.has(view)) httpError('Esa vista de estadísticas no existe.', 400);
  return withTenantTransaction(clientId, async (db) => {
    const range = await resolveRange(db, { ...query, clientId });
    const base = {
      view,
      range: {
        from: range.from,
        to: range.to,
        previousFrom: range.previous.from,
        previousTo: range.previous.to,
        preset: range.preset,
        bucket: range.bucket,
        fruitTypeId: range.fruitId,
      },
      ...(await meta(db, clientId)),
    };
    if (view === 'board') return { ...base, ...(await board(db, clientId, range)) };
    if (view === 'fruit') {
      return {
        ...base,
        series: await series(db, clientId, range),
        stock: await stockByCaliber(db, clientId, range.fruitId),
      };
    }
    if (view === 'merma') {
      return {
        ...base,
        merma: await mermaSummary(db, clientId, range),
        lots: await lotMerma(db, clientId, range),
        salidas: await salidas(db, clientId, range),
      };
    }
    if (view === 'associates') return { ...base, ...(await associates(db, clientId, range)) };
    if (view === 'sales') return { ...base, ...(await salesView(db, clientId, range)) };
    if (view === 'money') return { ...base, money: await money(db, clientId, range) };
    return { ...base, avocado: await avocado(db, clientId, range) };
  });
}

module.exports = { getOperationStats };
