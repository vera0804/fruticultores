const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  deriveRates,
  describeQuincena,
  splitSalarySegments,
  incomeTax,
  lineAmount,
  resolveFixedDayKind,
  priceHours,
  employeeDeductionConcepts,
  settleQuincenaTax,
  netPayAmount,
  aguinaldoProvisionAmount,
  vacationSnapshot,
  aguinaldoCycle,
} = require('../src/services/fixed-payroll-math');

describe('planilla fija', () => {
  it('deriva las tarifas desde el salario mensual', () => {
    const rates = deriveRates(600000);
    assert.equal(rates.daily_rate, 20000);
    assert.equal(rates.ordinary_hour, 2500);
    assert.equal(rates.extra_hour, 3750);
    assert.equal(rates.holiday_hour, 5000);
    assert.equal(rates.holiday_extra_hour, 7500);
  });

  it('paga media mensual cuando un solo salario cubre toda la quincena', () => {
    const quincena = describeQuincena('2026-02-16', '2026-02-28');
    assert.equal(quincena.days, 13);
    const { base } = splitSalarySegments(
      [{ valid_from: '2026-01-01', valid_to: null, monthly_amount: 600000, ordinary_hour: 2500 }],
      '2026-02-16',
      '2026-02-28',
      quincena.days
    );
    assert.equal(base, 300000);
  });

  it('prorratea la primera quincena si el trabajador entra el día 8', () => {
    const { base } = splitSalarySegments(
      [{ valid_from: '2026-08-08', valid_to: null, monthly_amount: 600000, ordinary_hour: 2500 }],
      '2026-08-01',
      '2026-08-15',
      15
    );
    assert.equal(base, 160000);
  });

  it('parte el aumento dentro de la segunda quincena', () => {
    const { base, segments } = splitSalarySegments(
      [
        { valid_from: '2026-08-01', valid_to: '2026-08-23', monthly_amount: 600000, ordinary_hour: 2500 },
        { valid_from: '2026-08-24', valid_to: null, monthly_amount: 900000, ordinary_hour: 3750 },
      ],
      '2026-08-16',
      '2026-08-31',
      16
    );
    assert.deepEqual(segments.map((segment) => segment.amount), [150000, 225000]);
    assert.equal(base, 375000);
  });

  it('rechaza una quincena sin salario vigente', () => {
    assert.throws(
      () => splitSalarySegments(
        [{ valid_from: '2026-09-01', valid_to: null, monthly_amount: 600000, ordinary_hour: 2500 }],
        '2026-08-01',
        '2026-08-15',
        15
      ),
      (err) => err.status === 409 && /No hay salario vigente/.test(err.message)
    );
  });

  it('cobra solo las horas extras en un día normal', () => {
    const salary = { ordinary_hour: 2500 };
    const priced = priceHours(
      [{ work_date: '2026-08-04', day_kind: 'normal', extra_hours: 2 }],
      () => salary
    );
    assert.equal(priced.hoursAmount, 7500);
    assert.equal(priced.lines[0].surcharge_amount, 0);
    assert.throws(
      () => priceHours([{ work_date: '2026-08-04', day_kind: 'normal', extra_hours: 0 }], () => salary),
      (err) => err.status === 400
    );
  });

  it('el fijo cobra feriado obligatorio y deja el resto como hora extra', () => {
    const holidays = [
      { name: 'Virgen de los Ángeles', month: 8, day: 2, year: null, pay_kind: 'no_obligatorio' },
      { name: 'Día de la Madre', month: 8, day: 15, year: null, pay_kind: 'obligatorio' },
      { name: 'Jueves Santo', month: 3, day: 25, year: 2027, pay_kind: 'obligatorio' },
    ];
    assert.equal(
      resolveFixedDayKind({ work_date: '2026-08-15', day_kind: 'normal' }, holidays),
      'holiday'
    );
    assert.equal(
      resolveFixedDayKind({ work_date: '2026-08-02', day_kind: 'holiday' }, holidays),
      'normal'
    );
    assert.equal(
      resolveFixedDayKind({ work_date: '2026-08-01', day_kind: 'rest' }, holidays),
      'normal'
    );
    assert.equal(
      resolveFixedDayKind({ work_date: '2026-08-04', day_kind: 'holiday' }, holidays),
      'normal'
    );
    assert.equal(
      resolveFixedDayKind({ work_date: '2026-08-05', day_kind: 'rest' }, holidays),
      'rest'
    );
    assert.equal(
      resolveFixedDayKind({ work_date: '2027-03-25', day_kind: 'normal' }, holidays),
      'holiday'
    );
    assert.equal(
      resolveFixedDayKind({ work_date: '2026-03-25', day_kind: 'holiday' }, holidays),
      'normal'
    );
  });

  it('en feriado suma 8 horas ordinarias y las extras a triple', () => {
    const priced = priceHours(
      [{ work_date: '2026-08-15', day_kind: 'holiday', extra_hours: 2 }],
      () => ({ ordinary_hour: 2500 })
    );
    assert.equal(priced.lines[0].surcharge_amount, 20000);
    assert.equal(priced.lines[0].extra_amount, 15000);
    assert.equal(priced.lines[0].display_factor, 2);
    assert.equal(priced.lines[0].extra_factor, 3);
    assert.equal(priced.hoursAmount, 35000);
  });

  it('aplica la tabla de renta sobre la quincena, sin anualizar', () => {
    assert.equal(incomeTax(700000), 0);
    assert.equal(incomeTax(1000000), 7800);
    const first = settleQuincenaTax({ gross: 1000000 });
    assert.equal(first.incomeTaxAmount, 7800);
    assert.equal(first.taxAdjustment, 0);
    const second = settleQuincenaTax({
      gross: 700000,
      earlierGross: 1000000,
      earlierTax: 7800,
    });
    assert.equal(second.taxBase, 1700000);
    assert.equal(second.incomeTaxAmount, 87400);
    const excess = settleQuincenaTax({
      gross: 0,
      earlierGross: 1000000,
      earlierTax: 20000,
    });
    assert.equal(excess.incomeTaxAmount, 0);
    assert.equal(excess.taxAdjustment, 12200);
  });

  it('resta solo las cargas del trabajador y deja el aguinaldo fuera del neto', () => {
    const { concepts } = employeeDeductionConcepts({
      employee_sem_pct: 5.5,
      employee_ivm_pct: 4.17,
      employee_popular_pct: 1,
    });
    assert.equal(concepts.length, 3);
    assert.equal(concepts.some((line) => line.name === 'CCSS trabajador'), false);
    const employeeTotal = concepts.reduce((sum, line) => sum + lineAmount(1000000, line.pct), 0);
    assert.equal(employeeTotal, 106700);
    const legacy = employeeDeductionConcepts({ employee_pct_of_gross: 10.67 });
    assert.deepEqual(legacy.concepts, [{ name: 'CCSS trabajador', pct: 10.67 }]);
    assert.equal(netPayAmount(1000000, employeeTotal, 7800, 0), 885500);
    assert.equal(aguinaldoProvisionAmount(1000000), 83333.33);
  });

  it('calcula vacaciones a dos semanas por cada cincuenta, sin sumarlas al pago', () => {
    const snapshot = vacationSnapshot({
      hiredOn: '2025-01-01',
      asOf: '2025-12-17',
      takenDays: 0,
      dailyRate: 20000,
    });
    assert.equal(snapshot.earned_days, 14);
    assert.equal(snapshot.balance_days, 14);
    assert.equal(snapshot.balance_amount, 280000);
    const over = vacationSnapshot({
      hiredOn: '2025-01-01',
      asOf: '2025-12-17',
      takenDays: 20,
      dailyRate: 20000,
    });
    assert.equal(over.balance_days, -6);
  });

  it('cierra el ciclo de aguinaldo el 30 de noviembre', () => {
    assert.deepEqual(aguinaldoCycle('2026-08-01'), {
      paymentYear: 2026,
      from: '2025-12-01',
      to: '2026-11-30',
    });
    assert.equal(aguinaldoCycle('2026-12-01').from, '2026-12-01');
    assert.equal(aguinaldoCycle('2026-12-01').to, '2027-11-30');
  });
});
