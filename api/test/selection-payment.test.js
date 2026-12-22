const { after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { basePool } = require('../src/db');
const {
  splitByWeight,
  applyReceptionWaste,
  associateReceiptLines,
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

  it('en el recibo del asociado suma Extra 1 feo, Segunda y Morado', () => {
    const lines = associateReceiptLines([
      { caliber_name: 'Extra 1', kilos: '43.24', price_per_kg: '900.00', subtotal: '38916.00', iva: '389.16', line_total: '39305.16', box_count: 3, gross_kg: '49.00', tare_kg: '4.50', waste_kg: '1.26' },
      { caliber_name: 'Extra 1 feo', kilos: '26.24', price_per_kg: '500.00', subtotal: '13120.00', iva: '131.20', line_total: '13251.20', box_count: 2, gross_kg: '30.00', tare_kg: '3.00', waste_kg: '0.76' },
      { caliber_name: 'Segunda', kilos: '16.52', price_per_kg: '336.00', subtotal: '5550.72', iva: '55.51', line_total: '5606.23', box_count: 2, gross_kg: '20.00', tare_kg: '3.00', waste_kg: '0.48' },
      { caliber_name: 'Roña Grande', kilos: '21.38', price_per_kg: '350.00', subtotal: '7483.00', iva: '74.83', line_total: '7557.83', box_count: 2, gross_kg: '25.00', tare_kg: '3.00', waste_kg: '0.62' },
      { caliber_name: 'Roña Pequeña', kilos: '21.38', price_per_kg: '200.00', subtotal: '4276.00', iva: '42.76', line_total: '4318.76', box_count: 2, gross_kg: '25.00', tare_kg: '3.00', waste_kg: '0.62' },
      { caliber_name: 'Morado', kilos: '26.24', price_per_kg: '500.00', subtotal: '13120.00', iva: '131.20', line_total: '13251.20', box_count: 2, gross_kg: '30.00', tare_kg: '3.00', waste_kg: '0.76' },
      { caliber_name: 'Segunda Criollo', kilos: '10.00', price_per_kg: '300.00', subtotal: '3000.00', iva: '30.00', line_total: '3030.00', box_count: 1, gross_kg: '11.50', tare_kg: '1.50', waste_kg: '0.00' },
    ]);
    assert.deepEqual(lines.map((line) => line.caliber_name), [
      'Extra 1',
      'Roña Grande',
      'Roña Pequeña',
      'Segunda Criollo',
    ]);
    const extra = lines.find((line) => line.caliber_name === 'Extra 1');
    const grande = lines.find((line) => line.caliber_name === 'Roña Grande');
    const pequena = lines.find((line) => line.caliber_name === 'Roña Pequeña');
    assert.equal(extra.kilos, '69.48');
    assert.equal(extra.subtotal, '52036.00');
    assert.equal(grande.kilos, '37.90');
    assert.equal(grande.subtotal, '13033.72');
    assert.equal(pequena.kilos, '47.62');
    assert.equal(pequena.subtotal, '17396.00');
    assert.equal(lines.find((line) => line.caliber_name === 'Segunda Criollo').kilos, '10.00');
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
