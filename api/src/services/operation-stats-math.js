'use strict';

function round2(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.round((number + Number.EPSILON) * 100) / 100;
}

function isoOf(date) {
  return date.toISOString().slice(0, 10);
}

function parseIso(iso) {
  const [year, month, day] = String(iso || '').split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function addDays(iso, days) {
  const date = parseIso(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return isoOf(date);
}

function mondayOf(iso) {
  const date = parseIso(iso);
  const day = date.getUTCDay();
  const diff = day === 0 ? 6 : day - 1;
  date.setUTCDate(date.getUTCDate() - diff);
  return isoOf(date);
}

function monthStart(iso) {
  return `${String(iso).slice(0, 7)}-01`;
}

function monthEnd(iso) {
  const date = parseIso(monthStart(iso));
  date.setUTCMonth(date.getUTCMonth() + 1);
  date.setUTCDate(0);
  return isoOf(date);
}

function daysInclusive(from, to) {
  const start = parseIso(from).getTime();
  const end = parseIso(to).getTime();
  return Math.round((end - start) / 86400000) + 1;
}

function previousRange(from, to) {
  const length = daysInclusive(from, to);
  const previousTo = addDays(from, -1);
  return { from: addDays(previousTo, -(length - 1)), to: previousTo };
}

function previousCalendarMonth(from) {
  const start = parseIso(monthStart(from));
  start.setUTCMonth(start.getUTCMonth() - 1);
  const iso = isoOf(start);
  return { from: monthStart(iso), to: monthEnd(iso) };
}

function bucketFor(from, to) {
  const days = daysInclusive(from, to);
  if (days <= 14) return 'day';
  if (days <= 62) return 'week';
  return 'month';
}

function presetRange(preset, today) {
  if (preset === 'month') return { from: monthStart(today), to: monthEnd(today) };
  const from = mondayOf(today);
  return { from, to: addDays(from, 6) };
}

function customerMermaKg(boxCount, lotBook, packBook, perBoxKg) {
  const boxes = Number(boxCount) || 0;
  const lot = Number(lotBook) || 0;
  const pack = Number(packBook) || 0;
  const perBox = Number(perBoxKg);
  if (boxes <= 0 || lot <= 0 || pack <= 0 || !Number.isFinite(perBox) || perBox < 0) return 0;
  return round2((boxes * perBox * lot) / pack);
}

function mermaResult(receptionKg, realKg) {
  return round2(Number(receptionKg || 0) - Number(realKg || 0));
}

module.exports = {
  addDays,
  bucketFor,
  customerMermaKg,
  daysInclusive,
  mermaResult,
  mondayOf,
  presetRange,
  previousCalendarMonth,
  previousRange,
  round2,
};
