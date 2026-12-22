'use strict';

const { XMLParser } = require('fast-xml-parser');

function httpError(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function asArray(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function cellText(cell) {
  const data = cell?.Data;
  if (data == null) return '';
  if (typeof data === 'string' || typeof data === 'number') return String(data).trim();
  if (typeof data === 'object') {
    const text = data['#text'] ?? data['@_ss:Type'] ?? '';
    if (data['#text'] != null) return String(data['#text']).trim();
    return String(text).trim();
  }
  return '';
}

function rowCells(row) {
  const cells = asArray(row?.Cell);
  const values = [];
  let index = 0;
  for (const cell of cells) {
    const explicit = cell?.['@_ss:Index'] ?? cell?.['@_Index'];
    if (explicit != null && String(explicit).trim() !== '') {
      index = Number(explicit) - 1;
    }
    values[index] = cellText(cell);
    const merge = Number(cell?.['@_ss:MergeAcross'] ?? cell?.['@_MergeAcross'] ?? 0);
    index += 1 + (Number.isFinite(merge) ? merge : 0);
  }
  return values.map((value) => (value == null ? '' : String(value).trim()));
}

function normalizeStatus(value) {
  const text = String(value || '').trim().toLowerCase();
  if (text.includes('entrada')) return 'entrada';
  if (text.includes('salida')) return 'salida';
  return null;
}

function parsePunchTime(value) {
  const text = String(value || '').trim();
  const match = text.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  const seconds = match[3] || '00';
  return {
    date: match[1],
    isoLocal: `${match[1]}T${match[2]}:${seconds}-06:00`,
    display: `${match[1]} ${match[2]}:${seconds}`,
  };
}

function worksheetRows(workbook) {
  const sheets = asArray(workbook?.Workbook?.Worksheet ?? workbook?.Worksheet);
  const preferred = sheets.find((sheet) => {
    const name = String(sheet?.['@_ss:Name'] ?? sheet?.['@_Name'] ?? '');
    return name.toLowerCase().includes('asistencia');
  }) || sheets[0];
  if (!preferred) throw httpError('El XML no trae la hoja de asistencia.');
  return asArray(preferred?.Table?.Row);
}

function parseAttendanceXml(xmlText) {
  const xml = String(xmlText || '').trim();
  if (!xml) throw httpError('El archivo XML está vacío.');
  if (xml.length > 1_500_000) throw httpError('El archivo XML es demasiado grande.');

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    removeNSPrefix: true,
    trimValues: true,
  });

  let parsed;
  try {
    parsed = parser.parse(xml);
  } catch {
    throw httpError('No se pudo leer el XML del reloj.');
  }

  const rows = worksheetRows(parsed);
  let periodFrom = null;
  let periodTo = null;
  let headerIndex = -1;
  const header = [];

  rows.forEach((row, index) => {
    const cells = rowCells(row);
    const joined = cells.join(' | ');
    const startAt = cells.indexOf('Fecha de Inicio');
    if (startAt >= 0) {
      periodFrom = cells.slice(startAt + 1).find((value) => /^\d{4}-\d{2}-\d{2}$/.test(value)) || periodFrom;
    }
    const finAt = cells.indexOf('Fecha de Fin');
    if (finAt >= 0) {
      periodTo = cells.slice(finAt + 1).find((value) => /^\d{4}-\d{2}-\d{2}$/.test(value)) || periodTo;
    }
    if (cells.includes('ID') && cells.includes('Nombre') && joined.includes('Hora de Asistencia')) {
      headerIndex = index;
      header.push(...cells);
    }
  });

  if (headerIndex < 0) {
    throw httpError('El XML no tiene las columnas ID, Nombre, Hora de Asistencia y Estado de Asistencia.');
  }

  const idAt = header.indexOf('ID');
  const nameAt = header.indexOf('Nombre');
  const timeAt = header.indexOf('Hora de Asistencia');
  const methodAt = header.indexOf('Tipo de Asistencia');
  const statusAt = header.indexOf('Estado de Asistencia');
  if (idAt < 0 || nameAt < 0 || timeAt < 0 || statusAt < 0) {
    throw httpError('Faltan columnas del reloj en el XML.');
  }

  const punches = [];
  for (let index = headerIndex + 1; index < rows.length; index += 1) {
    const cells = rowCells(rows[index]);
    const deviceUserId = String(cells[idAt] || '').trim();
    const deviceName = String(cells[nameAt] || '').trim();
    const time = parsePunchTime(cells[timeAt]);
    const status = normalizeStatus(cells[statusAt]);
    if (!deviceUserId && !deviceName && !cells[timeAt]) continue;
    if (!deviceUserId || !deviceName || !time || !status) {
      throw httpError(`La fila ${index + 1} del XML no trae ID, nombre, hora y estado.`);
    }
    punches.push({
      device_user_id: deviceUserId,
      device_name: deviceName.slice(0, 80),
      punched_at: time.isoLocal,
      work_date: time.date,
      display_time: time.display,
      punch_status: status,
      method: methodAt >= 0 ? String(cells[methodAt] || '').trim() || null : null,
    });
  }

  if (!punches.length) throw httpError('El XML no trae marcas de asistencia.');

  const dates = punches.map((punch) => punch.work_date).sort();
  return {
    period_from: periodFrom,
    period_to: periodTo,
    observed_from: dates[0],
    observed_to: dates[dates.length - 1],
    punches,
  };
}

/**
 * Arma la jornada en orden de hora.
 * Dos entradas seguidas, dos salidas seguidas, o una marca sin su pareja, dejan el día en revisión.
 * Dos parejas completas el mismo día se suman.
 */
function buildDayFromPunches(punches) {
  const ordered = [...(punches || [])].sort((a, b) => String(a.punched_at).localeCompare(String(b.punched_at)));
  const pairs = [];
  let openIn = null;
  let reason = null;

  for (const punch of ordered) {
    if (punch.punch_status === 'entrada') {
      if (openIn) {
        reason = 'Hay dos entradas seguidas.';
        break;
      }
      openIn = punch;
      continue;
    }
    if (!openIn) {
      reason = 'Hay una salida sin entrada.';
      break;
    }
    const start = new Date(openIn.punched_at).getTime();
    const end = new Date(punch.punched_at).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      reason = 'La salida no es posterior a la entrada.';
      break;
    }
    pairs.push({
      entrada: openIn.punched_at,
      salida: punch.punched_at,
      minutes: Math.round((end - start) / 60000),
    });
    openIn = null;
  }

  if (!reason && openIn) reason = 'Falta la salida.';
  if (!reason && !pairs.length) reason = 'No hay una jornada completa.';

  const minutes = pairs.reduce((sum, pair) => sum + pair.minutes, 0);
  return {
    status: reason ? 'revision' : 'completa',
    review_reason: reason,
    worked_minutes: reason ? 0 : minutes,
    pairs,
  };
}

module.exports = {
  parseAttendanceXml,
  buildDayFromPunches,
};
