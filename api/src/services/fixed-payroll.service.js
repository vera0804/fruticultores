const { withTenantTransaction } = require('../db/tenantTxn');
const {
  deriveRates,
  addDays,
  describeQuincena,
  splitSalarySegments,
  lineAmount,
  priceHours,
  resolveFixedDayKind,
  vacationSnapshot,
  employeeDeductionConcepts,
  settleQuincenaTax,
  netPayAmount,
  aguinaldoProvisionAmount,
  aguinaldoCycle,
  round2,
  DEFAULT_TAX_BRACKETS_2026,
} = require('./fixed-payroll-math');

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

async function listSalaries(db, clientId, workerId) {
  const res = await db.query(
    `SELECT id, valid_from::text AS valid_from, valid_to::text AS valid_to,
            monthly_amount::text AS monthly_amount,
            daily_rate::text AS daily_rate,
            ordinary_hour::text AS ordinary_hour,
            extra_hour::text AS extra_hour,
            holiday_hour::text AS holiday_hour,
            holiday_extra_hour::text AS holiday_extra_hour
     FROM salary_amounts
     WHERE client_id = $1
       AND worker_id = $2
     ORDER BY valid_from ASC`,
    [clientId, workerId]
  );
  return res.rows;
}

async function syncSalaryAmount(db, { clientId, workerId, userId, monthly, validFrom }) {
  const rates = deriveRates(monthly);
  const rows = await listSalaries(db, clientId, workerId);
  const sameStart = rows.find((row) => row.valid_from === validFrom);
  if (sameStart) {
    await db.query(
      `UPDATE salary_amounts
       SET monthly_amount = $3,
           daily_rate = $4,
           ordinary_hour = $5,
           extra_hour = $6,
           holiday_hour = $7,
           holiday_extra_hour = $8,
           updated_by_user_id = $9,
           updated_at = now()
       WHERE id = $1
         AND client_id = $2`,
      [
        sameStart.id,
        clientId,
        rates.monthly_amount,
        rates.daily_rate,
        rates.ordinary_hour,
        rates.extra_hour,
        rates.holiday_hour,
        rates.holiday_extra_hour,
        userId || null,
      ]
    );
    return;
  }
  const overlap = rows.find((row) => row.valid_from < validFrom && (row.valid_to == null || row.valid_to >= validFrom));
  if (overlap && overlap.valid_to && overlap.valid_to >= validFrom) {
    httpError('Ese salario se traslapa con uno que ya cerró.', 409);
  }
  const later = rows.find((row) => row.valid_from > validFrom);
  if (later) {
    httpError('Ya hay un salario posterior. Use una vigencia que no se cruce.', 409);
  }
  if (overlap && overlap.valid_to == null) {
    const previousEnd = addDays(validFrom, -1);
    if (previousEnd < overlap.valid_from) {
      httpError('La vigencia nueva debe ser posterior al salario abierto.', 409);
    }
    await db.query(
      `UPDATE salary_amounts
       SET valid_to = $3::date,
           updated_by_user_id = $4,
           updated_at = now()
       WHERE id = $1
         AND client_id = $2`,
      [overlap.id, clientId, previousEnd, userId || null]
    );
  }
  await db.query(
    `INSERT INTO salary_amounts (
       client_id, worker_id, valid_from, monthly_amount,
       daily_rate, ordinary_hour, extra_hour, holiday_hour, holiday_extra_hour,
       created_by_user_id, updated_by_user_id
     )
     VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $10)`,
    [
      clientId,
      workerId,
      validFrom,
      rates.monthly_amount,
      rates.daily_rate,
      rates.ordinary_hour,
      rates.extra_hour,
      rates.holiday_hour,
      rates.holiday_extra_hour,
      userId || null,
    ]
  );
}

async function loadTaxBrackets(db, clientId, year) {
  const res = await db.query(
    `SELECT b.from_amount, b.to_amount, b.rate
     FROM tax_brackets b
     JOIN tax_configurations c ON c.id = b.configuration_id AND c.client_id = b.client_id
     WHERE b.client_id = $1
       AND c.tax_year = $2
     ORDER BY b.sort_order, b.from_amount`,
    [clientId, year]
  );
  return res.rows.length ? res.rows : DEFAULT_TAX_BRACKETS_2026;
}

function readHourLines(value) {
  if (value == null) return null;
  if (!Array.isArray(value)) httpError('Las horas adicionales deben enviarse en una lista.', 400);
  return value.map((line) => ({
    work_date: String(line.work_date || line.workDate || '').slice(0, 10),
    day_kind: line.day_kind || line.dayKind,
    extra_hours: line.extra_hours ?? line.extraHours ?? 0,
  }));
}

async function computeFixedQuincena({
  db,
  clientId,
  workerId,
  periodFrom,
  periodTo,
  bonusAmount,
  hourLines,
  hiredOn,
}) {
  const quincena = describeQuincena(periodFrom, periodTo);
  if (!quincena) {
    httpError('La planilla fija es quincenal: del 1 al 15, o del 16 al último día del mes.', 400);
  }
  const salaries = await listSalaries(db, clientId, workerId);
  if (!salaries.length) {
    httpError('Defina el salario mensual y su vigencia en la ficha del trabajador fijo.', 409);
  }
  const { base, segments } = splitSalarySegments(salaries, periodFrom, periodTo, quincena.days);
  const salaryOnDate = (date) => {
    const salary = salaries.find((row) => row.valid_from <= date && (row.valid_to == null || row.valid_to >= date));
    if (!salary) httpError(`No hay salario vigente el ${date}.`, 409);
    return salary;
  };
  const inputLines = (hourLines || []).filter((line) => line.work_date);
  inputLines.forEach((line) => {
    if (line.work_date < periodFrom || line.work_date > periodTo) {
      httpError(`La fecha ${line.work_date} no está en esta quincena.`, 400);
    }
  });
  const holidayRes = await db.query(
    `SELECT name, month, day, year, pay_kind
     FROM holidays
     WHERE client_id = $1
     ORDER BY month, day, year NULLS FIRST, name`,
    [clientId]
  );
  const resolvedLines = inputLines.map((line) => ({
    ...line,
    day_kind: resolveFixedDayKind(line, holidayRes.rows),
  }));
  const priced = priceHours(resolvedLines, salaryOnDate);
  const bonus = round2(bonusAmount || 0);
  if (bonus < 0) httpError('El bono no puede ser negativo.', 400);
  const gross = round2(base + bonus + priced.hoursAmount);

  const ruleRes = await db.query(
    `SELECT id,
            employer_ccss_pct_of_gross,
            employer_other_pct_of_gross,
            employee_pct_of_gross,
            employee_sem_pct,
            employee_ivm_pct,
            employee_popular_pct
     FROM payroll_nomina_contribution_rules
     WHERE client_id = $1
       AND is_active = true
       AND valid_from <= $2::date
       AND (valid_to IS NULL OR valid_to >= $2::date)
     ORDER BY valid_from DESC
     LIMIT 1`,
    [clientId, segments[0].segment_from]
  );
  const rule = ruleRes.rows[0];
  if (!rule) {
    httpError('No hay una regla de nómina vigente al inicio de la quincena.', 409);
  }
  const extras = await db.query(
    `SELECT side, name, pct, sort_order
     FROM payroll_nomina_extra_lines
     WHERE client_id = $1
       AND rule_id = $2
     ORDER BY sort_order, name`,
    [clientId, rule.id]
  );
  const employeePlan = employeeDeductionConcepts(rule);
  const detailedEmployee = employeePlan.detailed;
  const employeeConcepts = employeePlan.concepts;
  extras.rows.filter((row) => row.side === 'employee').forEach((row) => {
    employeeConcepts.push({ name: row.name, pct: Number(row.pct) });
  });
  const employerConcepts = [
    { name: 'Patrono CCSS', pct: Number(rule.employer_ccss_pct_of_gross || 0) },
    { name: 'Patrono otros pagos', pct: Number(rule.employer_other_pct_of_gross || 0) },
  ];
  extras.rows.filter((row) => row.side === 'employer').forEach((row) => {
    employerConcepts.push({ name: row.name, pct: Number(row.pct) });
  });
  const deductionLines = [];
  employeeConcepts.forEach((concept, index) => {
    deductionLines.push({
      side: 'employee',
      name: concept.name,
      pct: concept.pct,
      amount: lineAmount(gross, concept.pct),
      sort_order: index,
    });
  });
  employerConcepts.forEach((concept, index) => {
    deductionLines.push({
      side: 'employer',
      name: concept.name,
      pct: concept.pct,
      amount: lineAmount(gross, concept.pct),
      sort_order: index,
    });
  });
  const employeeTotal = round2(
    deductionLines.filter((line) => line.side === 'employee').reduce((sum, line) => sum + line.amount, 0)
  );
  const employerCcss = deductionLines.find((line) => line.name === 'Patrono CCSS')?.amount || 0;
  const employerOther = round2(
    deductionLines
      .filter((line) => line.side === 'employer' && line.name !== 'Patrono CCSS')
      .reduce((sum, line) => sum + line.amount, 0)
  );

  const brackets = await loadTaxBrackets(db, clientId, Number(periodFrom.slice(0, 4)));
  let earlierGross = null;
  let earlierTax = 0;
  if (quincena.which === 2) {
    const first = await db.query(
      `SELECT gross_total, income_tax_amount
       FROM payroll_slips
       WHERE client_id = $1
         AND worker_id = $2
         AND status IN ('calculada', 'pagada')
         AND period_from = $3::date
         AND period_to = $4::date
       LIMIT 1`,
      [clientId, workerId, `${periodFrom.slice(0, 8)}01`, `${periodFrom.slice(0, 8)}15`]
    );
    if (first.rows[0]) {
      earlierGross = first.rows[0].gross_total;
      earlierTax = first.rows[0].income_tax_amount;
    }
  }
  const settled = settleQuincenaTax({ gross, earlierGross, earlierTax, brackets });
  const incomeTaxAmount = settled.incomeTaxAmount;
  const taxAdjustment = settled.taxAdjustment;
  const netPay = netPayAmount(gross, employeeTotal, incomeTaxAmount, taxAdjustment);
  const aguinaldoProvision = aguinaldoProvisionAmount(gross);
  const cycle = aguinaldoCycle(periodFrom);
  const cycleRes = await db.query(
    `SELECT COALESCE(SUM(aguinaldo_provision), 0)::numeric(14,2) AS total
     FROM payroll_slips
     WHERE client_id = $1
       AND worker_id = $2
       AND status IN ('calculada', 'pagada')
       AND period_to >= $3::date
       AND period_from <= $4::date
       AND NOT (period_from = $5::date AND period_to = $6::date)`,
    [clientId, workerId, cycle.from, cycle.to, periodFrom, periodTo]
  );
  const vacation = await vacationBalance(db, {
    clientId,
    workerId,
    hiredOn,
    asOf: periodTo,
    salaries,
  });

  return {
    grossTotal: gross,
    employerCcss,
    employerOther,
    employeeCcss: employeeTotal,
    aguinaldoProvision,
    totalEmployerLiability: round2(gross + employerCcss + employerOther),
    employerCcssPctSnap: Number(rule.employer_ccss_pct_of_gross || 0),
    employerOtherPctSnap: Number(rule.employer_other_pct_of_gross || 0),
    employeePctSnap: detailedEmployee ? null : Number(rule.employee_pct_of_gross || 0),
    nominaRuleId: rule.id,
    lotAllocations: [],
    baseAmount: base,
    bonusAmount: bonus,
    hoursAmount: priced.hoursAmount,
    incomeTaxAmount,
    taxAdjustment,
    netPay,
    vacationDays: vacation.balance_days,
    vacationAmount: vacation.balance_amount,
    segments,
    hourLines: priced.lines,
    deductionLines,
    quincenaDays: quincena.days,
    aguinaldoCycleTotal: round2(Number(cycleRes.rows[0].total) + aguinaldoProvision),
    vacation,
    receivesAguinaldo: true,
    declaresCcss: true,
  };
}

async function replaceSlipDetails(db, clientId, slipId, derived) {
  await db.query(
    `DELETE FROM payroll_slip_segments WHERE payroll_slip_id = $1 AND client_id = $2`,
    [slipId, clientId]
  );
  await db.query(
    `DELETE FROM payroll_slip_hour_lines WHERE payroll_slip_id = $1 AND client_id = $2`,
    [slipId, clientId]
  );
  await db.query(
    `DELETE FROM payroll_slip_deduction_lines WHERE payroll_slip_id = $1 AND client_id = $2`,
    [slipId, clientId]
  );
  for (const segment of derived.segments) {
    await db.query(
      `INSERT INTO payroll_slip_segments (
         client_id, payroll_slip_id, segment_from, segment_to, days, quincena_days, monthly_amount, amount
       )
       VALUES ($1, $2, $3::date, $4::date, $5, $6, $7, $8)`,
      [
        clientId,
        slipId,
        segment.segment_from,
        segment.segment_to,
        segment.days,
        derived.quincenaDays,
        segment.monthly_amount,
        segment.amount,
      ]
    );
  }
  for (const line of derived.hourLines) {
    await db.query(
      `INSERT INTO payroll_slip_hour_lines (
         client_id, payroll_slip_id, work_date, day_kind, extra_hours, ordinary_rate,
         surcharge_amount, extra_amount, display_factor, extra_factor, amount
       )
       VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        clientId,
        slipId,
        line.work_date,
        line.day_kind,
        line.extra_hours,
        line.ordinary_rate,
        line.surcharge_amount,
        line.extra_amount,
        line.display_factor,
        line.extra_factor,
        line.amount,
      ]
    );
  }
  for (const line of derived.deductionLines) {
    await db.query(
      `INSERT INTO payroll_slip_deduction_lines (
         client_id, payroll_slip_id, side, name, pct, amount, sort_order
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [clientId, slipId, line.side, line.name, line.pct, line.amount, line.sort_order]
    );
  }
}

async function loadStoredInputs(db, clientId, slipId) {
  const slip = await db.query(
    `SELECT bonus_amount
     FROM payroll_slips
     WHERE id = $1 AND client_id = $2`,
    [slipId, clientId]
  );
  const hours = await db.query(
    `SELECT work_date::text AS work_date, day_kind, extra_hours
     FROM payroll_slip_hour_lines
     WHERE client_id = $1 AND payroll_slip_id = $2
     ORDER BY work_date`,
    [clientId, slipId]
  );
  return {
    bonusAmount: Number(slip.rows[0]?.bonus_amount || 0),
    hourLines: hours.rows,
  };
}

async function loadSlipDetails(db, clientId, slipId) {
  const segments = await db.query(
    `SELECT segment_from::text AS segment_from, segment_to::text AS segment_to,
            days, quincena_days, monthly_amount, amount
     FROM payroll_slip_segments
     WHERE client_id = $1 AND payroll_slip_id = $2
     ORDER BY segment_from`,
    [clientId, slipId]
  );
  const hours = await db.query(
    `SELECT work_date::text AS work_date, day_kind, extra_hours, ordinary_rate,
            surcharge_amount, extra_amount, display_factor, extra_factor, amount
     FROM payroll_slip_hour_lines
     WHERE client_id = $1 AND payroll_slip_id = $2
     ORDER BY work_date`,
    [clientId, slipId]
  );
  const deductions = await db.query(
    `SELECT side, name, pct, amount, sort_order
     FROM payroll_slip_deduction_lines
     WHERE client_id = $1 AND payroll_slip_id = $2
     ORDER BY side, sort_order`,
    [clientId, slipId]
  );
  return {
    segments: segments.rows,
    hour_lines: hours.rows,
    deduction_lines: deductions.rows,
  };
}

async function vacationBalance(db, { clientId, workerId, hiredOn, asOf, salaries }) {
  const takenRes = await db.query(
    `SELECT COALESCE(SUM(days), 0)::numeric AS days
     FROM vacation_taken
     WHERE client_id = $1
       AND worker_id = $2
       AND taken_on <= $3::date`,
    [clientId, workerId, asOf]
  );
  const salary = (salaries || []).find((row) => row.valid_from <= asOf && (row.valid_to == null || row.valid_to >= asOf));
  return {
    hired_on: hiredOn ? String(hiredOn).slice(0, 10) : null,
    as_of: asOf,
    ...vacationSnapshot({
      hiredOn,
      asOf,
      takenDays: takenRes.rows[0].days,
      dailyRate: salary ? Number(salary.daily_rate) : 0,
    }),
  };
}

async function getVacation(db, { clientId, workerId, asOf }) {
  const worker = await db.query(
    `SELECT hired_on::text AS hired_on, worker_type
     FROM workers
     WHERE id = $1 AND client_id = $2`,
    [workerId, clientId]
  );
  if (!worker.rows[0]) httpError('Trabajador no encontrado.', 404);
  if (worker.rows[0].worker_type !== 'fijo') {
    httpError('Las vacaciones de este cálculo son para el trabajador fijo.', 400);
  }
  const salaries = await listSalaries(db, clientId, workerId);
  const balance = await vacationBalance(db, {
    clientId,
    workerId,
    hiredOn: worker.rows[0].hired_on,
    asOf,
    salaries,
  });
  const taken = await db.query(
    `SELECT id, taken_on::text AS taken_on, days, notes
     FROM vacation_taken
     WHERE client_id = $1 AND worker_id = $2
     ORDER BY taken_on DESC`,
    [clientId, workerId]
  );
  return { ...balance, taken: taken.rows };
}

async function addVacationDays(db, { clientId, workerId, userId, takenOn, days, notes }) {
  const amount = Number(days);
  if (!Number.isFinite(amount) || amount <= 0) httpError('Indique los días disfrutados.', 400);
  const worker = await db.query(
    `SELECT id, worker_type FROM workers WHERE id = $1 AND client_id = $2`,
    [workerId, clientId]
  );
  if (!worker.rows[0] || worker.rows[0].worker_type !== 'fijo') {
    httpError('Solo el trabajador fijo registra vacaciones aquí.', 400);
  }
  await db.query(
    `INSERT INTO vacation_taken (client_id, worker_id, taken_on, days, notes, created_by_user_id)
     VALUES ($1, $2, $3::date, $4, $5, $6)`,
    [clientId, workerId, takenOn, round2(amount), notes || null, userId || null]
  );
}

async function readVacationForClient(args) {
  return withTenantTransaction(args.clientId, (db) => getVacation(db, args));
}

async function recordVacationForClient(args) {
  return withTenantTransaction(args.clientId, async (db) => {
    await addVacationDays(db, args);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
    return getVacation(db, { ...args, asOf: today });
  });
}

module.exports = {
  listSalaries,
  syncSalaryAmount,
  computeFixedQuincena,
  replaceSlipDetails,
  loadStoredInputs,
  loadSlipDetails,
  getVacation,
  addVacationDays,
  readVacationForClient,
  recordVacationForClient,
  readHourLines,
};
