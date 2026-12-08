'use strict';

const fs = require('fs');
const path = require('path');
const { httpError } = require('./consecutive');

const XSD_DIR = path.join(__dirname, '..', '..', 'resources', 'xsd', 'v4.4');

const SCHEMA_BY_TYPE = {
  '01': 'facturaElectronica.xsd',
  '02': 'notaDebitoElectronica.xsd',
  '03': 'notaCreditoElectronica.xsd',
  '04': 'tiqueteElectronico.xsd',
  '05': 'mensajeReceptor.xsd',
  '06': 'mensajeReceptor.xsd',
  '07': 'mensajeReceptor.xsd',
  '08': 'facturaElectronicaCompra.xsd',
};

let validateXMLFn = null;
const schemaCache = new Map();
let unitCodes = null;

async function getValidateXML() {
  if (validateXMLFn) return validateXMLFn;
  const mod = await import('xmllint-wasm');
  validateXMLFn = mod.validateXML;
  return validateXMLFn;
}

function loadSchema(fileName, allowUnsigned) {
  const key = `${fileName}:${allowUnsigned ? 'unsigned' : 'signed'}`;
  if (schemaCache.has(key)) return schemaCache.get(key);
  let contents = fs.readFileSync(path.join(XSD_DIR, fileName), 'utf8');
  if (allowUnsigned) {
    contents = contents.replace(
      /<xs:element ref="ds:Signature" minOccurs="1"/g,
      '<xs:element ref="ds:Signature" minOccurs="0"'
    );
  }
  schemaCache.set(key, contents);
  return contents;
}

function loadDsig() {
  if (schemaCache.has('dsig')) return schemaCache.get('dsig');
  const contents = fs.readFileSync(path.join(XSD_DIR, 'xmldsig-core-schema.xsd'), 'utf8');
  schemaCache.set('dsig', contents);
  return contents;
}

function haciendaUnitCodes() {
  if (unitCodes) return unitCodes;
  const xml = fs.readFileSync(path.join(XSD_DIR, 'facturaElectronica.xsd'), 'utf8');
  const block = xml.split('name="UnidadMedidaType"')[1] || '';
  const end = block.indexOf('</xs:simpleType>');
  unitCodes = new Set([...block.slice(0, end).matchAll(/enumeration value="([^"]+)"/g)].map((match) => match[1]));
  return unitCodes;
}

async function validateFeXml(xml, { documentType, allowUnsigned = false } = {}) {
  const fileName = SCHEMA_BY_TYPE[documentType];
  if (!fileName) throw httpError('No hay XSD para ese tipo de comprobante.', 400);
  const validateXML = await getValidateXML();
  const result = await validateXML({
    xml: String(xml || ''),
    schema: [loadSchema(fileName, allowUnsigned)],
    preload: [{ fileName: 'xmldsig-core-schema.xsd', contents: loadDsig() }],
  });
  if (!result.valid) {
    const detail = (result.errors || [])
      .slice(0, 6)
      .map((error) => error.message || error.rawMessage || String(error))
      .join(' ');
    const failure = httpError(
      `El XML no cumple el XSD v4.4 (${fileName}). ${detail}`.trim(),
      400
    );
    failure.code = 'XSD';
    throw failure;
  }
  return true;
}

module.exports = {
  validateFeXml,
  haciendaUnitCodes,
  XSD_DIR,
};
