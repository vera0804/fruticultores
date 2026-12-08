'use strict';

const { httpError } = require('./consecutive');

/** Nota 8.1 del XSD v4.4. El porcentaje es el que documenta cada código. */
const IVA_TARIFF = {
  '01': { rate: 0, label: 'Tarifa 0% (Artículo 32, num 1, RLIVA)' },
  '02': { rate: 1, label: 'Tarifa reducida 1%' },
  '03': { rate: 2, label: 'Tarifa reducida 2%' },
  '04': { rate: 4, label: 'Tarifa reducida 4%' },
  '05': { rate: 0, label: 'Transitorio 0%' },
  '06': { rate: 4, label: 'Transitorio 4%' },
  '07': { rate: 8, label: 'Tarifa transitoria 8%' },
  '08': { rate: 13, label: 'Tarifa general 13%' },
  '09': { rate: 0.5, label: 'Tarifa reducida 0.5%' },
  '10': { rate: 0, label: 'Tarifa exenta' },
  '11': { rate: 0, label: 'Tarifa 0% sin derecho a crédito' },
};

const RATE_TO_TARIFF = {
  0: '01',
  0.5: '09',
  1: '02',
  2: '03',
  4: '04',
  8: '07',
  13: '08',
};

const EXEMPT_TARIFFS = new Set(['01', '05', '10', '11']);

/** Enumeración CondicionVenta del XSD v4.4 de facturaElectronica. */
const SALE_CONDITIONS = [
  { code: '01', label: 'Contado' },
  { code: '02', label: 'Crédito' },
  { code: '03', label: 'Consignación' },
  { code: '04', label: 'Apartado' },
  { code: '05', label: 'Arrendamiento con opción de compra' },
  { code: '06', label: 'Arrendamiento en función financiera' },
  { code: '07', label: 'Cobro a favor de un tercero' },
  { code: '08', label: 'Servicios prestados al Estado a crédito' },
  { code: '10', label: 'Venta a crédito en IVA hasta 90 días (Artículo 27, LIVA)' },
  { code: '12', label: 'Venta mercancía no nacionalizada' },
  { code: '13', label: 'Venta bienes usados no contribuyente' },
  { code: '14', label: 'Arrendamiento operativo' },
  { code: '15', label: 'Arrendamiento financiero' },
  { code: '99', label: 'Otros' },
];

const CREDIT_CONDITIONS = new Set(['02', '08', '10']);

/** Enumeración TipoMedioPago del XSD v4.4. */
const PAYMENT_METHODS = [
  { code: '01', label: 'Efectivo' },
  { code: '02', label: 'Tarjeta' },
  { code: '03', label: 'Cheque' },
  { code: '04', label: 'Transferencia - depósito bancario' },
  { code: '05', label: 'Recaudado por terceros' },
  { code: '06', label: 'SINPE Móvil' },
  { code: '07', label: 'Plataforma digital' },
  { code: '99', label: 'Otros' },
];

/** Codigo de referencia del XSD v4.4 (CodigoReferenciaType). */
const REFERENCE_CODES = {
  '01': 'Anula documento de referencia',
  '02': 'Corrige texto de documento de referencia',
  '04': 'Referencia a otro documento',
  '05': 'Sustituye comprobante provisional por contingencia',
  '06': 'Devolución de mercancía',
  '07': 'Sustituye comprobante electrónico',
  '08': 'Factura endosada',
  '09': 'Nota de crédito financiera',
  '10': 'Nota de débito financiera',
  '11': 'Proveedor no domiciliado',
  '12': 'Crédito por exoneración posterior a la facturación',
  '13': 'Anula documento de referencia por error material',
  '14': 'Corrige monto por error material',
  '15': 'Sustituye comprobante electrónico por error material',
  '16': 'Sustituye comprobante electrónico rechazado',
  '99': 'Otros',
};

/** TipoDocIR del XSD v4.4. Exportación y recibo de pago se pueden referenciar; no se emiten aquí. */
const REFERENCE_DOCUMENT_TYPES = {
  '01': 'Factura electrónica',
  '02': 'Nota de débito electrónica',
  '03': 'Nota de crédito electrónica',
  '04': 'Tiquete electrónico',
  '05': 'Nota de despacho',
  '06': 'Contrato',
  '07': 'Procedimiento',
  '08': 'Comprobante emitido en contingencia',
  '09': 'Devolución mercadería',
  '10': 'Comprobante electrónico rechazado por el Ministerio de Hacienda',
  '11': 'Sustituye factura rechazada por el receptor',
  '12': 'Sustituye factura de exportación',
  '13': 'Facturación mes vencido',
  '14': 'Comprobante aportado por contribuyente de régimen especial',
  '15': 'Sustituye una factura electrónica de compra',
  '16': 'Comprobante de proveedor no domiciliado',
  '17': 'Nota de crédito a factura electrónica de compra',
  '18': 'Nota de débito a factura electrónica de compra',
  '19': 'Factura electrónica de exportación',
  '20': 'Recibo electrónico de pago',
  '99': 'Otros',
};

/** Identificación, enumeración del XSD. */
const ID_TYPES = [
  { code: '01', label: 'Cédula física' },
  { code: '02', label: 'Cédula jurídica' },
  { code: '03', label: 'DIMEX' },
  { code: '04', label: 'NITE' },
  { code: '05', label: 'Extranjero no domiciliado' },
  { code: '06', label: 'No contribuyente' },
];

/** CondicionImpuesto del XSD de mensajeReceptor. */
const TAX_CONDITIONS = [
  { code: '01', label: 'Genera crédito IVA' },
  { code: '02', label: 'Genera crédito parcial del IVA' },
  { code: '03', label: 'Bienes de capital' },
  { code: '04', label: 'Gasto corriente, no genera crédito' },
  { code: '05', label: 'Proporcionalidad' },
];

const DOCUMENT_LABELS = {
  '01': 'Factura electrónica',
  '02': 'Nota de débito electrónica',
  '03': 'Nota de crédito electrónica',
  '04': 'Tiquete electrónico',
  '05': 'Aceptación del receptor',
  '06': 'Aceptación parcial del receptor',
  '07': 'Rechazo del receptor',
  '08': 'Factura electrónica de compra',
};

function pad2(value) {
  return String(value || '').trim().padStart(2, '0').slice(-2);
}

function hasCode(map, code) {
  return Object.prototype.hasOwnProperty.call(map, pad2(code));
}

function resolveTariff(percentage, codeHacienda) {
  const raw = String(codeHacienda || '').trim();
  const fromCode = raw.padStart(2, '0');
  let code = '';
  if (IVA_TARIFF[fromCode]) code = fromCode;
  else if (raw && RATE_TO_TARIFF[Number(String(raw).replace('%', '').replace(',', '.'))] ) {
    code = RATE_TO_TARIFF[Number(String(raw).replace('%', '').replace(',', '.'))];
  } else if (Object.prototype.hasOwnProperty.call(RATE_TO_TARIFF, Number(percentage))) {
    code = RATE_TO_TARIFF[Number(percentage)];
  }
  if (!code) {
    throw httpError(
      `La tarifa de IVA del producto no está en el catálogo de Hacienda (${percentage ?? 'sin porcentaje'}). Revise el CABYS en Productos.`,
      400
    );
  }
  const expected = IVA_TARIFF[code].rate;
  const actual = Number(percentage);
  if (!Number.isFinite(actual) || Math.abs(actual - expected) > 0.001) {
    throw httpError(
      `El producto tiene impuesto ${percentage} % y la tarifa ${code} corresponde a ${expected} %. Corrija el CABYS en Productos.`,
      400
    );
  }
  return { code, rate: expected, exempt: EXEMPT_TARIFFS.has(code) || expected === 0 };
}

function listPairs(map) {
  return Object.entries(map).map(([code, label]) => ({ code, label }));
}

module.exports = {
  IVA_TARIFF,
  EXEMPT_TARIFFS,
  SALE_CONDITIONS,
  CREDIT_CONDITIONS,
  PAYMENT_METHODS,
  REFERENCE_CODES,
  REFERENCE_DOCUMENT_TYPES,
  ID_TYPES,
  TAX_CONDITIONS,
  DOCUMENT_LABELS,
  pad2,
  hasCode,
  resolveTariff,
  listPairs,
};
