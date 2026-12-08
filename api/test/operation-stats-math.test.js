const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  bucketFor,
  customerMermaKg,
  mermaResult,
  presetRange,
  previousCalendarMonth,
  previousRange,
} = require('../src/services/operation-stats-math');

describe('estadísticas operativas', () => {
  it('arma la semana y el periodo anterior de la misma duración', () => {
    assert.deepEqual(presetRange('week', '2026-11-18'), { from: '2026-11-16', to: '2026-11-22' });
    assert.deepEqual(previousRange('2026-11-16', '2026-11-22'), { from: '2026-11-09', to: '2026-11-15' });
    assert.deepEqual(presetRange('month', '2026-12-02'), { from: '2026-12-01', to: '2026-12-31' });
    assert.deepEqual(previousCalendarMonth('2026-12-01'), { from: '2026-11-01', to: '2026-11-30' });
    assert.equal(bucketFor('2026-11-01', '2026-11-30'), 'week');
    assert.equal(bucketFor('2026-01-01', '2026-06-30'), 'month');
  });

  it('reparte la proyección del cliente y compara la recepción con la merma real', () => {
    assert.equal(customerMermaKg(10, 40, 40, 0.5), 5);
    assert.equal(customerMermaKg(10, 30, 90, 0.5), 1.67);
    assert.equal(customerMermaKg(10, 40, 40, 0), 0);
    assert.equal(mermaResult(5, 2), 3);
    assert.equal(mermaResult(5, 7), -2);
  });
});
