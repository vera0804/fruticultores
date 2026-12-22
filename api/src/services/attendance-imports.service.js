'use strict';

const crypto = require('crypto');
const { withTenantTransaction } = require('../db/tenantTxn');
const { parseAttendanceXml, buildDayFromPunches } = require('./attendance-xml');
const {
  roundHours,
  splitOccasionalHours,
  occasionalAmount,
  fixedClockPay,
  findHoliday,
} = require('./attendance-pay');
const { deriveRates } = require('./fixed-payroll-math');

function httpError(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function workerName(row) {
  return [row.first_name, row.last_name_1, row.last_name_2].filter(Boolean).join(' ');
}

function eachDate(fromIso, toIso) {
  const out = [];
  if (!fromIso || !toIso) return out;
  const cursor = new Date(`${fromIso}T00:00:00Z`);
  const end = new Date(`${toIso}T00:00:00Z`);
  while (cursor <= end) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

function isWeekday(iso) {
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return day >= 1 && day <= 5;
}

function costaRicaDate(value) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Costa_Rica',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value));
}

async function loadHolidays(db, clientId) {
  const res = await db.query(
    `SELECT name, month, day, year, pay_kind
     FROM holidays
     WHERE client_id = $1
     ORDER BY month, day, year NULLS FIRST, name`,
    [clientId]
  );
  return res.rows;
}

async function loadImport(db, clientId, importId) {
  const res = await db.query(
    `SELECT id, file_name, file_sha256,
            period_from::text AS period_from,
            period_to::text AS period_to,
            observed_from::text AS observed_from,
            observed_to::text AS observed_to,
            status, punch_count, manual_punch_count, close_summary,
            closed_at, created_at
     FROM attendance_imports
     WHERE id = $1 AND client_id = $2`,
    [importId, clientId]
  );
  return res.rows[0] || null;
}

async function assertOpen(db, clientId, importId) {
  const row = await loadImport(db, clientId, importId);
  if (!row) httpError('No se encontró esa carga del reloj.', 404);
  if (row.status !== 'abierto') httpError('Este informe ya está cerrado.', 409);
  return row;
}

async function listImports({ clientId }) {
  return withTenantTransaction(clientId, async (db) => {
    const res = await db.query(
      `SELECT id, file_name,
              period_from::text AS period_from,
              period_to::text AS period_to,
              observed_from::text AS observed_from,
              observed_to::text AS observed_to,
              status, punch_count, manual_punch_count, close_summary,
              closed_at, created_at
       FROM attendance_imports
       WHERE client_id = $1
       ORDER BY created_at DESC
       LIMIT 40`,
      [clientId]
    );
    return res.rows;
  });
}

async function rebuildDays(db, clientId, importId) {
  const header = await loadImport(db, clientId, importId);
  const holidays = await loadHolidays(db, clientId);
  const peopleRes = await db.query(
    `SELECT p.device_user_id, p.device_name, p.worker_id, p.hourly_rate,
            w.worker_type, w.pay_rate, w.first_name, w.last_name_1, w.last_name_2,
            sa.monthly_amount
     FROM attendance_import_people p
     LEFT JOIN workers w ON w.id = p.worker_id AND w.client_id = p.client_id
     LEFT JOIN salary_amounts sa
       ON sa.worker_id = w.id
      AND sa.client_id = w.client_id
      AND sa.valid_to IS NULL
     WHERE p.import_id = $1 AND p.client_id = $2
     ORDER BY p.device_name, p.device_user_id`,
    [importId, clientId]
  );
  const punchRes = await db.query(
    `SELECT ap.id, ap.device_user_id, ap.device_name, ap.punched_at, ap.punch_status,
            ap.source, ap.ignored, ap.method
     FROM attendance_import_punches link
     JOIN attendance_punches ap ON ap.id = link.punch_id AND ap.client_id = link.client_id
     WHERE link.import_id = $1 AND link.client_id = $2
     ORDER BY ap.punched_at, ap.device_user_id`,
    [importId, clientId]
  );
  const previousRes = await db.query(
    `SELECT device_user_id, work_date::text AS work_date, resolution, status
     FROM attendance_days
     WHERE import_id = $1 AND client_id = $2`,
    [importId, clientId]
  );
  const previous = new Map(
    previousRes.rows.map((row) => [`${row.device_user_id}|${row.work_date}`, row])
  );

  const punchesByPersonDate = new Map();
  for (const punch of punchRes.rows) {
    if (punch.ignored) continue;
    const date = costaRicaDate(punch.punched_at);
    const key = `${punch.device_user_id}|${date}`;
    if (!punchesByPersonDate.has(key)) punchesByPersonDate.set(key, []);
    punchesByPersonDate.get(key).push(punch);
  }

  await db.query(
    `DELETE FROM attendance_days WHERE import_id = $1 AND client_id = $2`,
    [importId, clientId]
  );

  const dates = eachDate(header.observed_from, header.observed_to);
  for (const person of peopleRes.rows) {
    const datesWithPunches = new Set();
    for (const key of punchesByPersonDate.keys()) {
      if (key.startsWith(`${person.device_user_id}|`)) datesWithPunches.add(key.split('|')[1]);
    }
    const datesToBuild = new Set(datesWithPunches);
    if (person.worker_id) {
      for (const date of dates) {
        if (!isWeekday(date)) continue;
        const holiday = findHoliday(date, holidays);
        if (holiday && holiday.pay_kind === 'obligatorio') continue;
        if (!datesWithPunches.has(date)) datesToBuild.add(date);
      }
    }

    for (const date of [...datesToBuild].sort()) {
      const dayPunches = punchesByPersonDate.get(`${person.device_user_id}|${date}`) || [];
      const prior = previous.get(`${person.device_user_id}|${date}`);
      let status = 'sin_marca';
      let reviewReason = 'No hay marcas este día.';
      let resolution = prior?.resolution === 'permiso' || prior?.resolution === 'ausencia' ? prior.resolution : null;
      let workedMinutes = 0;
      let pairs = [];

      if (dayPunches.length) {
        const built = buildDayFromPunches(dayPunches);
        pairs = built.pairs;
        if (built.status === 'completa') {
          status = 'completa';
          reviewReason = null;
          resolution = 'horas';
          workedMinutes = built.worked_minutes;
        } else if (resolution === 'permiso' || resolution === 'ausencia') {
          status = resolution;
          reviewReason = built.review_reason;
        } else {
          status = 'revision';
          reviewReason = built.review_reason;
          resolution = null;
        }
      } else if (resolution === 'permiso' || resolution === 'ausencia') {
        status = resolution;
        reviewReason = null;
      }

      const hours = roundHours(workedMinutes / 60);
      let ordinaryHours = 0;
      let extraHours = 0;
      let holidayHours = 0;
      let holidayExtraHours = 0;
      let amount = 0;
      let payrollKind = null;
      let payrollExtra = null;

      if (status === 'completa' && person.worker_id && person.worker_type === 'ocasional' && person.hourly_rate != null) {
        const parts = splitOccasionalHours({
          hours,
          date,
          holidays,
          hourlyRate: person.hourly_rate,
        });
        for (const part of parts) {
          if (part.pay_kind === 'ordinaria') ordinaryHours = part.qty;
          if (part.pay_kind === 'extra') extraHours = part.qty;
          if (part.pay_kind === 'feriado') holidayHours = part.qty;
          if (part.pay_kind === 'extra_feriado') holidayExtraHours = part.qty;
        }
        amount = occasionalAmount(parts);
      }

      if (status === 'completa' && person.worker_id && person.worker_type === 'fijo') {
        const monthly = person.monthly_amount != null ? person.monthly_amount : person.pay_rate;
        if (monthly != null) {
          const priced = fixedClockPay({
            hours,
            date,
            holidays,
            monthlyAmount: monthly,
          });
          ordinaryHours = priced.covered_hours;
          extraHours = priced.payroll_day_kind === 'normal' ? priced.payroll_extra_hours : 0;
          holidayHours = priced.payroll_day_kind === 'holiday' ? priced.covered_hours : 0;
          holidayExtraHours = priced.payroll_day_kind === 'holiday' ? priced.payroll_extra_hours : 0;
          amount = priced.amount;
          payrollKind = priced.payroll_day_kind;
          payrollExtra = priced.payroll_extra_hours;
        }
      }

      await db.query(
        `INSERT INTO attendance_days (
           client_id, import_id, device_user_id, worker_id, work_date, status, review_reason, resolution,
           worked_minutes, ordinary_hours, extra_hours, holiday_hours, holiday_extra_hours,
           payroll_day_kind, payroll_extra_hours, amount, pairs
         )
         VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb)`,
        [
          clientId,
          importId,
          person.device_user_id,
          person.worker_id,
          date,
          status,
          reviewReason,
          resolution,
          workedMinutes,
          ordinaryHours,
          extraHours,
          holidayHours,
          holidayExtraHours,
          payrollKind,
          payrollExtra,
          amount,
          JSON.stringify(pairs),
        ]
      );
    }
  }
}

async function getImportDetail(db, clientId, importId) {
  const header = await loadImport(db, clientId, importId);
  if (!header) httpError('No se encontró esa carga del reloj.', 404);

  const workersRes = await db.query(
    `SELECT id, worker_type, first_name, last_name_1, last_name_2, clock_user_id, pay_rate, is_active
     FROM workers
     WHERE client_id = $1 AND is_active = true
     ORDER BY first_name, last_name_1`,
    [clientId]
  );
  const peopleRes = await db.query(
    `SELECT p.device_user_id, p.device_name, p.worker_id, p.hourly_rate,
            w.worker_type, w.first_name, w.last_name_1, w.last_name_2, w.pay_rate, w.clock_user_id,
            sa.monthly_amount, sa.ordinary_hour, sa.extra_hour, sa.holiday_hour, sa.holiday_extra_hour
     FROM attendance_import_people p
     LEFT JOIN workers w ON w.id = p.worker_id AND w.client_id = p.client_id
     LEFT JOIN salary_amounts sa
       ON sa.worker_id = w.id AND sa.client_id = w.client_id AND sa.valid_to IS NULL
     WHERE p.import_id = $1 AND p.client_id = $2
     ORDER BY p.device_name, p.device_user_id`,
    [importId, clientId]
  );
  const daysRes = await db.query(
    `SELECT id, device_user_id, worker_id, work_date::text AS work_date, status, review_reason, resolution,
            worked_minutes, ordinary_hours, extra_hours, holiday_hours, holiday_extra_hours,
            payroll_day_kind, payroll_extra_hours, amount, pairs
     FROM attendance_days
     WHERE import_id = $1 AND client_id = $2
     ORDER BY work_date, device_user_id`,
    [importId, clientId]
  );
  const punchesRes = await db.query(
    `SELECT ap.id, ap.device_user_id, ap.device_name, ap.punched_at, ap.punch_status,
            ap.method, ap.source, ap.ignored, ap.ignore_reason
     FROM attendance_import_punches link
     JOIN attendance_punches ap ON ap.id = link.punch_id AND ap.client_id = link.client_id
     WHERE link.import_id = $1 AND link.client_id = $2
     ORDER BY ap.punched_at, ap.device_user_id`,
    [importId, clientId]
  );
  const ratesRes = await db.query(
    `SELECT DISTINCT ON (worker_id) worker_id, rate_applied
     FROM labor_entries
     WHERE client_id = $1 AND is_active = true AND unit = 'hora'
     ORDER BY worker_id, work_date DESC, created_at DESC`,
    [clientId]
  );
  const lastRate = new Map(ratesRes.rows.map((row) => [row.worker_id, row.rate_applied]));

  const workers = workersRes.rows.map((row) => ({
    id: row.id,
    worker_type: row.worker_type,
    clock_user_id: row.clock_user_id,
    display_name: workerName(row),
    pay_rate: row.pay_rate,
  }));

  const people = peopleRes.rows.map((row) => {
    const monthly = row.monthly_amount != null ? Number(row.monthly_amount) : (row.pay_rate != null ? Number(row.pay_rate) : null);
    const rates = row.worker_type === 'fijo' && monthly != null ? deriveRates(monthly) : null;
    const suggestion = workers.find((worker) => {
      const clock = String(row.device_name || '').trim().toLowerCase();
      const name = worker.display_name.toLowerCase();
      return clock && (name === clock || name.startsWith(`${clock} `) || name.includes(clock));
    });
    return {
      device_user_id: row.device_user_id,
      device_name: row.device_name,
      worker_id: row.worker_id,
      worker_name: row.worker_id ? workerName(row) : null,
      worker_type: row.worker_type,
      hourly_rate: row.hourly_rate != null ? Number(row.hourly_rate) : (row.worker_id ? Number(lastRate.get(row.worker_id) || '') || null : null),
      suggested_worker_id: row.worker_id ? null : (suggestion ? suggestion.id : null),
      suggested_worker_name: row.worker_id ? null : (suggestion ? suggestion.display_name : null),
      monthly_amount: monthly,
      rates,
    };
  });

  const punches = punchesRes.rows.map((row) => ({
    ...row,
    work_date: costaRicaDate(row.punched_at),
    punched_at: new Date(row.punched_at).toISOString(),
  }));

  const manual = punches.filter((row) => row.source === 'manual' && !row.ignored);
  const manualByPerson = {};
  for (const punch of manual) {
    const person = people.find((row) => row.device_user_id === punch.device_user_id);
    const label = person?.worker_name || punch.device_name;
    manualByPerson[label] = (manualByPerson[label] || 0) + 1;
  }

  return {
    ...header,
    people,
    workers,
    days: daysRes.rows.map((row) => ({
      ...row,
      ordinary_hours: Number(row.ordinary_hours),
      extra_hours: Number(row.extra_hours),
      holiday_hours: Number(row.holiday_hours),
      holiday_extra_hours: Number(row.holiday_extra_hours),
      payroll_extra_hours: row.payroll_extra_hours == null ? null : Number(row.payroll_extra_hours),
      amount: Number(row.amount),
      worked_hours: roundHours(Number(row.worked_minutes) / 60),
    })),
    punches,
    manual_punches: manual.map((punch) => ({
      device_user_id: punch.device_user_id,
      device_name: punch.device_name,
      worker_name: people.find((row) => row.device_user_id === punch.device_user_id)?.worker_name || null,
      punched_at: punch.punched_at,
      punch_status: punch.punch_status,
    })),
    manual_by_person: manualByPerson,
  };
}

async function getImport({ clientId, importId }) {
  return withTenantTransaction(clientId, async (db) => {
    await rebuildIfOpen(db, clientId, importId);
    return getImportDetail(db, clientId, importId);
  });
}

async function rebuildIfOpen(db, clientId, importId) {
  const header = await loadImport(db, clientId, importId);
  if (!header) httpError('No se encontró esa carga del reloj.', 404);
  if (header.status === 'abierto') await rebuildDays(db, clientId, importId);
}

async function importXml({ clientId, userId, fileName, xmlText }) {
  const parsed = parseAttendanceXml(xmlText);
  const sha = crypto.createHash('sha256').update(String(xmlText), 'utf8').digest('hex');
  const cleanName = String(fileName || 'marcas.xml').trim().slice(0, 180) || 'marcas.xml';

  return withTenantTransaction(clientId, async (db) => {
    const existing = await db.query(
      `SELECT id FROM attendance_imports WHERE client_id = $1 AND file_sha256 = $2`,
      [clientId, sha]
    );
    if (existing.rows[0]) {
      await rebuildIfOpen(db, clientId, existing.rows[0].id);
      const detail = await getImportDetail(db, clientId, existing.rows[0].id);
      return { ...detail, reused: true };
    }

    const inserted = await db.query(
      `INSERT INTO attendance_imports (
         client_id, file_name, file_sha256, period_from, period_to, observed_from, observed_to,
         punch_count, created_by_user_id
       )
       VALUES ($1, $2, $3, $4::date, $5::date, $6::date, $7::date, $8, $9)
       RETURNING id`,
      [
        clientId,
        cleanName,
        sha,
        parsed.period_from,
        parsed.period_to,
        parsed.observed_from,
        parsed.observed_to,
        parsed.punches.length,
        userId,
      ]
    );
    const importId = inserted.rows[0].id;

    const people = new Map();
    for (const punch of parsed.punches) {
      if (!people.has(punch.device_user_id)) {
        people.set(punch.device_user_id, punch.device_name);
      }
      const found = await db.query(
        `SELECT id FROM attendance_punches
         WHERE client_id = $1
           AND device_user_id = $2
           AND punched_at = $3::timestamptz
           AND punch_status = $4`,
        [clientId, punch.device_user_id, punch.punched_at, punch.punch_status]
      );
      let punchId = found.rows[0]?.id;
      if (!punchId) {
        const created = await db.query(
          `INSERT INTO attendance_punches (
             client_id, device_user_id, device_name, punched_at, punch_status, method, source, created_by_user_id
           )
           VALUES ($1, $2, $3, $4::timestamptz, $5, $6, 'xml', $7)
           RETURNING id`,
          [
            clientId,
            punch.device_user_id,
            punch.device_name,
            punch.punched_at,
            punch.punch_status,
            punch.method,
            userId,
          ]
        );
        punchId = created.rows[0].id;
      }
      await db.query(
        `INSERT INTO attendance_import_punches (client_id, import_id, punch_id)
         VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [clientId, importId, punchId]
      );
    }

    for (const [deviceUserId, deviceName] of people.entries()) {
      const worker = await db.query(
        `SELECT id FROM workers
         WHERE client_id = $1 AND clock_user_id = $2 AND is_active = true
         LIMIT 1`,
        [clientId, deviceUserId]
      );
      await db.query(
        `INSERT INTO attendance_import_people (
           client_id, import_id, device_user_id, device_name, worker_id
         )
         VALUES ($1, $2, $3, $4, $5)`,
        [clientId, importId, deviceUserId, deviceName, worker.rows[0]?.id || null]
      );
    }

    await rebuildDays(db, clientId, importId);
    return getImportDetail(db, clientId, importId);
  });
}

async function mapPerson({ clientId, importId, deviceUserId, workerId, hourlyRate }) {
  return withTenantTransaction(clientId, async (db) => {
    await assertOpen(db, clientId, importId);
    const person = await db.query(
      `SELECT device_user_id FROM attendance_import_people
       WHERE import_id = $1 AND client_id = $2 AND device_user_id = $3`,
      [importId, clientId, deviceUserId]
    );
    if (!person.rows[0]) httpError('Ese ID del reloj no está en esta carga.', 404);

    let cleanWorkerId = workerId ? String(workerId).trim() : null;
    if (cleanWorkerId) {
      const worker = await db.query(
        `SELECT id, clock_user_id FROM workers
         WHERE id = $1 AND client_id = $2 AND is_active = true`,
        [cleanWorkerId, clientId]
      );
      if (!worker.rows[0]) httpError('Trabajador no encontrado o inactivo.', 409);
      const taken = await db.query(
        `SELECT id FROM workers
         WHERE client_id = $1 AND clock_user_id = $2 AND id <> $3
         LIMIT 1`,
        [clientId, deviceUserId, cleanWorkerId]
      );
      if (taken.rows[0]) httpError('Ese ID del reloj ya está asignado a otro trabajador.', 409);
      await db.query(
        `UPDATE workers
         SET clock_user_id = $3, updated_at = NOW()
         WHERE id = $1 AND client_id = $2`,
        [cleanWorkerId, clientId, deviceUserId]
      );
    }

    let rate = null;
    if (hourlyRate !== undefined && hourlyRate !== null && String(hourlyRate).trim() !== '') {
      rate = Number(String(hourlyRate).replace(',', '.'));
      if (!Number.isFinite(rate) || rate < 0) httpError('La tarifa por hora no es válida.');
    }

    await db.query(
      `UPDATE attendance_import_people
       SET worker_id = $4,
           hourly_rate = COALESCE($5, hourly_rate)
       WHERE import_id = $1 AND client_id = $2 AND device_user_id = $3`,
      [importId, clientId, deviceUserId, cleanWorkerId, rate]
    );
    await rebuildDays(db, clientId, importId);
    return getImportDetail(db, clientId, importId);
  });
}

async function addManualPunch({ clientId, userId, importId, deviceUserId, workDate, time, punchStatus }) {
  const status = String(punchStatus || '').trim();
  if (status !== 'entrada' && status !== 'salida') httpError('Indique si la marca manual es entrada o salida.');
  const date = String(workDate || '').trim();
  const clock = String(time || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) httpError('Indique la fecha de la marca.');
  if (!/^\d{2}:\d{2}$/.test(clock)) httpError('Indique la hora como HH:MM.');
  const punchedAt = `${date}T${clock}:00-06:00`;

  return withTenantTransaction(clientId, async (db) => {
    await assertOpen(db, clientId, importId);
    const person = await db.query(
      `SELECT device_name FROM attendance_import_people
       WHERE import_id = $1 AND client_id = $2 AND device_user_id = $3`,
      [importId, clientId, deviceUserId]
    );
    if (!person.rows[0]) httpError('Ese ID del reloj no está en esta carga.', 404);

    const existing = await db.query(
      `SELECT id FROM attendance_punches
       WHERE client_id = $1 AND device_user_id = $2 AND punched_at = $3::timestamptz AND punch_status = $4`,
      [clientId, deviceUserId, punchedAt, status]
    );
    if (existing.rows[0]) httpError('Esa marca ya está registrada.', 409);

    const created = await db.query(
      `INSERT INTO attendance_punches (
         client_id, device_user_id, device_name, punched_at, punch_status, method, source, created_by_user_id
       )
       VALUES ($1, $2, $3, $4::timestamptz, $5, 'manual', 'manual', $6)
       RETURNING id`,
      [clientId, deviceUserId, person.rows[0].device_name, punchedAt, status, userId]
    );
    await db.query(
      `INSERT INTO attendance_import_punches (client_id, import_id, punch_id)
       VALUES ($1, $2, $3)`,
      [clientId, importId, created.rows[0].id]
    );
    await db.query(
      `UPDATE attendance_days
       SET resolution = NULL
       WHERE import_id = $1 AND client_id = $2 AND device_user_id = $3 AND work_date = $4::date`,
      [importId, clientId, deviceUserId, date]
    );
    await rebuildDays(db, clientId, importId);
    return getImportDetail(db, clientId, importId);
  });
}

async function ignorePunch({ clientId, importId, punchId, reason }) {
  return withTenantTransaction(clientId, async (db) => {
    await assertOpen(db, clientId, importId);
    const linked = await db.query(
      `SELECT ap.id
       FROM attendance_import_punches link
       JOIN attendance_punches ap ON ap.id = link.punch_id AND ap.client_id = link.client_id
       WHERE link.import_id = $1 AND link.client_id = $2 AND ap.id = $3`,
      [importId, clientId, punchId]
    );
    if (!linked.rows[0]) httpError('Esa marca no está en esta carga.', 404);
    await db.query(
      `UPDATE attendance_punches
       SET ignored = true, ignore_reason = $3
       WHERE id = $1 AND client_id = $2`,
      [punchId, clientId, String(reason || 'Marca descartada por el administrador.').slice(0, 180)]
    );
    await rebuildDays(db, clientId, importId);
    return getImportDetail(db, clientId, importId);
  });
}

async function resolveDay({ clientId, importId, dayId, resolution }) {
  const clean = String(resolution || '').trim();
  if (clean !== 'permiso' && clean !== 'ausencia') {
    httpError('Confirme el día como permiso o ausencia.');
  }
  return withTenantTransaction(clientId, async (db) => {
    await assertOpen(db, clientId, importId);
    const day = await db.query(
      `SELECT id, status FROM attendance_days
       WHERE id = $1 AND import_id = $2 AND client_id = $3`,
      [dayId, importId, clientId]
    );
    if (!day.rows[0]) httpError('No se encontró ese día.', 404);
    if (day.rows[0].status === 'completa') httpError('Ese día ya tiene la jornada completa.');
    await db.query(
      `UPDATE attendance_days
       SET resolution = $4, status = $4
       WHERE id = $1 AND import_id = $2 AND client_id = $3`,
      [dayId, importId, clientId, clean]
    );
    await rebuildDays(db, clientId, importId);
    return getImportDetail(db, clientId, importId);
  });
}

async function closeImport({ clientId, userId, importId }) {
  return withTenantTransaction(clientId, async (db) => {
    const header = await assertOpen(db, clientId, importId);
    await rebuildDays(db, clientId, importId);
    const detail = await getImportDetail(db, clientId, importId);

    const unmapped = detail.people.filter((person) => !person.worker_id);
    if (unmapped.length) {
      httpError(`Falta unir ${unmapped.length} ID del reloj con un trabajador.`, 409);
    }
    const openDays = detail.days.filter((day) => day.status === 'revision' || day.status === 'sin_marca');
    if (openDays.length) {
      httpError('Hay días incompletos. Confirme la hora que faltó, un permiso o una ausencia antes de cerrar.', 409);
    }

    for (const person of detail.people) {
      if (person.worker_type === 'ocasional') {
        const worked = detail.days.some((day) => day.device_user_id === person.device_user_id && day.status === 'completa');
        if (worked && (person.hourly_rate == null || Number(person.hourly_rate) < 0)) {
          httpError(`Indique la tarifa por hora de ${person.worker_name || person.device_name}.`, 409);
        }
      }
      if (person.worker_type === 'fijo' && (person.monthly_amount == null || Number(person.monthly_amount) < 0)) {
        httpError(`Defina el salario mensual de ${person.worker_name || person.device_name}.`, 409);
      }
    }

    for (const day of detail.days) {
      if (day.status !== 'completa') continue;
      const person = detail.people.find((row) => row.device_user_id === day.device_user_id);
      if (!person) continue;
      const paid = await db.query(
        `SELECT id FROM payroll_slips
         WHERE client_id = $1 AND worker_id = $2 AND status = 'pagada'
           AND period_from <= $3::date AND period_to >= $3::date
         LIMIT 1`,
        [clientId, person.worker_id, day.work_date]
      );
      if (paid.rows[0]) httpError(`Hay una planilla pagada que cubre el ${day.work_date} de ${person.worker_name}.`, 409);
    }

    const manual = detail.manual_punches;
    const names = Object.entries(detail.manual_by_person)
      .map(([name, count]) => `${name} (${count})`)
      .join(', ');
    const summary = manual.length
      ? `Informe cerrado. Marcas manuales: ${manual.length}. ${names}.`
      : 'Informe cerrado. No hubo marcas manuales.';

    await db.query(
      `UPDATE attendance_imports
       SET status = 'cerrado',
           closed_at = NOW(),
           closed_by_user_id = $3,
           manual_punch_count = $4,
           close_summary = $5,
           updated_at = NOW()
       WHERE id = $1 AND client_id = $2`,
      [importId, clientId, userId, manual.length, summary]
    );

    const closed = await getImportDetail(db, clientId, importId);
    return { ...closed, file_name: header.file_name };
  });
}

async function getMeta({ clientId }) {
  return withTenantTransaction(clientId, async (db) => {
    const holidays = await loadHolidays(db, clientId);
    const workers = await db.query(
      `SELECT id, worker_type, first_name, last_name_1, last_name_2
       FROM workers
       WHERE client_id = $1 AND is_active = true
       ORDER BY first_name, last_name_1`,
      [clientId]
    );
    return {
      holidays: holidays.map((row) => ({
        name: row.name,
        month: Number(row.month),
        day: Number(row.day),
        year: row.year == null ? null : Number(row.year),
        pay_kind: row.pay_kind,
      })),
      workers: workers.rows.map((row) => ({
        id: row.id,
        worker_type: row.worker_type,
        display_name: workerName(row),
      })),
    };
  });
}

async function summarizePeriod({ clientId, fromDate, toDate, workerId }) {
  const from = String(fromDate || '').slice(0, 10);
  const to = String(toDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    httpError('Indique el periodo desde y hasta.');
  }
  if (from > to) httpError('La fecha desde no puede ser posterior a la fecha hasta.');

  return withTenantTransaction(clientId, async (db) => {
    const values = [clientId, from, to];
    let workerClause = '';
    if (workerId) {
      values.push(workerId);
      workerClause = `AND d.worker_id = $4`;
    }
    const res = await db.query(
      `SELECT DISTINCT ON (d.worker_id, d.work_date)
              d.worker_id,
              d.work_date::text AS work_date,
              d.status,
              d.worked_minutes,
              d.ordinary_hours,
              d.extra_hours,
              d.holiday_hours,
              d.holiday_extra_hours,
              d.amount,
              w.worker_type,
              w.first_name, w.last_name_1, w.last_name_2
       FROM attendance_days d
       JOIN attendance_imports i ON i.id = d.import_id AND i.client_id = d.client_id
       JOIN workers w ON w.id = d.worker_id AND w.client_id = d.client_id
       WHERE d.client_id = $1
         AND i.status = 'cerrado'
         AND d.worker_id IS NOT NULL
         AND d.work_date >= $2::date
         AND d.work_date <= $3::date
         ${workerClause}
       ORDER BY d.worker_id, d.work_date, i.closed_at DESC NULLS LAST, i.created_at DESC`,
      values
    );

    const byWorker = new Map();
    for (const row of res.rows) {
      if (!byWorker.has(row.worker_id)) {
        byWorker.set(row.worker_id, {
          worker_id: row.worker_id,
          worker_name: workerName(row),
          worker_type: row.worker_type,
          days_worked: 0,
          days_absent: 0,
          hours: 0,
          ordinary_hours: 0,
          extra_hours: 0,
          holiday_hours: 0,
          amount: 0,
        });
      }
      const item = byWorker.get(row.worker_id);
      if (row.status === 'completa') {
        item.days_worked += 1;
        item.hours += Number(row.worked_minutes || 0) / 60;
        item.ordinary_hours += Number(row.ordinary_hours || 0);
        item.extra_hours += Number(row.extra_hours || 0) + Number(row.holiday_extra_hours || 0);
        item.holiday_hours += Number(row.holiday_hours || 0);
        item.amount += Number(row.amount || 0);
      } else if (row.status === 'ausencia' || row.status === 'permiso') {
        item.days_absent += 1;
      }
    }

    const workers = [...byWorker.values()].map((row) => ({
      ...row,
      hours: Math.round(row.hours * 100) / 100,
      ordinary_hours: Math.round(row.ordinary_hours * 100) / 100,
      extra_hours: Math.round(row.extra_hours * 100) / 100,
      holiday_hours: Math.round(row.holiday_hours * 100) / 100,
      amount: Math.round(row.amount * 100) / 100,
    }));
    workers.sort((a, b) => a.worker_name.localeCompare(b.worker_name, 'es'));
    const totalAmount = Math.round(workers.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
    return { from_date: from, to_date: to, workers, total_amount: totalAmount };
  });
}

async function suggestedHourLines({ clientId, workerId, fromDate, toDate }) {
  return withTenantTransaction(clientId, async (db) => {
    const res = await db.query(
      `SELECT d.work_date::text AS work_date, d.payroll_day_kind AS day_kind, d.payroll_extra_hours AS extra_hours
       FROM attendance_days d
       JOIN attendance_imports i ON i.id = d.import_id AND i.client_id = d.client_id
       WHERE d.client_id = $1
         AND d.worker_id = $2
         AND i.status = 'cerrado'
         AND d.status = 'completa'
         AND d.payroll_day_kind IS NOT NULL
         AND d.work_date >= $3::date
         AND d.work_date <= $4::date
       ORDER BY d.work_date`,
      [clientId, workerId, fromDate, toDate]
    );
    const byDate = new Map();
    for (const row of res.rows) {
      byDate.set(row.work_date, {
        work_date: row.work_date,
        day_kind: row.day_kind,
        extra_hours: Number(row.extra_hours || 0),
      });
    }
    return [...byDate.values()];
  });
}

module.exports = {
  listImports,
  getImport,
  importXml,
  mapPerson,
  addManualPunch,
  ignorePunch,
  resolveDay,
  closeImport,
  suggestedHourLines,
  getMeta,
  summarizePeriod,
};
