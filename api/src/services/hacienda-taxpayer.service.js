'use strict';

const BASE = 'https://api.hacienda.go.cr/fe';
const TIMEOUT_MS = 20000;

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function digitsOnly(value) {
  return String(value || '').replace(/\D/g, '');
}

function normalizeIdentification(raw, idType, padZero = false) {
  let digits = digitsOnly(raw);
  if (!digits) httpError('La identificación es requerida para consultar Hacienda.', 400);
  const type = String(idType || '').toLowerCase().trim();
  const explicitJuridica = type === 'juridica' || type === '02';
  const explicitFisica = type === 'fisica' || type === '01';
  const isJuridica = explicitJuridica
    || (!explicitFisica && digits.replace(/^0+/, '').startsWith('3') && digits.length >= 10);
  if (isJuridica) {
    digits = digits.replace(/^0+/, '') || digits;
    if (digits.length > 10) digits = digits.slice(0, 10);
    if (digits.length < 10) {
      httpError('La cédula jurídica debe tener al menos 10 dígitos para consultar Hacienda.', 400);
    }
    return { identification: digits, kind: 'juridica' };
  }
  digits = digits.replace(/^0+/, '') || '0';
  return { identification: padZero ? `0${digits}` : digits, kind: 'fisica' };
}

function isProblemDetailsNotFound(json, status) {
  if (status === 404) return true;
  if (!json || typeof json !== 'object') return false;
  return Number(json.status) === 404 || String(json.title || '').toLowerCase() === 'not found';
}

function flag(value) {
  if (typeof value === 'boolean') return value;
  const text = String(value ?? '').trim().toUpperCase();
  if (['SI', 'S', 'TRUE', '1', 'ACTIVO'].includes(text)) return true;
  if (['NO', 'N', 'FALSE', '0', 'INACTIVO'].includes(text)) return false;
  return null;
}

async function getJson(path, identification) {
  const response = await fetch(`${BASE}/${path}?identificacion=${encodeURIComponent(identification)}`, {
    headers: { Accept: 'application/json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status >= 300 && response.status < 400) {
    httpError('Hacienda respondió con una redirección.', 503);
  }
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  const status = response.status === 200 && isProblemDetailsNotFound(json, 200) ? 404 : response.status;
  return { status, json };
}

async function lookupAgro(raw, idType) {
  const primary = normalizeIdentification(raw, idType);
  const candidates = [primary.identification];
  if (primary.kind === 'fisica') candidates.push(normalizeIdentification(raw, idType, true).identification);
  let last = null;
  for (const identification of candidates) {
    last = await getJson('agropecuario', identification);
    last.identification = identification;
    if (last.status !== 400) break;
  }
  return last;
}

function pickMagRecord(list) {
  if (!Array.isArray(list) || list.length === 0) return null;
  return list.find((row) => flag(row.indicadorActivoMAG ?? row.activo ?? row.registro) === true) || list[0];
}

function mapTaxpayer(json) {
  if (!json || typeof json !== 'object' || !json.nombre) return null;
  const activities = Array.isArray(json.actividades) ? json.actividades : [];
  return {
    name: String(json.nombre || '').trim(),
    idType: json.tipoIdentificacion || null,
    regimeCode: json.regimen?.codigo ?? null,
    regime: json.regimen?.descripcion ?? null,
    situation: {
      delinquent: flag(json.situacion?.moroso),
      omitted: flag(json.situacion?.omiso),
      status: json.situacion?.estado ?? null,
      office: json.situacion?.administracionTributaria ?? null,
    },
    activities: activities.map((activity) => ({
      code: activity.codigo ?? null,
      description: activity.descripcion ?? null,
      status: activity.estado ?? null,
      primary: activity.tipo === 'P',
    })),
  };
}

function mapMag(record) {
  if (!record) return null;
  const active = flag(record.indicadorActivoMAG ?? record.activo ?? record.registro ?? record.productor);
  return {
    name: record.nombreMAG ?? record.nombre ?? null,
    isActive: active === true,
    status: record.estadoMAG ?? record.estado ?? null,
    registeredOn: record.fechaAltaMAG ?? record.fechaAlta ?? null,
    removedOn: record.fechaBajaMAG ?? record.fechaBaja ?? null,
    source: record.fuenteMAG ?? null,
  };
}

function primaryActivity(taxpayer) {
  const activities = taxpayer?.activities || [];
  return activities.find((activity) => activity.primary) || activities[0] || null;
}

async function lookupTaxpayer({ identification, idType }) {
  const normalized = normalizeIdentification(identification, idType);
  const [taxpayerResult, agroResult] = await Promise.allSettled([
    getJson('ae', normalized.identification),
    lookupAgro(identification, idType),
  ]);
  if (taxpayerResult.status === 'rejected' && agroResult.status === 'rejected') {
    httpError('Hacienda no está disponible en este momento. Puede verificarlo de forma manual.', 503);
  }

  const taxpayerCall = taxpayerResult.status === 'fulfilled' ? taxpayerResult.value : null;
  const agroCall = agroResult.status === 'fulfilled' ? agroResult.value : null;
  const taxpayerFound = taxpayerCall?.status === 200 && !isProblemDetailsNotFound(taxpayerCall.json, taxpayerCall.status);
  const agroFound = agroCall?.status === 200 && !isProblemDetailsNotFound(agroCall.json, agroCall.status);
  const taxpayer = taxpayerFound ? mapTaxpayer(taxpayerCall.json) : null;
  const magList = agroFound ? (agroCall.json?.listaDatosMAG || agroCall.json?.datos || []) : [];
  const mag = agroFound ? mapMag(pickMagRecord(magList)) : null;
  const activity = primaryActivity(taxpayer);
  const checkedAt = new Date().toISOString();

  return {
    queriedAt: checkedAt,
    identificationQueried: {
      taxpayer: normalized.identification,
      agroProducer: agroCall?.identification || normalized.identification,
      kind: normalized.kind,
    },
    taxpayer: {
      found: Boolean(taxpayer),
      httpStatus: taxpayerCall?.status ?? null,
      message: taxpayerResult.status === 'rejected' ? 'No se pudo consultar la actividad económica.' : null,
      data: taxpayer,
    },
    agroProducer: {
      found: Boolean(mag),
      httpStatus: agroCall?.status ?? null,
      message: agroResult.status === 'rejected' ? 'No se pudo consultar el registro MAG.' : null,
      data: mag,
    },
    suggestedEconomicActivity: activity,
    applySuggestion: {
      name: taxpayer?.name || mag?.name || '',
      economicActivityCode: activity?.code || '',
      economicActivityName: activity?.description || '',
      isMagProducer: mag?.isActive === true,
      magProducerStatus: mag ? (mag.status || (mag.isActive ? 'Activo' : 'Inactivo')) : 'No registrado',
      magProducerName: mag?.name || '',
      magProducerCheckedAt: checkedAt,
    },
  };
}

module.exports = {
  lookupTaxpayer,
  normalizeIdentification,
};
