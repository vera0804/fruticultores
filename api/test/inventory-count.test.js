const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { planInventoryCount } = require('../src/services/fruit-inventory-count.service');

function line(overrides) {
  return {
    key: 'a',
    scope: 'supremo',
    label: 'Supremo · Cámara 1',
    book: 0,
    reserved: 0,
    found: 0,
    pending: false,
    cause: '',
    detail: '',
    place: { locationKind: 'chamber', coldRoomId: 'room-1' },
    piles: [],
    ...overrides,
  };
}

describe('inventario físico', () => {
  it('pasa al otro lugar los kilos que faltan en uno y sobran en otro', () => {
    const plan = planInventoryCount([
      line({
        key: 'camara',
        book: 2000,
        found: 1500,
        place: { locationKind: 'chamber', coldRoomId: 'room-1' },
        piles: [{ lotId: 'lot-a', caliberId: 'sup', kilos: 2000, reserved: 0, order: 0 }],
      }),
      line({
        key: 'fuera',
        label: 'Supremo · Fuera de cámara',
        book: 1000,
        found: 1500,
        place: { locationKind: 'boxes', coldRoomId: null },
        piles: [{ lotId: 'lot-a', caliberId: 'sup', kilos: 1000, reserved: 0, order: 1 }],
      }),
    ]);
    assert.deepEqual(plan.errors, []);
    assert.equal(plan.moves[0].kilos, 500);
    assert.equal(plan.moves[0].takes[0].lotId, 'lot-a');
    assert.deepEqual(plan.shrinks, []);
    assert.deepEqual(plan.gains, []);
  });

  it('reparte la merma entre los lotes y exige la causa', () => {
    const piles = [
      { lotId: 'viejo', caliberId: 'sup', kilos: 2000, reserved: 0, order: 0 },
      { lotId: 'nuevo', caliberId: 'sup', kilos: 1800, reserved: 0, order: 1 },
    ];
    const missing = planInventoryCount([
      line({ book: 3800, found: 3500, piles }),
    ]);
    assert.equal(missing.errors[0].includes('causa'), true);

    const plan = planInventoryCount([
      line({ book: 3800, found: 3500, cause: 'shrink', piles }),
    ]);
    assert.deepEqual(plan.errors, []);
    assert.deepEqual(
      plan.shrinks[0].parts.map((part) => [part.lotId, part.kilos]),
      [['viejo', 158], ['nuevo', 142]]
    );
  });

  it('pide el detalle cuando la causa es otra', () => {
    const piles = [{ lotId: 'lot-a', caliberId: 'sup', kilos: 2000, reserved: 0, order: 0 }];
    const plan = planInventoryCount([
      line({ book: 2000, found: 1500, cause: 'other', detail: 'no', piles }),
    ]);
    assert.equal(plan.errors[0].includes('Detalle'), true);

    const done = planInventoryCount([
      line({ book: 2000, found: 1500, cause: 'other', detail: 'Se regalaron en planta', piles }),
    ]);
    assert.deepEqual(done.errors, []);
    assert.equal(done.shrinks[0].cause, 'other');
    assert.equal(done.shrinks[0].detail, 'Se regalaron en planta');
  });

  it('no rebaja los kilos apartados en un avance', () => {
    const plan = planInventoryCount([
      line({
        book: 1200,
        reserved: 800,
        found: 600,
        piles: [{ lotId: 'lot-a', caliberId: 'sup', kilos: 1200, reserved: 800, order: 0 }],
      }),
    ]);
    assert.equal(plan.errors[0].includes('apartados'), true);
  });

  it('suma el sobrante al lote más antiguo', () => {
    const plan = planInventoryCount([
      line({
        book: 2000,
        found: 2300,
        piles: [
          { lotId: 'viejo', caliberId: 'sup', kilos: 1200, reserved: 0, order: 0 },
          { lotId: 'nuevo', caliberId: 'sup', kilos: 800, reserved: 0, order: 1 },
        ],
      }),
    ]);
    assert.deepEqual(plan.errors, []);
    assert.equal(plan.gains[0].lotId, 'viejo');
    assert.equal(plan.gains[0].kilos, 300);
  });

  it('deja quieto el calibre que no se pesó', () => {
    const plan = planInventoryCount([
      line({
        key: 'contado',
        label: 'Segunda · Cámara 2',
        book: 300,
        found: 100,
        cause: 'shrink',
        piles: [{ lotId: 'lot-a', caliberId: 'seg', kilos: 300, reserved: 0, order: 0 }],
      }),
      line({
        key: 'vacio',
        label: 'Primera · Cámara 1',
        scope: 'primera',
        book: 5000,
        found: null,
        piles: [{ lotId: 'lot-b', caliberId: 'pri', kilos: 5000, reserved: 0, order: 0 }],
      }),
    ]);
    assert.deepEqual(plan.errors, []);
    assert.deepEqual(plan.moves, []);
    assert.deepEqual(plan.gains, []);
    assert.equal(plan.shrinks.length, 1);
    assert.equal(plan.shrinks[0].key, 'contado');
    assert.equal(plan.shrinks[0].kilos, 200);
  });

  it('no mueve fruta desde una cámara que no se pesó', () => {
    const plan = planInventoryCount([
      line({
        key: 'camara-1',
        scope: 'segunda',
        book: 300,
        found: 100,
        cause: 'shrink',
        place: { locationKind: 'chamber', coldRoomId: 'room-1' },
        piles: [{ lotId: 'lot-a', caliberId: 'seg', kilos: 300, reserved: 0, order: 0 }],
      }),
      line({
        key: 'camara-2',
        scope: 'segunda',
        book: 10000,
        found: null,
        place: { locationKind: 'chamber', coldRoomId: 'room-2' },
        piles: [{ lotId: 'lot-b', caliberId: 'seg', kilos: 10000, reserved: 0, order: 0 }],
      }),
    ]);
    assert.deepEqual(plan.errors, []);
    assert.deepEqual(plan.moves, []);
    assert.equal(plan.shrinks[0].kilos, 200);
  });

  it('deja quieto el lote que sigue en selección', () => {
    const plan = planInventoryCount([
      line({
        book: 1000,
        found: 800,
        pending: true,
        piles: [{ lotId: 'lot-a', caliberId: null, kilos: 1000, reserved: 0, order: 0 }],
      }),
    ]);
    assert.equal(plan.errors[0].includes('selección'), true);
  });
});
