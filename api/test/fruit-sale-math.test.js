const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { lineAmount, parseSalePayment, saleTotals } = require('../src/services/fruit-sale-math');

describe('venta de alistado', () => {
  it('multiplica los kilos netos por el precio y suma el IVA del 1 %', () => {
    const first = lineAmount(1050, 150000);
    const second = lineAmount(200, 100000);
    assert.equal(first, 1575000);
    assert.equal(second, 200000);
    assert.deepEqual(saleTotals([first, second]), {
      subtotal: 1775000,
      iva: 17750,
      total: 1792750,
    });
    assert.deepEqual(saleTotals([first, second], false), {
      subtotal: 1775000,
      iva: 0,
      total: 1775000,
    });
  });

  it('guarda el cobro pendiente o pagado con fecha y medio', () => {
    assert.deepEqual(parseSalePayment({}, '2026-11-18'), {
      paymentStatus: 'pendiente',
      paidOn: null,
      paymentMethod: null,
    });
    assert.deepEqual(parseSalePayment({
      paymentStatus: 'pagado',
      paidOn: '2026-11-18',
      paymentMethod: 'sinpe',
    }, '2026-11-18'), {
      paymentStatus: 'pagado',
      paidOn: '2026-11-18',
      paymentMethod: 'sinpe',
    });
    assert.throws(
      () => parseSalePayment({ paymentStatus: 'pagado', paidOn: '2026-11-19', paymentMethod: 'efectivo' }, '2026-11-18'),
      /posterior a hoy/
    );
    assert.throws(
      () => parseSalePayment({ paymentStatus: 'pagado', paidOn: '2026-11-18' }, '2026-11-18'),
      /medio de pago/
    );
  });

  it('redondea el IVA del subtotal al céntimo', () => {
    assert.deepEqual(saleTotals([10000]), {
      subtotal: 10000,
      iva: 100,
      total: 10100,
    });
  });
});
