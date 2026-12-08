const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { allocateReclass } = require('../src/services/fruit-inventory.service');

describe('recalificación por orden de entrada', () => {
  it('pasa los kilos del lote más antiguo', () => {
    const { takes, left } = allocateReclass([
      { lotId: 'a', kilos: 1200 },
      { lotId: 'b', kilos: 800 },
    ], {}, 500);
    assert.equal(left, 0);
    assert.deepEqual(takes.map((line) => [line.lotId, line.take]), [['a', 500]]);
  });

  it('deja quietos los kilos ya apartados en un avance y sigue con el lote siguiente', () => {
    const { takes, left } = allocateReclass([
      { lotId: 'a', kilos: 1200 },
      { lotId: 'b', kilos: 800 },
    ], { a: 800 }, 500);
    assert.equal(left, 0);
    assert.deepEqual(takes.map((line) => [line.lotId, line.take]), [['a', 400], ['b', 100]]);
  });
});
