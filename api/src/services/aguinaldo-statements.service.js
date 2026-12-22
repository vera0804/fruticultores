const { pool } = require('../db');
const {
  quincenaBounds,
  splitSalarySegments,
  round2,
} = require('./fixed-payroll-math');

function parseIso(iso) {
  const [year, month, day] = String(iso).slice(0, 10).split('-').map(Number);
  return { year, month, day };
}

function toIso(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function todayCr() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' });
}

function maxIso(a, b) {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

function minIso(a, b) {
  if (!a) return b;
  if (!b) return a;
  return a < b ? a : b;
}

function workerName(row) {
  return [row.first_name, row.last_name_1, row.last_name_2].filter(Boolean).join(' ');
}

/** Año al 30 de noviembre que cierra el periodo legal: 1 dic (año-1) – 30 nov (año). */
function closingYear(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.getFullYear();
  }
  const match = String(value ?? '').match(/(\d{4})/);
  return match ? Number(match[1]) : NaN;
}

function legalPeriodFromNovYear(novYear) {
  const y = closingYear(novYear);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) {
    const err = new Error('El año de cierre debe estar entre 2000 y 2100. El 2026 corresponde al 1 de diciembre de 2025 y al 30 de noviembre de 2026.');
    err.status = 400;
    throw err;
  }
  const legal_period_from = `${y - 1}-12-01`;
  const legal_period_to = `${y}-11-30`;
  return { legal_period_from, legal_period_to };
}

function currentClosingYear(today = todayCr()) {
  const { year, month } = parseIso(today);
  return month === 12 ? year + 1 : year;
}

function quincenasBetween(fromIso, toIso) {
  const start = parseIso(fromIso);
  const end = parseIso(toIso);
  const out = [];
  let year = start.year;
  let month = start.month;
  while (year < end.year || (year === end.year && month <= end.month)) {
    for (const which of [1, 2]) {
      const quincena = quincenaBounds(year, month, which);
      if (quincena.to < fromIso || quincena.from > toIso) continue;
      out.push(quincena);
    }
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return out;
}

function forecastAsOf(legalTo, today = todayCr()) {
  return today < legalTo ? today : legalTo;
}

async function getWorkerForClient({ db, workerId, clientId }) {
  const res = await db.query(
    `SELECT id, client_id, is_active
     FROM workers
     WHERE id = $1`,
    [workerId]
  );
  const w = res.rows[0];
  if (!w || String(w.client_id) !== String(clientId)) {
    const err = new Error('Trabajador no encontrado.');
    err.status = 404;
    throw err;
  }
  return w;
}

async function loadForecastInputs(db, clientId, legalFrom, asOf) {
  const workers = await db.query(
    `SELECT id, worker_type::text AS worker_type, hired_on::text AS hired_on, is_active,
            first_name, last_name_1, last_name_2
     FROM workers
     WHERE client_id = $1
     ORDER BY first_name, last_name_1, last_name_2`,
    [clientId]
  );
  const salaries = await db.query(
    `SELECT worker_id, valid_from::text AS valid_from, valid_to::text AS valid_to,
            monthly_amount::text AS monthly_amount, ordinary_hour::text AS ordinary_hour
     FROM salary_amounts
     WHERE client_id = $1
     ORDER BY worker_id, valid_from`,
    [clientId]
  );
  const slips = await db.query(
    `SELECT id, worker_id, period_from::text AS period_from, period_to::text AS period_to,
            gross_total::text AS gross_total
     FROM payroll_slips
     WHERE client_id = $1
       AND status IN ('calculada', 'pagada')
       AND period_from <= $3::date
       AND period_to >= $2::date`,
    [clientId, legalFrom, asOf]
  );
  const days = await db.query(
    `SELECT DISTINCT ON (d.worker_id, d.work_date)
            d.worker_id,
            d.work_date::text AS work_date,
            d.amount::text AS amount
     FROM attendance_days d
     JOIN attendance_imports i ON i.id = d.import_id AND i.client_id = d.client_id
     WHERE d.client_id = $1
       AND i.status = 'cerrado'
       AND d.status = 'completa'
       AND d.worker_id IS NOT NULL
       AND d.work_date >= $2::date
       AND d.work_date <= $3::date
     ORDER BY d.worker_id, d.work_date, i.closed_at DESC NULLS LAST, i.created_at DESC`,
    [clientId, legalFrom, asOf]
  );
  return {
    workers: workers.rows,
    salaries: salaries.rows,
    slips: slips.rows,
    days: days.rows,
  };
}

function salariesForWorker(rows, workerId) {
  return rows.filter((row) => String(row.worker_id) === String(workerId));
}

function earnedForWorker({ worker, salaries, slips, days, legalFrom, asOf }) {
  const hiredOn = worker.hired_on || null;
  const workerDays = days.filter((row) => String(row.worker_id) === String(worker.id));
  if (String(worker.worker_type) === 'ocasional') {
    const earned = round2(workerDays.reduce((sum, row) => sum + Number(row.amount || 0), 0));
    return {
      earned_total: earned,
      source_count: workerDays.length,
      slip_ids: [],
    };
  }

  const workerSalaries = salariesForWorker(salaries, worker.id);
  const workerSlips = slips.filter((row) => String(row.worker_id) === String(worker.id));
  let earned = 0;
  let sourceCount = 0;
  const slipIds = [];
  for (const quincena of quincenasBetween(legalFrom, asOf)) {
    const from = maxIso(quincena.from, hiredOn);
    const to = minIso(quincena.to, asOf);
    if (!from || from > to) continue;
    const complete = from === quincena.from && to === quincena.to;
    const slip = complete
      ? workerSlips.find((row) => row.period_from === quincena.from && row.period_to === quincena.to)
      : null;
    if (slip) {
      earned = round2(earned + Number(slip.gross_total || 0));
      sourceCount += 1;
      slipIds.push(slip.id);
      continue;
    }
    let base = 0;
    if (workerSalaries.length) {
      try {
        base = splitSalarySegments(workerSalaries, from, to, quincena.days).base;
      } catch {
        base = 0;
      }
    }
    const extras = workerDays
      .filter((row) => row.work_date >= from && row.work_date <= to)
      .reduce((sum, row) => sum + Number(row.amount || 0), 0);
    const slice = round2(base + extras);
    if (slice > 0) {
      earned = round2(earned + slice);
      sourceCount += 1;
    }
  }
  return {
    earned_total: earned,
    source_count: sourceCount,
    slip_ids: slipIds,
  };
}

async function listStatementsForPeriod(db, clientId, legalFrom, legalTo) {
  const res = await db.query(
    `SELECT a.id,
            a.worker_id,
            a.legal_period_from::text AS legal_period_from,
            a.legal_period_to::text AS legal_period_to,
            a.total_gross_from_slips::text AS total_gross_from_slips,
            a.slip_count,
            a.aguinaldo_amount::text AS aguinaldo_amount,
            a.status::text AS status,
            a.paid_on::text AS paid_on
     FROM aguinaldo_statements a
     WHERE a.client_id = $1
       AND a.legal_period_from = $2::date
       AND a.legal_period_to = $3::date`,
    [clientId, legalFrom, legalTo]
  );
  return res.rows;
}

function buildForecastRows({ inputs, statements, legalFrom, legalTo, asOf }) {
  const byWorker = new Map(statements.map((row) => [String(row.worker_id), row]));
  const rows = [];
  for (const worker of inputs.workers) {
    const earned = earnedForWorker({
      worker,
      salaries: inputs.salaries,
      slips: inputs.slips,
      days: inputs.days,
      legalFrom,
      asOf,
    });
    const saved = byWorker.get(String(worker.id)) || null;
    if (earned.earned_total <= 0 && !saved) continue;
    const liveAmount = round2(earned.earned_total / 12);
    rows.push({
      worker_id: worker.id,
      worker_name: workerName(worker),
      worker_type: worker.worker_type,
      is_active: worker.is_active,
      legal_period_from: legalFrom,
      legal_period_to: legalTo,
      as_of: asOf,
      earned_total: earned.earned_total,
      source_count: earned.source_count,
      aguinaldo_amount: liveAmount,
      statement_id: saved?.id || null,
      status: saved?.status || null,
      paid_on: saved?.paid_on || null,
      saved_earned_total: saved ? Number(saved.total_gross_from_slips) : null,
      saved_aguinaldo_amount: saved ? Number(saved.aguinaldo_amount) : null,
      needs_update: Boolean(
        saved
        && saved.status === 'calculado'
        && (
          round2(Number(saved.total_gross_from_slips)) !== earned.earned_total
          || round2(Number(saved.aguinaldo_amount)) !== liveAmount
        )
      ),
    });
  }
  rows.sort((a, b) => a.worker_name.localeCompare(b.worker_name, 'es'));
  const projected = round2(rows.reduce((sum, row) => sum + Number(row.aguinaldo_amount || 0), 0));
  const paid = round2(
    rows
      .filter((row) => row.status === 'pagado')
      .reduce((sum, row) => sum + Number(row.saved_aguinaldo_amount || row.aguinaldo_amount || 0), 0)
  );
  return {
    legal_period_from: legalFrom,
    legal_period_to: legalTo,
    as_of: asOf,
    workers: rows,
    projected_total: projected,
    paid_total: paid,
    pending_total: round2(projected - paid),
  };
}

async function previewAguinaldoForecast({ clientId, legalNovYear }) {
  const year = legalNovYear == null || legalNovYear === '' ? currentClosingYear() : legalNovYear;
  const { legal_period_from, legal_period_to } = legalPeriodFromNovYear(year);
  const asOf = forecastAsOf(legal_period_to);
  if (asOf < legal_period_from) {
    return {
      legal_nov_year: closingYear(year),
      legal_period_from,
      legal_period_to,
      as_of: asOf,
      workers: [],
      projected_total: 0,
      paid_total: 0,
      pending_total: 0,
    };
  }
  const db = await pool.connect();
  try {
    const inputs = await loadForecastInputs(db, clientId, legal_period_from, asOf);
    const statements = await listStatementsForPeriod(db, clientId, legal_period_from, legal_period_to);
    return {
      legal_nov_year: closingYear(year),
      ...buildForecastRows({
        inputs,
        statements,
        legalFrom: legal_period_from,
        legalTo: legal_period_to,
        asOf,
      }),
    };
  } finally {
    db.release();
  }
}

async function listAguinaldoStatements({
  clientId,
  workerId,
  statusList,
  periodFrom,
  periodTo,
}) {
  const clauses = ['a.client_id = $1'];
  const values = [clientId];
  let idx = 2;

  if (workerId) {
    clauses.push(`a.worker_id = $${idx++}`);
    values.push(workerId);
  }
  if (Array.isArray(statusList) && statusList.length > 0) {
    clauses.push(`a.status = ANY($${idx++}::aguinaldo_statement_status[])`);
    values.push(statusList);
  }
  if (periodFrom) {
    clauses.push(`a.legal_period_to >= $${idx++}::date`);
    values.push(periodFrom);
  }
  if (periodTo) {
    clauses.push(`a.legal_period_from <= $${idx++}::date`);
    values.push(periodTo);
  }

  const res = await pool.query(
    `SELECT a.id,
            a.client_id,
            a.worker_id,
            a.legal_period_from::text AS legal_period_from,
            a.legal_period_to::text AS legal_period_to,
            a.total_gross_from_slips::text AS total_gross_from_slips,
            a.slip_count,
            a.aguinaldo_amount::text AS aguinaldo_amount,
            a.contributing_slip_ids,
            a.status::text AS status,
            a.paid_on::text AS paid_on,
            a.created_at,
            a.updated_at,
            a.created_by_user_id,
            a.updated_by_user_id,
            w.worker_type::text AS worker_type,
            concat_ws(' ', w.first_name, w.last_name_1, w.last_name_2) AS worker_name
     FROM aguinaldo_statements a
     JOIN workers w ON w.id = a.worker_id AND w.client_id = a.client_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY a.legal_period_to DESC, a.updated_at DESC`,
    values
  );
  return res.rows;
}

async function getAguinaldoStatementById({ id, clientId }) {
  const res = await pool.query(
    `SELECT a.id,
            a.client_id,
            a.worker_id,
            a.legal_period_from::text AS legal_period_from,
            a.legal_period_to::text AS legal_period_to,
            a.total_gross_from_slips::text AS total_gross_from_slips,
            a.slip_count,
            a.aguinaldo_amount::text AS aguinaldo_amount,
            a.contributing_slip_ids,
            a.status::text AS status,
            a.paid_on::text AS paid_on,
            a.created_at,
            a.updated_at,
            a.created_by_user_id,
            a.updated_by_user_id,
            w.worker_type::text AS worker_type,
            concat_ws(' ', w.first_name, w.last_name_1, w.last_name_2) AS worker_name
     FROM aguinaldo_statements a
     JOIN workers w ON w.id = a.worker_id AND w.client_id = a.client_id
     WHERE a.id = $1 AND a.client_id = $2`,
    [id, clientId]
  );
  return res.rows[0] || null;
}

async function upsertForecastStatement({
  db,
  clientId,
  userId,
  workerId,
  legalFrom,
  legalTo,
  earned,
}) {
  const aguinaldoAmount = round2(earned.earned_total / 12);
  const existingRes = await db.query(
    `SELECT id, status::text AS status
     FROM aguinaldo_statements
     WHERE client_id = $1
       AND worker_id = $2
       AND legal_period_from = $3::date
       AND legal_period_to = $4::date
     FOR UPDATE`,
    [clientId, workerId, legalFrom, legalTo]
  );
  const existing = existingRes.rows[0];
  if (existing?.status === 'pagado') {
    return { skipped: true, id: existing.id };
  }
  if (existing) {
    const upd = await db.query(
      `UPDATE aguinaldo_statements
       SET total_gross_from_slips = $1,
           slip_count = $2,
           aguinaldo_amount = $3,
           contributing_slip_ids = $4::jsonb,
           status = 'calculado',
           paid_on = NULL,
           updated_at = NOW(),
           updated_by_user_id = $5
       WHERE id = $6
         AND client_id = $7
       RETURNING id`,
      [
        earned.earned_total,
        earned.source_count,
        aguinaldoAmount,
        JSON.stringify(earned.slip_ids),
        userId,
        existing.id,
        clientId,
      ]
    );
    return { skipped: false, id: upd.rows[0].id };
  }
  const ins = await db.query(
    `INSERT INTO aguinaldo_statements (
       client_id, worker_id, legal_period_from, legal_period_to,
       total_gross_from_slips, slip_count, aguinaldo_amount, contributing_slip_ids,
       status, created_by_user_id, updated_by_user_id
     )
     VALUES ($1, $2, $3::date, $4::date, $5, $6, $7, $8::jsonb, 'calculado', $9, $9)
     RETURNING id`,
    [
      clientId,
      workerId,
      legalFrom,
      legalTo,
      earned.earned_total,
      earned.source_count,
      aguinaldoAmount,
      JSON.stringify(earned.slip_ids),
      userId,
    ]
  );
  return { skipped: false, id: ins.rows[0].id };
}

async function calculateForecastForPeriod({ clientId, userId, legalNovYear, workerId }) {
  const year = legalNovYear == null || legalNovYear === '' ? currentClosingYear() : legalNovYear;
  const { legal_period_from, legal_period_to } = legalPeriodFromNovYear(year);
  const asOf = forecastAsOf(legal_period_to);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    if (workerId) await getWorkerForClient({ db, workerId, clientId });
    const inputs = asOf < legal_period_from
      ? { workers: [], salaries: [], slips: [], days: [] }
      : await loadForecastInputs(db, clientId, legal_period_from, asOf);
    const workers = workerId
      ? inputs.workers.filter((row) => String(row.id) === String(workerId))
      : inputs.workers;
    if (workerId && !workers.length) {
      const err = new Error('Trabajador no encontrado.');
      err.status = 404;
      throw err;
    }
    let saved = 0;
    for (const worker of workers) {
      const earned = earnedForWorker({
        worker,
        salaries: inputs.salaries,
        slips: inputs.slips,
        days: inputs.days,
        legalFrom: legal_period_from,
        asOf,
      });
      if (earned.earned_total <= 0) continue;
      const result = await upsertForecastStatement({
        db,
        clientId,
        userId,
        workerId: worker.id,
        legalFrom: legal_period_from,
        legalTo: legal_period_to,
        earned,
      });
      if (!result.skipped) saved += 1;
    }
    await db.query('COMMIT');
    const preview = await previewAguinaldoForecast({ clientId, legalNovYear: year });
    return { ...preview, saved_count: saved };
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}

/**
 * Calcula o actualiza aguinaldo de un trabajador con lo ganado en el periodo.
 * Si ya existe pagado, error.
 */
async function calculateAguinaldoStatement({ clientId, userId, workerId, legalNovYear }) {
  if (!workerId) {
    const err = new Error('Seleccione un trabajador.');
    err.status = 400;
    throw err;
  }
  const preview = await calculateForecastForPeriod({ clientId, userId, legalNovYear, workerId });
  const row = preview.workers.find((item) => String(item.worker_id) === String(workerId));
  if (!row?.statement_id) {
    const err = new Error('Ese trabajador no tiene ganado en el periodo para proyectar aguinaldo.');
    err.status = 409;
    throw err;
  }
  if (row.status === 'pagado') {
    const err = new Error(
      'Este aguinaldo ya está marcado como pagado. No se puede recalcular; cancele el registro si debe reabrir el proceso.'
    );
    err.status = 409;
    throw err;
  }
  return getAguinaldoStatementById({ id: row.statement_id, clientId });
}

async function recalculateAguinaldoStatement({ id, clientId, userId }) {
  const cur = await getAguinaldoStatementById({ id, clientId });
  if (!cur) {
    const err = new Error('Registro de aguinaldo no encontrado.');
    err.status = 404;
    throw err;
  }
  if (cur.status !== 'calculado') {
    const err = new Error('Solo se puede recalcular un aguinaldo en estado calculado.');
    err.status = 409;
    throw err;
  }
  const novYear = closingYear(cur.legal_period_to);
  return calculateAguinaldoStatement({ clientId, userId, workerId: cur.worker_id, legalNovYear: novYear });
}

async function updateAguinaldoStatementStatus({ id, clientId, userId, status }) {
  const s = String(status || '').trim().toLowerCase();
  if (!['pagado', 'cancelado'].includes(s)) {
    const err = new Error('Solo se puede pasar a estado pagado o cancelado.');
    err.status = 400;
    throw err;
  }
  if (s === 'pagado') {
    const cur = await getAguinaldoStatementById({ id, clientId });
    if (!cur) {
      const err = new Error('Registro no encontrado o no está en estado calculado.');
      err.status = 404;
      throw err;
    }
    const preview = await previewAguinaldoForecast({
      clientId,
      legalNovYear: closingYear(cur.legal_period_to),
    });
    const live = preview.workers.find((row) => String(row.worker_id) === String(cur.worker_id));
    if (!live || live.needs_update || round2(Number(cur.aguinaldo_amount)) !== round2(Number(live.aguinaldo_amount))) {
      const err = new Error('Guarde la previsión actualizada antes de pagar.');
      err.status = 409;
      throw err;
    }
  }
  const paidOn = s === 'pagado' ? todayCr() : null;
  const res = await pool.query(
    `UPDATE aguinaldo_statements
     SET status = $1::aguinaldo_statement_status,
         paid_on = $2::date,
         updated_at = NOW(),
         updated_by_user_id = $3
     WHERE id = $4
       AND client_id = $5
       AND status = 'calculado'
     RETURNING id`,
    [s, paidOn, userId, id, clientId]
  );
  if (!res.rows[0]) {
    const err = new Error('Registro no encontrado o no está en estado calculado.');
    err.status = 404;
    throw err;
  }
  return getAguinaldoStatementById({ id, clientId });
}

async function payAguinaldoForecastPeriod({ clientId, userId, legalNovYear }) {
  const year = legalNovYear == null || legalNovYear === '' ? currentClosingYear() : legalNovYear;
  const { legal_period_from, legal_period_to } = legalPeriodFromNovYear(year);
  const preview = await previewAguinaldoForecast({ clientId, legalNovYear: year });
  const stale = preview.workers.filter((row) => row.needs_update || (row.earned_total > 0 && !row.statement_id));
  if (stale.length) {
    const err = new Error('Guarde la previsión actualizada antes de pagar.');
    err.status = 409;
    throw err;
  }
  const paidOn = todayCr();
  const res = await pool.query(
    `UPDATE aguinaldo_statements
     SET status = 'pagado',
         paid_on = $1::date,
         updated_at = NOW(),
         updated_by_user_id = $2
     WHERE client_id = $3
       AND legal_period_from = $4::date
       AND legal_period_to = $5::date
       AND status = 'calculado'
     RETURNING id`,
    [paidOn, userId, clientId, legal_period_from, legal_period_to]
  );
  return {
    paid_count: res.rows.length,
    ...(await previewAguinaldoForecast({ clientId, legalNovYear: year })),
  };
}

module.exports = {
  listAguinaldoStatements,
  getAguinaldoStatementById,
  calculateAguinaldoStatement,
  calculateForecastForPeriod,
  recalculateAguinaldoStatement,
  updateAguinaldoStatementStatus,
  previewAguinaldoForecast,
  payAguinaldoForecastPeriod,
  legalPeriodFromNovYear,
  currentClosingYear,
  quincenasBetween,
  earnedForWorker,
  forecastAsOf,
};
