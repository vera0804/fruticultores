const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { allocateFifoParts, parseSalidas } = require('../src/services/fruit-pick-list.service');

const caliber = '11111111-1111-4111-8111-111111111111';
const lotA = '22222222-2222-4222-8222-222222222222';
const lotB = '33333333-3333-4333-8333-333333333333';

function lot(id, number, receivedAt, kg) {
  return {
    lotId: id,
    caliberId: caliber,
    associateId: '44444444-4444-4444-8444-444444444444',
    lotNumber: number,
    associateName: 'ASOCIADO',
    caliberName: 'Supremo',
    receivedAt,
    available: kg,
  };
}

describe('alistado por orden de entrada', () => {
  it('rebaja primero el lote más antiguo y deja el resto', () => {
    const result = allocateFifoParts([
      lot(lotA, 'R1', '2026-11-01', 2000),
      lot(lotB, 'R2', '2026-11-09', 1800),
    ], 2000, 0);
    assert.equal(result.pickLeft, 0);
    assert.equal(result.shortLeft, 0);
    assert.deepEqual(result.lines.map((line) => [line.lotNumber, line.book, line.countShrink]), [
      ['R1', 2000, 0],
    ]);
  });

  it('reparte la merma de conteo según los kilos de cada lote y alista el más antiguo primero', () => {
    const result = allocateFifoParts([
      lot(lotA, 'R1', '2026-11-01', 2000),
      lot(lotB, 'R2', '2026-11-09', 1800),
    ], 2000, 300);
    assert.equal(result.pickLeft, 0);
    assert.equal(result.shortLeft, 0);
    assert.equal(result.lines.reduce((sum, line) => sum + line.countShrink, 0), 300);
    assert.deepEqual(result.lines.map((line) => [line.lotNumber, line.book, line.countShrink, line.net]), [
      ['R1', 2000, 158, 1842],
      ['R2', 300, 142, 158],
    ]);
  });

  it('guarda la merma de conteo aparte de la fruta pesada', () => {
    const names = new Map([[caliber, 'Supremo']]);
    const sources = [
      {
        lot_id: lotA,
        lot_number: 'R1',
        received_at: '2026-11-01T00:00:00.000Z',
        associate_id: '44444444-4444-4444-8444-444444444444',
        associate_name: 'ASOCIADO',
        caliber_id: caliber,
        caliber_name: 'Supremo',
        available_kg: '20.00',
      },
      {
        lot_id: lotB,
        lot_number: 'R2',
        received_at: '2026-11-09T00:00:00.000Z',
        associate_id: '44444444-4444-4444-8444-444444444444',
        associate_name: 'ASOCIADO',
        caliber_id: caliber,
        caliber_name: 'Supremo',
        available_kg: '18.00',
      },
    ];
    const parsed = parseSalidas({
      salidas: [{
        caliberId: caliber,
        orderedNetKg: '20.00',
        boxCount: '1',
        grossKg: '21.50',
        picks: [{
          caliberId: caliber,
          pickKg: '20.00',
          short: true,
          foundKg: '35.00',
        }],
      }],
    }, sources, names, { shrinkPerBoxCents: 0 });
    const pack = parsed.packs[0];
    assert.equal(pack.book, 2300);
    assert.equal(pack.shrink, 300);
    assert.equal(pack.net, 2000);
    assert.deepEqual(pack.lines.map((line) => [line.lotNumber, line.book, line.countShrink, line.shrink, line.net]), [
      ['R1', 2000, 158, 158, 1842],
      ['R2', 300, 142, 142, 158],
    ]);
  });

  it('exige que lo alistado sea el bruto menos las cajas, sin restar la merma del cliente', () => {
    const names = new Map([[caliber, 'Supremo']]);
    const sources = [
      {
        lot_id: lotA,
        lot_number: 'R1',
        received_at: '2026-11-01T00:00:00.000Z',
        associate_id: '44444444-4444-4444-8444-444444444444',
        associate_name: 'ASOCIADO',
        caliber_id: caliber,
        caliber_name: 'Supremo',
        available_kg: '20.00',
      },
    ];
    const parsed = parseSalidas({
      salidas: [{
        caliberId: caliber,
        orderedNetKg: '19.00',
        boxCount: '2',
        grossKg: '23.00',
        picks: [{ caliberId: caliber, pickKg: '20.00', short: false }],
      }],
    }, sources, names, { shrinkPerBoxCents: 50 });
    assert.equal(parsed.packs[0].net, 2000);
    assert.equal(parsed.packs[0].book, 2000);
    assert.equal(parsed.packs[0].shrink, 0);
    parseSalidas({
      salidas: [{
        caliberId: caliber,
        orderedNetKg: '19.00',
        boxCount: '2',
        grossKg: '23.00',
        picks: [{ caliberId: caliber, pickKg: '10.00', short: false }],
      }],
    }, sources, names, { progress: true, shrinkPerBoxCents: 50 });
    assert.throws(() => parseSalidas({
      salidas: [{
        caliberId: caliber,
        orderedNetKg: '19.00',
        boxCount: '2',
        grossKg: '23.00',
        picks: [{ caliberId: caliber, pickKg: '19.00', short: false }],
      }],
    }, sources, names, { shrinkPerBoxCents: 50 }), (error) => (
      error.status === 400 && /bruto menos el peso de las cajas/.test(error.message)
    ));
  });
});
