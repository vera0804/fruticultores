const { after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { basePool } = require('../src/db');
const {
  splitByWeight,
  applyReceptionWaste,
  paymentLines,
} = require('../src/services/fruit-selection.service');

after(() => basePool.end());

function line(id, name, fruit) {
  return { caliber: { id, name }, fruit, boxCount: 1 };
}

describe('pago de la selección', () => {
  it('reparte el excedente entre los calibres y paga ese sobrante como roña', () => {
    const lines = [
      line('supremo', 'Supremo', 1350),
      line('super', 'Super Extra', 1350),
      line('extra', 'Extra', 700),
    ];
    const weighed = applyReceptionWaste(lines, 3100, 100);
    assert.deepEqual(weighed.map((row) => row.fruit), [1350, 1350, 700]);
    assert.equal(weighed.reduce((sum, row) => sum + row.kilos, 0), 3100);

    const shares = splitByWeight(200, [1350, 1350, 700]);
    assert.deepEqual(shares, [80, 79, 41]);
    const paid = paymentLines(weighed, {
      cents: 200,
      price: 500,
      caliber: { id: 'rona', name: 'Roña Grande' },
    });
    assert.deepEqual(paid.lines.map((row) => row.kilos), [1270, 1271, 659, 200]);
    assert.equal(paid.lines.reduce((sum, row) => sum + row.kilos, 0), 3400);
    assert.equal(paid.lines.at(-1).caliber.name, 'Roña Grande');
    assert.equal(paid.lines.at(-1).boxCount, null);
  });

  it('suma la roña a la línea que ya se pesó', () => {
    const rona = { id: 'rona', name: 'Roña Grande' };
    const lines = [line('supremo', 'Supremo', 1350), { caliber: rona, fruit: 700, boxCount: 1 }];
    const paid = paymentLines(lines, { cents: 200, price: 400, caliber: rona });
    assert.equal(paid.lines.length, 2);
    assert.equal(paid.lines.reduce((sum, row) => sum + row.kilos, 0), 2050);
    assert.equal(paid.lines[1].caliber.id, 'rona');
    assert.ok(paid.lines[1].kilos > 700);
  });

  it('omite un calibre cuyo pago queda en cero', () => {
    const lines = [line('a', 'Supremo', 1), line('b', 'Extra', 1)];
    const paid = paymentLines(lines, {
      cents: 1,
      price: 100,
      caliber: { id: 'rona', name: 'Roña Pequeña' },
    });
    assert.equal(paid.lines.filter((row) => row.caliber.id === 'a').length, 0);
    assert.equal(paid.lines.reduce((sum, row) => sum + row.kilos, 0), 2);
  });

  it('rechaza un excedente mayor de 3 kg', () => {
    assert.throws(
      () => applyReceptionWaste(
        [line('supremo', 'Supremo', 3501)],
        3100,
        100
      ),
      (err) => err.status === 400 && err.message === 'El ajuste máximo es de 3 kg. Revise el pesaje.'
    );
  });

  it('guarda el avance cuando el excedente supera 3 kg', () => {
    const weighed = applyReceptionWaste(
      [line('supremo', 'Supremo', 3501)],
      3100,
      100,
      { allowOverLimit: true }
    );
    assert.equal(weighed[0].fruit, 3501);
    assert.equal(weighed[0].kilos, 3501);
    assert.equal(weighed[0].waste, 0);
  });

  it('sin excedente reparte la merma una sola vez', () => {
    const weighed = applyReceptionWaste(
      [line('supremo', 'Supremo', 1600), line('extra', 'Extra', 1600)],
      3100,
      100
    );
    assert.deepEqual(weighed.map((row) => row.kilos), [1550, 1550]);
    assert.equal(weighed.reduce((sum, row) => sum + row.kilos, 0), 3100);
  });

  it('si falta fruta dentro de la merma informada, el pago sigue en el neto de recepción', () => {
    const weighed = applyReceptionWaste(
      [line('supremo', 'Supremo', 1475), line('extra', 'Extra', 1475)],
      2900,
      100
    );
    assert.deepEqual(weighed.map((row) => row.kilos), [1450, 1450]);
    assert.deepEqual(weighed.map((row) => row.waste), [25, 25]);
    assert.equal(weighed.reduce((sum, row) => sum + row.kilos, 0), 2900);
  });
});
