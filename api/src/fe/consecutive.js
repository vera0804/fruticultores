'use strict';

const crypto = require('crypto');

function httpError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function digitsOnly(value) {
  return String(value || '').replace(/\D/g, '');
}

function normalizeIdentification(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 20);
}

function identificationForClave(value) {
  return digitsOnly(value);
}

function pad(value, length) {
  return digitsOnly(value).padStart(length, '0').slice(-length);
}

function costaRicaDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Costa_Rica',
    year: '2-digit',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { day: map.day, month: map.month, year: map.year };
}

function buildConsecutive({ establishmentCode, terminalCode, documentType, sequential }) {
  const consecutive = `${pad(establishmentCode, 3)}${pad(terminalCode, 5)}${pad(documentType, 2)}${pad(sequential, 10)}`;
  if (consecutive.length !== 20) throw httpError('No se pudo armar el consecutivo de Hacienda.', 500);
  return consecutive;
}

function buildElectronicKey({ issuerIdentification, consecutive, issuedAt = new Date(), situation = '1' }) {
  if (!['1', '2', '3'].includes(String(situation))) {
    throw httpError('La situación del comprobante no es válida.', 400);
  }
  const { day, month, year } = costaRicaDateParts(issuedAt);
  const security = pad(String(crypto.randomInt(0, 100000000)), 8);
  const idForKey = identificationForClave(issuerIdentification);
  if (!idForKey) throw httpError('La identificación del emisor no tiene dígitos para armar la clave.', 400);
  const clave = `506${day}${month}${year}${pad(idForKey, 12)}${consecutive}${situation}${security}`;
  if (clave.length !== 50) throw httpError('No se pudo armar la clave de Hacienda.', 500);
  return clave;
}

function xmlDateTimeCostaRica(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Costa_Rica',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}:${map.second}-06:00`;
}

module.exports = {
  digitsOnly,
  normalizeIdentification,
  identificationForClave,
  pad,
  buildConsecutive,
  buildElectronicKey,
  xmlDateTimeCostaRica,
  httpError,
};
