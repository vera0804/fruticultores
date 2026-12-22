'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  legalPeriodFromNovYear,
  currentClosingYear,
  quincenasBetween,
  earnedForWorker,
  forecastAsOf,
} = require('../src/services/aguinaldo-statements.service');
const { round2 } = require('../src/services/fixed-payroll-math');

describe('aguinaldo forecast', () => {
  it('usa el periodo legal del 1 de diciembre al 30 de noviembre', () => {
    assert.deepEqual(legalPeriodFromNovYear(2026), {
      legal_period_from: '2025-12-01',
      legal_period_to: '2026-11-30',
    });
    assert.equal(currentClosingYear('2026-12-22'), 2027);
    assert.equal(currentClosingYear('2026-11-30'), 2026);
    assert.equal(forecastAsOf('2026-11-30', '2026-12-22'), '2026-11-30');
    assert.equal(forecastAsOf('2027-11-30', '2026-12-22'), '2026-12-22');
  });

  it('parte el periodo en quincenas completas', () => {
    const rows = quincenasBetween('2026-12-01', '2026-12-22');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].from, '2026-12-01');
    assert.equal(rows[1].to, '2026-12-31');
  });

  it('proyecta el aguinaldo del ocasional como lo ganado entre 12', () => {
    const earned = earnedForWorker({
      worker: { id: 'w1', worker_type: 'ocasional', hired_on: null },
      salaries: [],
      slips: [],
      days: [
        { worker_id: 'w1', work_date: '2026-12-02', amount: '12000' },
        { worker_id: 'w1', work_date: '2026-12-03', amount: '8000' },
      ],
      legalFrom: '2026-12-01',
      asOf: '2026-12-22',
    });
    assert.equal(earned.earned_total, 20000);
    assert.equal(round2(earned.earned_total / 12), 1666.67);
  });

  it('usa la planilla del fijo cuando la quincena ya está calculada', () => {
    const earned = earnedForWorker({
      worker: { id: 'f1', worker_type: 'fijo', hired_on: '2025-01-22' },
      salaries: [{
        worker_id: 'f1',
        valid_from: '2025-01-22',
        valid_to: null,
        monthly_amount: '500000',
        ordinary_hour: '2083.3333',
      }],
      slips: [{
        id: 's1',
        worker_id: 'f1',
        period_from: '2026-12-01',
        period_to: '2026-12-15',
        gross_total: '269312.50',
      }],
      days: [{ worker_id: 'f1', work_date: '2026-12-20', amount: '10000' }],
      legalFrom: '2026-12-01',
      asOf: '2026-12-22',
    });
    assert.equal(earned.slip_ids[0], 's1');
    assert.ok(earned.earned_total > 269312.50);
  });
});
