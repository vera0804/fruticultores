const IVA_NUMERATOR = 1;
const IVA_DENOMINATOR = 100;

function lineAmount(kilosCents, priceCents) {
  return Math.round((kilosCents * priceCents) / 100);
}

function saleTotals(amounts, chargeIva = true) {
  const subtotal = amounts.reduce((sum, amount) => sum + amount, 0);
  const iva = chargeIva ? Math.round((subtotal * IVA_NUMERATOR) / IVA_DENOMINATOR) : 0;
  return { subtotal, iva, total: subtotal + iva };
}

const PAYMENT_METHODS = [
  ['efectivo', 'Efectivo'],
  ['transferencia', 'Transferencia'],
  ['sinpe', 'SINPE Móvil'],
  ['cheque', 'Cheque'],
  ['tarjeta', 'Tarjeta'],
];

function costaRicaToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(now);
}

function paymentMethodLabel(code) {
  const found = PAYMENT_METHODS.find(([id]) => id === code);
  return found ? found[1] : '';
}

function paymentError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function parseSalePayment(body, today = costaRicaToday()) {
  const status = String(body?.paymentStatus ?? body?.payment_status ?? 'pendiente').trim() || 'pendiente';
  if (status === 'pendiente') {
    return { paymentStatus: 'pendiente', paidOn: null, paymentMethod: null };
  }
  if (status !== 'pagado') throw paymentError('El cobro debe quedar pendiente o pagado.');
  const paidOn = String(body?.paidOn ?? body?.paid_on ?? '').trim();
  const paymentMethod = String(body?.paymentMethod ?? body?.payment_method ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) throw paymentError('Indique la fecha de pago.');
  if (paidOn > today) throw paymentError('La fecha de pago no puede ser posterior a hoy.');
  if (!PAYMENT_METHODS.some(([id]) => id === paymentMethod)) throw paymentError('Seleccione el medio de pago.');
  return { paymentStatus: 'pagado', paidOn, paymentMethod };
}

module.exports = {
  IVA_NUMERATOR,
  IVA_DENOMINATOR,
  PAYMENT_METHODS,
  lineAmount,
  saleTotals,
  costaRicaToday,
  paymentMethodLabel,
  parseSalePayment,
};
