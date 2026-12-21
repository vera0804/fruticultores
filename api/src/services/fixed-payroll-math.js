const DEFAULT_TAX_BRACKETS_2026 = [
  { from_amount: 0, to_amount: 922000, rate: 0 },
  { from_amount: 922000, to_amount: 1352000, rate: 10 },
  { from_amount: 1352000, to_amount: 2373000, rate: 15 },
  { from_amount: 2373000, to_amount: 4745000, rate: 20 },
  { from_amount: 4745000, to_amount: null, rate: 25 },
];

function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function round4(value) {
  return Math.round((Number(value) + Number.EPSILON) * 10000) / 10000;
}

function deriveRates(monthlyAmount) {
  const monthly = Number(monthlyAmount);
  const daily = round4(monthly / 30);
  const ordinary = round4(daily / 8);
  return {
    monthly_amount: round2(monthly),
    daily_rate: daily,
    ordinary_hour: ordinary,
    extra_hour: round4(ordinary * 1.5),
    holiday_hour: round4(ordinary * 2),
    holiday_extra_hour: round4(ordinary * 3),
  };
}

function parseIso(iso) {
  const [year, month, day] = String(iso).slice(0, 10).split('-').map(Number);
  return { year, month, day };
}

function toIso(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDays(iso, count) {
  const { year, month, day } = parseIso(iso);
  const date = new Date(Date.UTC(year, month - 1, day + count));
  return toIso(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function diffDays(fromIso, toIsoDate) {
  const from = parseIso(fromIso);
  const to = parseIso(toIsoDate);
  const start = Date.UTC(from.year, from.month - 1, from.day);
  const end = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((end - start) / 86400000);
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function quincenaBounds(year, month, which) {
  const last = daysInMonth(year, month);
  if (which === 1) {
    return { from: toIso(year, month, 1), to: toIso(year, month, 15), days: 15, which: 1 };
  }
  return {
    from: toIso(year, month, 16),
    to: toIso(year, month, last),
    days: last - 15,
    which: 2,
  };
}

function describeQuincena(fromIso, toIsoDate) {
  const from = parseIso(fromIso);
  const to = parseIso(toIsoDate);
  if (from.year !== to.year || from.month !== to.month) return null;
  const bounds1 = quincenaBounds(from.year, from.month, 1);
  if (fromIso === bounds1.from && toIsoDate === bounds1.to) return bounds1;
  const bounds2 = quincenaBounds(from.year, from.month, 2);
  if (fromIso === bounds2.from && toIsoDate === bounds2.to) return bounds2;
  return null;
}

function salaryCovers(salary, iso) {
  return salary.valid_from <= iso && (salary.valid_to == null || salary.valid_to >= iso);
}

function splitSalarySegments(salaries, fromIso, toIsoDate, quincenaDays) {
  const covered = [];
  let cursor = fromIso;
  while (cursor <= toIsoDate) {
    const salary = salaries.find((row) => salaryCovers(row, cursor));
    if (!salary) {
      cursor = addDays(cursor, 1);
      continue;
    }
    let end = toIsoDate;
    if (salary.valid_to && salary.valid_to < end) end = salary.valid_to;
    const nextStart = salaries
      .map((row) => row.valid_from)
      .filter((date) => date > cursor && date <= end)
      .sort()[0];
    if (nextStart) end = addDays(nextStart, -1);
    const days = diffDays(cursor, end) + 1;
    covered.push({
      segment_from: cursor,
      segment_to: end,
      days,
      monthly_amount: Number(salary.monthly_amount),
      ordinary_hour: Number(salary.ordinary_hour),
      salary,
    });
    cursor = addDays(end, 1);
  }
  if (!covered.length) {
    const err = new Error(`No hay salario vigente entre el ${fromIso} y el ${toIsoDate}.`);
    err.status = 409;
    throw err;
  }
  const single = covered.length === 1 && covered[0].days === quincenaDays;
  const segments = covered.map((segment) => {
    const half = segment.monthly_amount / 2;
    const amount = single ? round2(half) : round2((segment.days / quincenaDays) * half);
    return { ...segment, amount };
  });
  const base = round2(segments.reduce((sum, segment) => sum + segment.amount, 0));
  return { base, segments };
}

function incomeTax(amount, brackets) {
  const rows = (brackets && brackets.length ? brackets : DEFAULT_TAX_BRACKETS_2026)
    .map((row) => ({
      from_amount: Number(row.from_amount),
      to_amount: row.to_amount == null || row.to_amount === '' ? null : Number(row.to_amount),
      rate: Number(row.rate),
    }))
    .sort((a, b) => a.from_amount - b.from_amount);
  let tax = 0;
  rows.forEach((row) => {
    if (amount <= row.from_amount) return;
    const cap = row.to_amount == null ? amount : Math.min(amount, row.to_amount);
    const slice = cap - row.from_amount;
    if (slice > 0) tax += (slice * row.rate) / 100;
  });
  return round2(tax);
}

function lineAmount(gross, pct) {
  return round2((Number(gross) * Number(pct || 0)) / 100);
}

function resolveFixedDayKind(line, holidays) {
  const date = String(line.work_date || '').slice(0, 10);
  const { year, month, day } = parseIso(date);
  if (!year || !month || !day) {
    const err = new Error('Indique la fecha del día adicional.');
    err.status = 400;
    throw err;
  }
  const list = Array.isArray(holidays) ? holidays : [];
  const sameDay = (row) => Number(row.month) === month && Number(row.day) === day;
  const holiday = list.find((row) => sameDay(row) && Number(row.year) === year)
    || list.find((row) => sameDay(row) && (row.year == null || row.year === ''))
    || null;
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const weekend = weekday === 0 || weekday === 6;
  if (holiday && holiday.pay_kind === 'obligatorio') return 'holiday';
  if (weekend || (holiday && holiday.pay_kind === 'no_obligatorio')) return 'normal';
  return String(line.day_kind || '').trim() === 'rest' ? 'rest' : 'normal';
}

function priceHours(lines, salaryOnDate) {
  const seen = new Set();
  let hoursAmount = 0;
  const detailed = lines.map((line) => {
    const date = String(line.work_date).slice(0, 10);
    if (seen.has(date)) {
      const err = new Error(`El día ${date} está repetido.`);
      err.status = 400;
      throw err;
    }
    seen.add(date);
    const kind = String(line.day_kind || '').trim();
    if (!['normal', 'holiday', 'rest'].includes(kind)) {
      const err = new Error('El día debe ser normal, feriado o descanso.');
      err.status = 400;
      throw err;
    }
    const extraHours = Number(line.extra_hours || 0);
    if (!Number.isFinite(extraHours) || extraHours < 0) {
      const err = new Error('Las horas extras no pueden ser negativas.');
      err.status = 400;
      throw err;
    }
    if (kind === 'normal' && extraHours <= 0) {
      const err = new Error('En un día normal indique las horas extras.');
      err.status = 400;
      throw err;
    }
    const salary = salaryOnDate(date);
    const ordinary = Number(salary.ordinary_hour);
    const surcharge = kind === 'normal' ? 0 : round2(8 * ordinary);
    const extraFactor = kind === 'normal' ? 1.5 : 3;
    const extraAmount = extraHours > 0 ? round2(extraHours * ordinary * extraFactor) : 0;
    hoursAmount += surcharge + extraAmount;
    return {
      work_date: date,
      day_kind: kind,
      extra_hours: extraHours,
      ordinary_rate: ordinary,
      surcharge_amount: surcharge,
      extra_amount: extraAmount,
      display_factor: kind === 'normal' ? 1.5 : 2,
      extra_factor: extraFactor,
      amount: round2(surcharge + extraAmount),
    };
  });
  return { hoursAmount: round2(hoursAmount), lines: detailed };
}

function vacationEarnedDays(hiredOn, asOf) {
  if (!hiredOn || !asOf || hiredOn > asOf) return 0;
  const days = diffDays(hiredOn, asOf);
  return (days / 7 / 50) * 14;
}

function vacationSnapshot({ hiredOn, asOf, takenDays, dailyRate }) {
  const earned = hiredOn ? vacationEarnedDays(String(hiredOn).slice(0, 10), asOf) : 0;
  const taken = Number(takenDays || 0);
  const balance = round2(earned - taken);
  const daily = Number(dailyRate || 0);
  return {
    earned_days: round2(earned),
    taken_days: round2(taken),
    balance_days: balance,
    daily_rate: daily,
    balance_amount: round2(balance * daily),
  };
}

function employeeDeductionConcepts(rule) {
  const detailed = rule?.employee_sem_pct != null
    || rule?.employee_ivm_pct != null
    || rule?.employee_popular_pct != null;
  const concepts = detailed
    ? [
      { name: 'Seguro de maternidad y enfermedad', pct: Number(rule.employee_sem_pct || 0) },
      { name: 'Invalidez, vejez y muerte', pct: Number(rule.employee_ivm_pct || 0) },
      { name: 'Banco Popular', pct: Number(rule.employee_popular_pct || 0) },
    ]
    : [{ name: 'CCSS trabajador', pct: Number(rule?.employee_pct_of_gross || 0) }];
  return { detailed, concepts };
}

function settleQuincenaTax({ gross, earlierGross = null, earlierTax = 0, brackets }) {
  const hasEarlier = earlierGross != null && earlierGross !== '';
  const taxBase = hasEarlier ? round2(Number(earlierGross) + Number(gross)) : round2(gross);
  const alreadyWithheld = hasEarlier ? Number(earlierTax || 0) : 0;
  let incomeTaxAmount = round2(incomeTax(taxBase, brackets) - alreadyWithheld);
  let taxAdjustment = 0;
  if (incomeTaxAmount < 0) {
    taxAdjustment = round2(-incomeTaxAmount);
    incomeTaxAmount = 0;
  }
  return { taxBase, incomeTaxAmount, taxAdjustment };
}

function netPayAmount(gross, employeeTotal, incomeTaxAmount, taxAdjustment) {
  return round2(Number(gross) - Number(employeeTotal) - Number(incomeTaxAmount) + Number(taxAdjustment));
}

function aguinaldoProvisionAmount(gross) {
  return round2(Number(gross) / 12);
}

function aguinaldoCycle(periodFrom) {
  const { year, month } = parseIso(periodFrom);
  const paymentYear = month === 12 ? year + 1 : year;
  return {
    paymentYear,
    from: toIso(paymentYear - 1, 12, 1),
    to: toIso(paymentYear, 11, 30),
  };
}

module.exports = {
  DEFAULT_TAX_BRACKETS_2026,
  round2,
  round4,
  deriveRates,
  addDays,
  diffDays,
  quincenaBounds,
  describeQuincena,
  splitSalarySegments,
  incomeTax,
  lineAmount,
  resolveFixedDayKind,
  priceHours,
  vacationEarnedDays,
  vacationSnapshot,
  employeeDeductionConcepts,
  settleQuincenaTax,
  netPayAmount,
  aguinaldoProvisionAmount,
  aguinaldoCycle,
};
