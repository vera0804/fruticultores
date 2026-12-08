'use strict';

const crypto = require('crypto');
const { httpError } = require('./consecutive');

function loadKey() {
  const raw = String(process.env.FE_SECRET_KEY || '').trim();
  if (!raw) {
    throw httpError(
      'Falta FE_SECRET_KEY en el servidor. Sin esa clave no se guardan el certificado ni la clave de ATV.',
      503
    );
  }
  const base64 = Buffer.from(raw, 'base64');
  const hex = /^[0-9a-fA-F]+$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.alloc(0);
  const key = base64.length === 32 ? base64 : hex;
  if (key.length !== 32) {
    throw httpError('FE_SECRET_KEY debe ser 32 bytes en base64 o hexadecimal, y no puede ser la cadena de la base de datos.', 503);
  }
  return key;
}

function encryptText(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', loadKey(), iv);
  const body = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

function decryptText(encoded) {
  const data = Buffer.from(String(encoded || ''), 'base64');
  if (data.length < 29) throw httpError('No se pudo leer un secreto de facturación electrónica.', 500);
  const iv = data.subarray(0, 12);
  const tag = data.subarray(12, 28);
  const body = data.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', loadKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

module.exports = {
  encryptText,
  decryptText,
};
