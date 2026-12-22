'use strict';

const { deriveRates, priceHours, resolveFixedDayKind, round2 } = require('./fixed-payroll-math');

function roundHours(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function weekdayIndex(iso) {
  const [year, month, day] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function ordinaryCap(iso) {
  const weekday = weekdayIndex(iso);
  if (weekday === 0 || weekday === 6) return 0;
  if (weekday === 5) return 8;
  return 10;
}

function findHoliday(iso, holidays) {
  const [year, month, day] = String(iso).slice(0, 10).split('-').map(Number);
  const list = Array.isArray(holidays) ? holidays : [];
  const sameDay = (row) => Number(row.month) === month && Number(row.day) === day;
  return list.find((row) => sameDay(row) && Number(row.year) === year)
    || list.find((row) => sameDay(row) && (row.year == null || row.year === ''))
    || null;
}

function holidayCap(iso) {
  const cap = ordinaryCap(iso);
  return cap > 0 ? cap : 8;
}

/**
 * Parte las horas del ocasional.
 * Lunes a jueves: 10 ordinarias. Viernes: 8. Sábado y domingo: todas a 1,5.
 * Feriado obligatorio: hasta el tope del día a 2, y el resto a 3.
 * Feriado no obligatorio: se paga como el día de la semana.
 */
function splitOccasionalHours({ hours, date, holidays, hourlyRate }) {
  const worked = roundHours(hours);
  const rate = Number(hourlyRate);
  if (!Number.isFinite(worked) || worked <= 0) return [];
  if (!Number.isFinite(rate) || rate < 0) {
    const err = new Error('La tarifa por hora debe ser mayor o igual a 0.');
    err.status = 400;
    throw err;
  }

  const holiday = findHoliday(date, holidays);
  const parts = [];
  const push = (payKind, qty, factor, label) => {
    const hoursPart = roundHours(qty);
    if (hoursPart <= 0) return;
    const applied = round2(rate * factor);
    parts.push({
      pay_kind: payKind,
      qty: hoursPart,
      rate_applied: applied,
      amount: round2(hoursPart * applied),
      label,
    });
  };

  if (holiday && holiday.pay_kind === 'obligatorio') {
    const cap = holidayCap(date);
    push('feriado', Math.min(worked, cap), 2, 'Horas de feriado');
    push('extra_feriado', Math.max(0, worked - cap), 3, 'Horas extra en feriado');
    return parts;
  }

  const cap = ordinaryCap(date);
  if (cap === 0) {
    push('extra', worked, 1.5, 'Horas de sábado o domingo');
    return parts;
  }
  push('ordinaria', Math.min(worked, cap), 1, 'Horas ordinarias');
  push('extra', Math.max(0, worked - cap), 1.5, 'Horas extra');
  return parts;
}

function occasionalAmount(parts) {
  return round2((parts || []).reduce((sum, part) => sum + Number(part.amount || 0), 0));
}

/**
 * Horas del fijo que salen del salario mensual.
 * La jornada ordinaria ya está cubierta. Solo se pagan extras, sábado, domingo y feriado obligatorio trabajado.
 */
function fixedClockPay({ hours, date, holidays, monthlyAmount }) {
  const worked = roundHours(hours);
  const rates = deriveRates(monthlyAmount);
  const holiday = findHoliday(date, holidays);
  const weekday = weekdayIndex(date);
  const weekend = weekday === 0 || weekday === 6;
  const cap = ordinaryCap(date);
  const kind = resolveFixedDayKind({ work_date: date, day_kind: 'normal' }, holidays);

  let extraHours = 0;
  let payrollKind = null;
  if (kind === 'holiday') {
    payrollKind = 'holiday';
    extraHours = roundHours(Math.max(0, worked - holidayCap(date)));
  } else if (weekend || cap === 0) {
    payrollKind = 'normal';
    extraHours = worked;
  } else {
    extraHours = roundHours(Math.max(0, worked - cap));
    if (extraHours > 0) payrollKind = 'normal';
  }

  if (!payrollKind || (payrollKind === 'normal' && extraHours <= 0)) {
    return {
      ordinary_hour: rates.ordinary_hour,
      extra_hour: rates.extra_hour,
      holiday_hour: rates.holiday_hour,
      holiday_extra_hour: rates.holiday_extra_hour,
      payroll_day_kind: null,
      payroll_extra_hours: 0,
      amount: 0,
      holiday_name: holiday ? holiday.name : null,
      covered_hours: roundHours(Math.min(worked, cap || 0)),
    };
  }

  const priced = priceHours(
    [{ work_date: date, day_kind: payrollKind, extra_hours: extraHours }],
    () => ({ ordinary_hour: rates.ordinary_hour })
  );

  return {
    ordinary_hour: rates.ordinary_hour,
    extra_hour: rates.extra_hour,
    holiday_hour: rates.holiday_hour,
    holiday_extra_hour: rates.holiday_extra_hour,
    payroll_day_kind: payrollKind,
    payroll_extra_hours: extraHours,
    amount: priced.hoursAmount,
    holiday_name: holiday ? holiday.name : null,
    covered_hours: roundHours(Math.min(worked, kind === 'holiday' ? holidayCap(date) : cap)),
  };
}

module.exports = {
  roundHours,
  ordinaryCap,
  findHoliday,
  splitOccasionalHours,
  occasionalAmount,
  fixedClockPay,
};
