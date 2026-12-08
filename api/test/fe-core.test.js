'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildConsecutive, buildElectronicKey } = require('../src/fe/consecutive');
const { resolveTariff } = require('../src/fe/catalogs');
const { computeLine, buildComprobanteXml, buildMensajeReceptorXml } = require('../src/fe/xml');
const { haciendaUnitCodes, validateFeXml } = require('../src/fe/xsd');

test('la clave y el consecutivo tienen el largo de Hacienda', () => {
  const consecutive = buildConsecutive({
    establishmentCode: '1',
    terminalCode: '1',
    documentType: '1',
    sequential: 42,
  });
  assert.equal(consecutive, '00100001010000000042');
  const clave = buildElectronicKey({
    issuerIdentification: '3-101-123456',
    consecutive,
    issuedAt: new Date('2026-11-17T18:00:00Z'),
    situation: '1',
  });
  assert.equal(clave.length, 50);
  assert.match(clave, /^506171126003101123456001000010100000000421\d{8}$/);
  assert.equal(clave.slice(21, 41), consecutive);
});

test('el IVA del comprobante sale del CABYS del producto', () => {
  const units = haciendaUnitCodes();
  assert.equal(units.has('Kg'), true);
  const reduced = computeLine({
    quantity: '10.50',
    unitPrice: '1500',
    unit: 'kg',
    description: 'Aguacate Hass',
    cabysCode: '0111100000100',
    taxPercentage: '1.00',
    taxTariffCode: '02',
  }, units);
  assert.equal(reduced.unit, 'Kg');
  assert.equal(reduced.taxTariffCode, '02');
  assert.equal(reduced.tax, 157.5);
  assert.equal(reduced.lineTotal, 15907.5);
  const general = resolveTariff(13, '08');
  assert.equal(general.code, '08');
  assert.equal(general.rate, 13);
  assert.throws(() => resolveTariff(1, '08'), /tarifa 08/);
});

test('la factura y el tiquete sin firmar cumplen el XSD v4.4', async () => {
  const units = haciendaUnitCodes();
  const consecutive = buildConsecutive({
    establishmentCode: '001',
    terminalCode: '00001',
    documentType: '01',
    sequential: 1,
  });
  const clave = buildElectronicKey({
    issuerIdentification: '3101123456',
    consecutive,
    issuedAt: new Date('2026-11-17T15:00:00-06:00'),
    situation: '1',
  });
  const party = {
    idType: '02',
    identification: '3101123456',
    name: 'Asociacion de prueba',
    email: 'fe@example.com',
    phone: '88888888',
    provinceCode: '1',
    cantonCode: '01',
    districtCode: '01',
    address: 'Llano Bonito de Leon Cortes',
  };
  const line = {
    quantity: 10.5,
    unitPrice: 1500,
    unit: 'kg',
    description: 'Aguacate Hass',
    cabysCode: '0111100000100',
    taxPercentage: 1,
    taxTariffCode: '02',
  };
  const invoice = buildComprobanteXml({
    documentType: '01',
    clave,
    consecutive,
    issuedAt: new Date('2026-11-17T15:00:00-06:00'),
    proveedorSistemas: '3101123456',
    activityCode: '4620.0',
    issuer: party,
    receiver: { ...party, idType: '01', identification: '101110111', name: 'Cliente de prueba' },
    saleCondition: '01',
    paymentCode: '01',
    lines: [line],
  }, units);
  await validateFeXml(invoice.xml, { documentType: '01', allowUnsigned: true });
  assert.equal(invoice.total, 15907.5);

  const ticketConsecutive = buildConsecutive({
    establishmentCode: '001',
    terminalCode: '00001',
    documentType: '04',
    sequential: 1,
  });
  const ticketKey = buildElectronicKey({
    issuerIdentification: '3101123456',
    consecutive: ticketConsecutive,
    issuedAt: new Date('2026-11-17T15:00:00-06:00'),
    situation: '1',
  });
  const ticket = buildComprobanteXml({
    documentType: '04',
    clave: ticketKey,
    consecutive: ticketConsecutive,
    issuedAt: new Date('2026-11-17T15:00:00-06:00'),
    proveedorSistemas: '3101123456',
    activityCode: '4620.0',
    issuer: party,
    receiver: null,
    saleCondition: '01',
    paymentCode: '01',
    lines: [line],
  }, units);
  await validateFeXml(ticket.xml, { documentType: '04', allowUnsigned: true });

  const message = buildMensajeReceptorXml({
    supplierClave: clave,
    supplierIdentification: '3101123456',
    issuedAt: new Date('2026-11-17T16:00:00-06:00'),
    messageCode: 1,
    totalTax: 157.5,
    activityCode: '4620.0',
    taxCondition: '01',
    creditableTax: 157.5,
    expenseTax: 0,
    invoiceTotal: 15907.5,
    receiverIdentification: '3101123456',
    consecutive: '00100001050000000001',
  });
  await validateFeXml(message, { documentType: '05', allowUnsigned: true });

  const purchaseConsecutive = buildConsecutive({
    establishmentCode: '001',
    terminalCode: '00001',
    documentType: '08',
    sequential: 1,
  });
  const purchaseKey = buildElectronicKey({
    issuerIdentification: '3101123456',
    consecutive: purchaseConsecutive,
    issuedAt: new Date('2026-11-17T15:00:00-06:00'),
    situation: '1',
  });
  const purchase = buildComprobanteXml({
    documentType: '08',
    clave: purchaseKey,
    consecutive: purchaseConsecutive,
    issuedAt: new Date('2026-11-17T15:00:00-06:00'),
    proveedorSistemas: '3101123456',
    activityCode: '0122.9',
    issuer: { ...party, idType: '01', identification: '101110111', name: 'Asociado sin factura', neighborhood: 'San Francisco' },
    receiver: party,
    receiverActivityCode: '4620.0',
    saleCondition: '01',
    paymentCode: '01',
    lines: [{ ...line, commercialCode: '52' }],
    reference: {
      documentType: '14',
      number: 'RECIBO-1',
      issuedAt: '2026-11-17',
      code: '04',
      reason: 'Compra a proveedor que no emite factura electronica',
    },
  }, units);
  await validateFeXml(purchase.xml, { documentType: '08', allowUnsigned: true });
  assert.match(purchase.xml, /<CodigoActividadEmisor>0122.9<\/CodigoActividadEmisor>/);
  assert.match(purchase.xml, /<Barrio>San Francisco<\/Barrio>/);
  assert.match(purchase.xml, /<CodigoComercial><Tipo>04<\/Tipo><Codigo>52<\/Codigo><\/CodigoComercial>/);

  const creditConsecutive = buildConsecutive({
    establishmentCode: '001',
    terminalCode: '00001',
    documentType: '03',
    sequential: 1,
  });
  const creditKey = buildElectronicKey({
    issuerIdentification: '3101123456',
    consecutive: creditConsecutive,
    issuedAt: new Date('2026-11-17T15:00:00-06:00'),
    situation: '1',
  });
  const credit = buildComprobanteXml({
    documentType: '03',
    clave: creditKey,
    consecutive: creditConsecutive,
    issuedAt: new Date('2026-11-17T15:00:00-06:00'),
    proveedorSistemas: '3101123456',
    activityCode: '4620.0',
    issuer: party,
    receiver: { ...party, idType: '01', identification: '101110111', name: 'Cliente de prueba' },
    saleCondition: '01',
    paymentCode: '01',
    lines: [line],
    reference: {
      documentType: '01',
      number: clave,
      issuedAt: '2026-11-17T15:00:00-06:00',
      code: '01',
      reason: 'Anula la factura de referencia',
    },
  }, units);
  await validateFeXml(credit.xml, { documentType: '03', allowUnsigned: true });
});
