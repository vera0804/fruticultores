'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { planCreditReturn, planSaleReturn } = require('../src/services/fruit-credit-return.service');

test('devolución de la nota de crédito', async (t) => {
  const lines = [
    { id: 'a', lotId: 'l1', caliberId: 'c', net: 2000, returned: 0 },
    { id: 'b', lotId: 'l2', caliberId: 'c', net: 1800, returned: 0 },
  ];

  await t.test('devuelve toda la fruta cuando la nota cubre la línea', () => {
    const parts = planCreditReturn(lines, 3800, 3800);
    assert.deepEqual(parts.map((part) => part.cents), [2000, 1800]);
  });

  await t.test('devuelve la fruta entregada cuando el tiquete facturó menos kilos', () => {
    const parts = planCreditReturn([
      { id: 'a', lotId: 'l1', caliberId: 'c', net: 105000, returned: 0 },
    ], 100000, 100000);
    assert.deepEqual(parts.map((part) => part.cents), [105000]);
  });

  await t.test('reparte una nota parcial según los kilos de cada lote', () => {
    const parts = planCreditReturn(lines, 1900, 3800);
    assert.deepEqual(parts.map((part) => part.cents), [1000, 900]);
  });

  await t.test('la segunda mitad devuelve lo que aún sigue entregado', () => {
    const parts = planCreditReturn([
      { ...lines[0], returned: 1000 },
      { ...lines[1], returned: 900 },
    ], 1900, 3800);
    assert.deepEqual(parts.map((part) => part.cents), [1000, 900]);
  });

  await t.test('rechaza devolver fruta que ya regresó', () => {
    assert.throws(
      () => planCreditReturn([
        { ...lines[0], returned: 2000 },
        { ...lines[1], returned: 1800 },
      ], 3800, 3800),
      (error) => error.code === 'already'
    );
  });
});

test('devolución anotada en el tiquete', async (t) => {
  const rooms = [
    { id: 'a', lotId: 'l1', caliberId: 'c', room: 2000 },
    { id: 'b', lotId: 'l2', caliberId: 'c', room: 1800 },
  ];

  await t.test('reparte los kilos informados y mueve la misma fruta', () => {
    const parts = planSaleReturn(rooms, 1900, 3800);
    assert.deepEqual(parts.map((part) => part.commercial), [1000, 900]);
    assert.deepEqual(parts.map((part) => part.cents), [1000, 900]);
  });

  await t.test('al devolver toda la línea mueve la fruta entregada que supera el tiquete', () => {
    const parts = planSaleReturn([
      { id: 'a', lotId: 'l1', caliberId: 'c', room: 10500 },
    ], 10000, 10000);
    assert.deepEqual(parts.map((part) => part.commercial), [10000]);
    assert.deepEqual(parts.map((part) => part.cents), [10500]);
  });

  await t.test('rechaza más kilos que los que aún puede devolver el cliente', () => {
    assert.throws(
      () => planSaleReturn(rooms, 3900, 3800),
      (error) => error.code === 'over'
    );
  });
});
