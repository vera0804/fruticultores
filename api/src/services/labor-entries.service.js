const { pool } = require('../db');
const { beginClientRequest, finishClientRequest, readRequestId } = require('./client-write-receipt.service');
const allocationsService = require('./labor-entry-allocations.service');
const { splitOccasionalHours } = require('./attendance-pay');

const JOURNAL_UNIT = 'jornal';

function fromDbUnit(unit) {
  return String(unit || '').trim().toLowerCase();
}

function normalizeText(value) {
  if (value == null) return null;
  const v = String(value).trim();
  return v || null;
}

function normalizeQty(value, { required = false } = {}) {
  if (value === undefined && !required) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    const err = new Error('qty debe ser mayor que 0.');
    err.status = 400;
    throw err;
  }
  return n;
}

function normalizeRate(value, { required = false } = {}) {
  if (value === undefined && !required) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    const err = new Error('rate_applied debe ser mayor o igual a 0.');
    err.status = 400;
    throw err;
  }
  return n;
}

function normalizeDate(value, { required = false, field = 'work_date' } = {}) {
  if (value === undefined && !required) return undefined;
  const v = String(value || '').trim();
  if (!v) {
    const err = new Error(`${field} es obligatorio.`);
    err.status = 400;
    throw err;
  }
  return v;
}

function isoDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Costa_Rica',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(value);
  }
  const text = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const err = new Error('La fecha de la labor no es válida.');
  err.status = 400;
  throw err;
}

async function ensureOccasionalWorker({ db, workerId, clientId }) {
  const workerRes = await db.query(
    `SELECT id, worker_type, is_active
     FROM workers
     WHERE id = $1
       AND client_id = $2`,
    [workerId, clientId]
  );
  const worker = workerRes.rows[0];
  if (!worker || !worker.is_active) {
    const err = new Error('Trabajador no encontrado o inactivo.');
    err.status = 409;
    throw err;
  }
  if (worker.worker_type !== 'ocasional') {
    const err = new Error('El registro de labores es solo para trabajadores ocasionales. El fijo devenga el salario de la planilla.');
    err.status = 400;
    throw err;
  }
  return worker;
}

async function assertUniqueActiveJornal({ db, clientId, workerId, workDate, excludeId = null }) {
  const res = await db.query(
    `SELECT id
     FROM labor_entries
     WHERE is_active = true
       AND client_id = $4
       AND worker_id = $1
       AND work_date = $2
       AND unit = 'jornal'
       AND ($3::uuid IS NULL OR id <> $3::uuid)
     LIMIT 1`,
    [workerId, workDate, excludeId, clientId]
  );
  if (res.rows[0]) {
    const err = new Error('El trabajador ya tiene un jornal activo en esa fecha.');
    err.status = 409;
    throw err;
  }
}

async function assertNoDuplicateActiveEntry({
  db,
  clientId,
  scope,
  workerId,
  lotId,
  farmId,
  laborTypeId,
  unit,
  workDate,
  excludeId = null,
}) {
  const res = await db.query(
    `SELECT id
     FROM labor_entries
     WHERE is_active = true
       AND client_id = $9
       AND worker_id = $1
       AND labor_type_id = $2
       AND unit = $3
       AND work_date = $4
       AND cost_scope = $5
       AND (
         ($5 = 'lot' AND lot_id = $6 AND farm_id IS NULL)
         OR ($5 = 'farm' AND farm_id = $7 AND lot_id IS NULL)
       )
       AND ($8::uuid IS NULL OR id <> $8::uuid)
     LIMIT 1`,
    [workerId, laborTypeId, unit, workDate, scope, lotId || null, farmId || null, excludeId, clientId]
  );
  if (res.rows[0]) {
    const err = new Error('Ya existe un registro activo con la misma combinación.');
    err.status = 409;
    throw err;
  }
}

async function enrichWithAllocations({ db, rows, clientId }) {
  if (!rows.length) return rows;
  const ids = rows.map((r) => r.id);
  const allocRes = await db.query(
    `SELECT lea.labor_entry_id,
            lea.lot_id,
            lea.allocation_pct,
            lea.amount_allocated,
            l.name AS lot_name
     FROM labor_entry_allocations lea
     INNER JOIN labor_entries le ON le.id = lea.labor_entry_id AND le.client_id = $2
     JOIN lots l ON l.id = lea.lot_id AND l.client_id = $2
     WHERE lea.labor_entry_id = ANY($1::uuid[])
       AND lea.is_active = true
     ORDER BY l.name ASC`,
    [ids, clientId]
  );
  const byEntry = new Map();
  for (const row of allocRes.rows) {
    if (!byEntry.has(row.labor_entry_id)) byEntry.set(row.labor_entry_id, []);
    byEntry.get(row.labor_entry_id).push(row);
  }
  return rows.map((r) => ({
    ...r,
    unit: fromDbUnit(r.unit),
    allocations: byEntry.get(r.id) || [],
  }));
}

async function listLaborEntries({ clientId, filters }) {
  const q = filters || {};
  const clauses = [];
  const values = [];
  let idx = 1;

  if (q.fromDate) {
    clauses.push(`le.work_date >= $${idx++}`);
    values.push(q.fromDate);
  }
  if (q.toDate) {
    clauses.push(`le.work_date <= $${idx++}`);
    values.push(q.toDate);
  }
  if (q.scope) {
    clauses.push(`le.cost_scope = $${idx++}`);
    values.push(q.scope);
  }
  if (q.farmId) {
    clauses.push(`le.farm_id = $${idx++}`);
    values.push(q.farmId);
  }
  if (q.lotId) {
    clauses.push(`le.lot_id = $${idx++}`);
    values.push(q.lotId);
  }
  if (q.workerId) {
    clauses.push(`le.worker_id = $${idx++}`);
    values.push(q.workerId);
  }
  if (q.active !== undefined) {
    clauses.push(`le.is_active = $${idx++}`);
    values.push(q.active);
  }

  clauses.push(`le.client_id = $${idx++}`);
  values.push(clientId);
  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await pool.query(
    `SELECT le.id, le.cost_scope, le.lot_id, le.farm_id, le.worker_id, le.labor_type_id,
            le.work_date, le.unit, le.qty, le.rate_applied, le.amount, le.pay_kind,
            le.notes, le.is_active, le.created_at, le.updated_at,
            w.first_name, w.last_name_1, w.last_name_2, w.worker_type,
            lt.name AS labor_type_name,
            l.name AS lot_name,
            f.name AS farm_name
     FROM labor_entries le
     JOIN workers w ON w.id = le.worker_id AND w.client_id = le.client_id
     LEFT JOIN labor_types lt ON lt.id = le.labor_type_id
     LEFT JOIN lots l ON l.id = le.lot_id AND l.client_id = le.client_id
     LEFT JOIN farms f ON f.id = le.farm_id AND f.client_id = le.client_id
     ${whereSql}
     ORDER BY le.work_date DESC, le.created_at DESC`,
    values
  );
  return enrichWithAllocations({ db: pool, rows: res.rows, clientId });
}

async function getLaborEntryById({ id, clientId }) {
  const res = await pool.query(
    `SELECT le.id, le.cost_scope, le.lot_id, le.farm_id, le.worker_id, le.labor_type_id,
            le.work_date, le.unit, le.qty, le.rate_applied, le.amount, le.pay_kind,
            le.notes, le.is_active, le.created_at, le.updated_at,
            w.first_name, w.last_name_1, w.last_name_2, w.worker_type,
            lt.name AS labor_type_name,
            l.name AS lot_name,
            f.name AS farm_name
     FROM labor_entries le
     JOIN workers w ON w.id = le.worker_id AND w.client_id = le.client_id
     LEFT JOIN labor_types lt ON lt.id = le.labor_type_id
     LEFT JOIN lots l ON l.id = le.lot_id AND l.client_id = le.client_id
     LEFT JOIN farms f ON f.id = le.farm_id AND f.client_id = le.client_id
     WHERE le.id = $1
       AND le.client_id = $2`,
    [id, clientId]
  );
  const enriched = await enrichWithAllocations({ db: pool, rows: res.rows, clientId });
  return enriched[0] || null;
}

async function assertWorkerWorkDateNotUnderPaidPayrollSlip({ db, clientId, workerId, workDate }) {
  const d = isoDate(workDate);
  const res = await db.query(
    `SELECT ps.period_from, ps.period_to
     FROM payroll_slips ps
     WHERE ps.client_id = $1
       AND ps.worker_id = $2
       AND ps.status = 'pagada'
       AND ps.period_from <= $3::date
       AND ps.period_to >= $3::date
     LIMIT 1`,
    [clientId, workerId, d]
  );
  if (res.rows[0]) {
    const p = res.rows[0];
    const err = new Error(
      `No se puede modificar esta labor: hay una planilla pagada que cubre la fecha (${isoDate(p.period_from)} a ${isoDate(p.period_to)}).`
    );
    err.status = 409;
    throw err;
  }
}

async function createLaborEntryTx({ db, clientId, userId, payload }) {
  const workerId = normalizeText(payload.worker_id);
  const workDate = normalizeDate(payload.work_date, { required: true });
  const qty = normalizeQty(payload.qty, { required: true });
  const rateApplied = normalizeRate(payload.rate_applied, { required: true });
  const notes = normalizeText(payload.notes);

  if (!workerId) {
    const err = new Error('El trabajador es obligatorio.');
    err.status = 400;
    throw err;
  }

  await ensureOccasionalWorker({ db, workerId, clientId });
  await assertWorkerWorkDateNotUnderPaidPayrollSlip({ db, clientId, workerId, workDate });

  const existingDay = await db.query(
    `SELECT id FROM labor_entries
     WHERE client_id = $1 AND worker_id = $2 AND work_date = $3::date
       AND is_active = true AND unit = 'hora'
     LIMIT 1`,
    [clientId, workerId, workDate]
  );
  if (existingDay.rows[0]) {
    const err = new Error('El trabajador ya tiene horas activas en esa fecha.');
    err.status = 409;
    throw err;
  }

  const holidaysRes = await db.query(
    `SELECT name, month, day, year, pay_kind
     FROM holidays
     WHERE client_id = $1`,
    [clientId]
  );
  const parts = splitOccasionalHours({
    hours: qty,
    date: workDate,
    holidays: holidaysRes.rows,
    hourlyRate: rateApplied,
  });
  if (!parts.length) {
    const err = new Error('qty debe ser mayor que 0.');
    err.status = 400;
    throw err;
  }

  let entryId = null;
  for (const part of parts) {
    const partNotes = [notes, parts.length > 1 ? part.label : null].filter(Boolean).join(' · ') || null;
    const insertRes = await db.query(
      `INSERT INTO labor_entries (
         lot_id, farm_id, cost_scope, worker_id, labor_type_id, work_date,
         unit, qty, rate_applied, notes, pay_kind, client_id, created_by_user_id, updated_by_user_id
       )
       VALUES (NULL, NULL, 'association', $1, NULL, $2, 'hora', $3, $4, $5, $6, $7, $8, $8)
       RETURNING id, amount`,
      [workerId, workDate, part.qty, part.rate_applied, partNotes, part.pay_kind, clientId, userId]
    );
    if (!entryId) entryId = insertRes.rows[0].id;
  }

  const finalRes = await db.query(
    `SELECT le.id, le.cost_scope, le.lot_id, le.farm_id, le.worker_id, le.labor_type_id,
            le.work_date, le.unit, le.qty, le.rate_applied, le.amount, le.pay_kind,
            le.notes, le.is_active, le.created_at, le.updated_at,
            w.first_name, w.last_name_1, w.last_name_2, w.worker_type,
            lt.name AS labor_type_name,
            l.name AS lot_name,
            f.name AS farm_name
     FROM labor_entries le
     JOIN workers w ON w.id = le.worker_id AND w.client_id = le.client_id
     LEFT JOIN labor_types lt ON lt.id = le.labor_type_id
     LEFT JOIN lots l ON l.id = le.lot_id AND l.client_id = le.client_id
     LEFT JOIN farms f ON f.id = le.farm_id AND f.client_id = le.client_id
     WHERE le.id = $1
       AND le.client_id = $2`,
    [entryId, clientId]
  );

  const enriched = await enrichWithAllocations({ db, rows: finalRes.rows, clientId });
  return enriched[0];
}

async function createLaborEntry({ clientId, userId, payload }) {
  const requestId = readRequestId(payload);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const replay = await beginClientRequest(db, clientId, requestId);
    if (replay) {
      await db.query('COMMIT');
      return replay;
    }
    const created = await createLaborEntryTx({ db, clientId, userId, payload });
    await finishClientRequest(db, clientId, requestId, 'labor', created);
    await db.query('COMMIT');
    return created;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}

function buildDateRange(fromDate, toDate) {
  const start = new Date(`${fromDate}T00:00:00.000Z`);
  const end = new Date(`${toDate}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    const err = new Error('Rango de fechas inválido.');
    err.status = 400;
    throw err;
  }
  const out = [];
  const cur = new Date(start);
  while (cur <= end) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

function normalizeWorkersList(payload) {
  if (Array.isArray(payload.workers) && payload.workers.length > 0) {
    return payload.workers.map((w, index) => {
      const workerId = normalizeText(w?.worker_id);
      if (!workerId) {
        const err = new Error(`workers[${index}].worker_id es obligatorio.`);
        err.status = 400;
        throw err;
      }
      return {
        worker_id: workerId,
        rate_applied:
          w?.rate_applied !== undefined && w?.rate_applied !== null && w?.rate_applied !== ''
            ? normalizeRate(w.rate_applied, { required: true })
            : undefined,
      };
    });
  }
  const workerId = normalizeText(payload.worker_id);
  if (!workerId) {
    const err = new Error('worker_id o workers[] es obligatorio.');
    err.status = 400;
    throw err;
  }
  return [
    {
      worker_id: workerId,
      rate_applied:
        payload.rate_applied !== undefined && payload.rate_applied !== null && payload.rate_applied !== ''
          ? normalizeRate(payload.rate_applied, { required: true })
          : undefined,
    },
  ];
}

function resolveBulkDateRange(payload) {
  const workDate = normalizeDate(payload.work_date, { field: 'work_date' });
  const fromDate = normalizeDate(payload.from_date, { field: 'from_date' });
  const toDate = normalizeDate(payload.to_date, { field: 'to_date' });
  if (fromDate && toDate) {
    return { fromDate, toDate };
  }
  if (workDate) {
    return { fromDate: workDate, toDate: workDate };
  }
  const err = new Error('Debes indicar work_date o el rango from_date / to_date.');
  err.status = 400;
  throw err;
}

async function createLaborEntriesBulk({ clientId, userId, payload }) {
  const workers = normalizeWorkersList(payload);
  const { fromDate, toDate } = resolveBulkDateRange(payload);
  const rangeDates = buildDateRange(fromDate, toDate);
  const rangeSet = new Set(rangeDates);
  const dailyItems = Array.isArray(payload.daily_items) ? payload.daily_items : null;

  let dates;
  let itemsByDate = null;
  if (dailyItems && dailyItems.length > 0) {
    itemsByDate = new Map();
    dates = [];
    for (const item of dailyItems) {
      const d = normalizeDate(item?.work_date, { required: true, field: 'daily_items.work_date' });
      if (!rangeSet.has(d)) {
        const err = new Error(
          `La fecha ${d} en daily_items está fuera del rango (${fromDate} a ${toDate}).`
        );
        err.status = 400;
        throw err;
      }
      if (itemsByDate.has(d)) {
        const err = new Error(`Fecha duplicada en daily_items: ${d}.`);
        err.status = 400;
        throw err;
      }
      const q = normalizeQty(item?.qty, { required: true });
      const r =
        item?.rate_applied !== undefined
          ? normalizeRate(item?.rate_applied, { required: true })
          : undefined;
      itemsByDate.set(d, { qty: q, rate_applied: r });
      dates.push(d);
    }
    if (dates.length === 0) {
      const err = new Error('Debes incluir al menos un día en daily_items.');
      err.status = 400;
      throw err;
    }
    dates.sort();
  } else {
    dates = rangeDates;
  }

  const requestId = readRequestId(payload);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const replay = await beginClientRequest(db, clientId, requestId);
    if (replay) {
      await db.query('COMMIT');
      return replay;
    }
    const created = [];
    for (const worker of workers) {
      for (const date of dates) {
        const item = itemsByDate?.get(date);
        const row = await createLaborEntryTx({
          db,
          clientId,
          userId,
          payload: {
            ...payload,
            worker_id: worker.worker_id,
            work_date: date,
            qty: item ? item.qty : payload.qty,
            rate_applied:
              worker.rate_applied !== undefined
                ? worker.rate_applied
                : item && item.rate_applied !== undefined
                  ? item.rate_applied
                  : payload.rate_applied,
          },
        });
        created.push(row);
      }
    }
    await finishClientRequest(db, clientId, requestId, 'labor_bulk', created);
    await db.query('COMMIT');
    return created;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}

async function updateLaborEntry({ id, clientId, userId, payload }) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const currentRes = await db.query(
      `SELECT * FROM labor_entries WHERE id = $1 AND client_id = $2`,
      [id, clientId]
    );
    const current = currentRes.rows[0];
    if (!current) {
      await db.query('ROLLBACK');
      return null;
    }

    const workerId =
      payload.worker_id !== undefined ? normalizeText(payload.worker_id) : current.worker_id;
    const workDate =
      payload.work_date !== undefined
        ? normalizeDate(payload.work_date, { required: true })
        : isoDate(current.work_date);
    const qty =
      payload.qty !== undefined ? normalizeQty(payload.qty, { required: true }) : Number(current.qty);
    const rateApplied =
      payload.rate_applied !== undefined
        ? normalizeRate(payload.rate_applied, { required: true })
        : Number(current.rate_applied);
    const notes = payload.notes !== undefined ? normalizeText(payload.notes) : current.notes;

    if (!workerId) {
      const err = new Error('El trabajador es obligatorio.');
      err.status = 400;
      throw err;
    }

    const curDate = isoDate(current.work_date);
    const curWorker = current.worker_id;
    await assertWorkerWorkDateNotUnderPaidPayrollSlip({
      db,
      clientId,
      workerId: curWorker,
      workDate: curDate,
    });
    if (workerId !== curWorker || workDate !== curDate) {
      await assertWorkerWorkDateNotUnderPaidPayrollSlip({ db, clientId, workerId, workDate });
    }

    await ensureOccasionalWorker({ db, workerId, clientId });

    await db.query(
      `UPDATE labor_entries
       SET lot_id = NULL,
           farm_id = NULL,
           cost_scope = 'association',
           worker_id = $2,
           labor_type_id = NULL,
           work_date = $3,
           unit = 'hora',
           qty = $4,
           rate_applied = $5,
           notes = $6,
           updated_by_user_id = $7,
           updated_at = NOW()
       WHERE id = $1
         AND client_id = $8`,
      [id, workerId, workDate, qty, rateApplied, notes, userId, clientId]
    );

    await allocationsService.replaceLaborEntryAllocations({
      db,
      laborEntryId: id,
      clientId,
      allocations: [],
      totalAmount: 0,
    });

    const finalRes = await db.query(
      `SELECT le.id, le.cost_scope, le.lot_id, le.farm_id, le.worker_id, le.labor_type_id,
              le.work_date, le.unit, le.qty, le.rate_applied, le.amount, le.pay_kind,
              le.notes, le.is_active, le.created_at, le.updated_at,
              w.first_name, w.last_name_1, w.last_name_2, w.worker_type,
              lt.name AS labor_type_name,
              l.name AS lot_name,
              f.name AS farm_name
       FROM labor_entries le
       JOIN workers w ON w.id = le.worker_id AND w.client_id = le.client_id
       LEFT JOIN labor_types lt ON lt.id = le.labor_type_id
       LEFT JOIN lots l ON l.id = le.lot_id AND l.client_id = le.client_id
       LEFT JOIN farms f ON f.id = le.farm_id AND f.client_id = le.client_id
       WHERE le.id = $1
         AND le.client_id = $2`,
      [id, clientId]
    );
    const enriched = await enrichWithAllocations({ db, rows: finalRes.rows, clientId });
    await db.query('COMMIT');
    return enriched[0];
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}

async function setLaborEntryActive({ id, clientId, userId, isActive }) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const curRes = await db.query(
      `SELECT * FROM labor_entries WHERE id = $1 AND client_id = $2`,
      [id, clientId]
    );
    const current = curRes.rows[0];
    if (!current) {
      await db.query('ROLLBACK');
      return null;
    }

    await assertWorkerWorkDateNotUnderPaidPayrollSlip({
      db,
      clientId,
      workerId: current.worker_id,
      workDate: isoDate(current.work_date),
    });

    if (isActive && current.unit === JOURNAL_UNIT) {
      await assertUniqueActiveJornal({
        db,
        clientId,
        workerId: current.worker_id,
        workDate: isoDate(current.work_date),
        excludeId: id,
      });
    }
    if (isActive) {
      await assertNoDuplicateActiveEntry({
        db,
        clientId,
        scope: current.cost_scope,
        workerId: current.worker_id,
        lotId: current.lot_id,
        farmId: current.farm_id,
        laborTypeId: current.labor_type_id,
        unit: current.unit,
        workDate: isoDate(current.work_date),
        excludeId: id,
      });
    }

    await db.query(
      `UPDATE labor_entries
       SET is_active = $2,
           updated_by_user_id = $3,
           updated_at = NOW()
       WHERE id = $1
         AND client_id = $4`,
      [id, !!isActive, userId, clientId]
    );
    const finalRes = await db.query(
      `SELECT le.id, le.cost_scope, le.lot_id, le.farm_id, le.worker_id, le.labor_type_id,
              le.work_date, le.unit, le.qty, le.rate_applied, le.amount, le.pay_kind,
              le.notes, le.is_active, le.created_at, le.updated_at,
              w.first_name, w.last_name_1, w.last_name_2, w.worker_type,
              lt.name AS labor_type_name,
              l.name AS lot_name,
              f.name AS farm_name
       FROM labor_entries le
       JOIN workers w ON w.id = le.worker_id AND w.client_id = le.client_id
       LEFT JOIN labor_types lt ON lt.id = le.labor_type_id
       LEFT JOIN lots l ON l.id = le.lot_id AND l.client_id = le.client_id
       LEFT JOIN farms f ON f.id = le.farm_id AND f.client_id = le.client_id
       WHERE le.id = $1
         AND le.client_id = $2`,
      [id, clientId]
    );
    const enriched = await enrichWithAllocations({ db, rows: finalRes.rows, clientId });
    await db.query('COMMIT');
    return enriched[0];
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}

async function getSummaryByLot({ clientId, fromDate, toDate, farmId, lotId }) {
  const clauses = ['le.is_active = true', 'le.client_id = $1'];
  const values = [];
  let idx = 2;
  values.push(clientId);

  if (fromDate) {
    clauses.push(`le.work_date >= $${idx++}`);
    values.push(fromDate);
  }
  if (toDate) {
    clauses.push(`le.work_date <= $${idx++}`);
    values.push(toDate);
  }
  if (farmId) {
    const farmParam = idx++;
    clauses.push(`(le.farm_id = $${farmParam} OR l.farm_id = $${farmParam})`);
    values.push(farmId);
  }
  if (lotId) {
    clauses.push(`COALESCE(lea.lot_id, le.lot_id) = $${idx++}`);
    values.push(lotId);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await pool.query(
    `SELECT COALESCE(lea.lot_id, le.lot_id) AS lot_id,
            COALESCE(l2.name, l.name) AS lot_name,
            SUM(
              CASE
                WHEN le.cost_scope = 'farm' THEN le.amount * (COALESCE(lea.allocation_pct, 0) / 100.0)
                ELSE le.amount
              END
            )::numeric(14,2) AS total_amount
     FROM labor_entries le
     LEFT JOIN labor_entry_allocations lea
       ON lea.labor_entry_id = le.id AND lea.is_active = true
     LEFT JOIN lots l ON l.id = le.lot_id AND l.client_id = le.client_id
     LEFT JOIN lots l2 ON l2.id = lea.lot_id AND l2.client_id = le.client_id
     ${whereSql}
     GROUP BY COALESCE(lea.lot_id, le.lot_id), COALESCE(l2.name, l.name)
     ORDER BY lot_name ASC`,
    values
  );
  return res.rows;
}

async function getSummaryByWorker({ clientId, fromDate, toDate, workerId }) {
  const clauses = ['le.is_active = true', 'le.client_id = $1'];
  const values = [];
  let idx = 2;
  values.push(clientId);

  if (fromDate) {
    clauses.push(`le.work_date >= $${idx++}`);
    values.push(fromDate);
  }
  if (toDate) {
    clauses.push(`le.work_date <= $${idx++}`);
    values.push(toDate);
  }
  if (workerId) {
    clauses.push(`le.worker_id = $${idx++}`);
    values.push(workerId);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await pool.query(
    `SELECT le.worker_id,
            concat_ws(' ', w.first_name, w.last_name_1, w.last_name_2) AS worker_name,
            SUM(le.amount)::numeric(14,2) AS total_amount,
            COUNT(*)::int AS entries_count
     FROM labor_entries le
     JOIN workers w ON w.id = le.worker_id AND w.client_id = le.client_id
     ${whereSql}
     GROUP BY le.worker_id, worker_name
     ORDER BY worker_name ASC`,
    values
  );
  return res.rows;
}

async function getMeta({ clientId }) {
  const [farms, lots, workers, laborTypes] = await Promise.all([
    pool.query(
      `SELECT id, name, labor_allocation_mode
       FROM farms
       WHERE is_active = true
         AND client_id = $1
       ORDER BY name ASC`,
      [clientId]
    ),
    pool.query(
      `SELECT id, farm_id, name, area_ha
       FROM lots
       WHERE is_active = true
         AND client_id = $1
       ORDER BY name ASC`,
      [clientId]
    ),
    pool.query(
      `SELECT id, worker_type, first_name, last_name_1, last_name_2
       FROM workers
       WHERE is_active = true
         AND client_id = $1
         AND worker_type = 'ocasional'
       ORDER BY first_name ASC, last_name_1 ASC`,
      [clientId]
    ),
    pool.query(`SELECT id, name FROM labor_types WHERE is_active = true ORDER BY name ASC`),
  ]);
  const holidays = await pool.query(
    `SELECT name, month, day, year, pay_kind
     FROM holidays
     WHERE client_id = $1
     ORDER BY month, day, year NULLS FIRST, name`,
    [clientId]
  );

  return {
    farms: farms.rows,
    lots: lots.rows,
    workers: workers.rows.map((w) => ({
      ...w,
      display_name: [w.first_name, w.last_name_1, w.last_name_2].filter(Boolean).join(' '),
    })),
    laborTypes: laborTypes.rows,
    units: ['hora'],
    holidays: holidays.rows.map((row) => ({
      name: row.name,
      month: Number(row.month),
      day: Number(row.day),
      year: row.year == null ? null : Number(row.year),
      pay_kind: row.pay_kind,
    })),
  };
}

module.exports = {
  listLaborEntries,
  getLaborEntryById,
  createLaborEntry,
  createLaborEntriesBulk,
  updateLaborEntry,
  setLaborEntryActive,
  getSummaryByLot,
  getSummaryByWorker,
  getMeta,
};

