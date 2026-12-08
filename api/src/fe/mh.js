'use strict';

const { httpError } = require('./consecutive');

const STAG = {
  tokenUrl: 'https://idp.comprobanteselectronicos.go.cr/auth/realms/rut-stag/protocol/openid-connect/token',
  recepcionUrl: 'https://api-sandbox.comprobanteselectronicos.go.cr/recepcion/v1/recepcion',
  clientId: 'api-stag',
};

const tokenCache = new Map();
const TOKEN_SKEW_MS = 60_000;

function assertStag() {
  if (process.env.FE_ENVIRONMENT === 'prod') {
    throw httpError('La emisión a producción está cerrada. Este sistema solo transmite a STAG.', 403);
  }
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  const text = await response.text();
  let body = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { ok: response.ok, status: response.status, body, text };
}

async function requestAccessToken({ username, password }) {
  assertStag();
  const params = new URLSearchParams({
    grant_type: 'password',
    client_id: STAG.clientId,
    username: String(username || '').trim(),
    password: String(password || ''),
  });
  let result;
  try {
    result = await fetchJson(STAG.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
  } catch (error) {
    throw httpError(`No se pudo conectar con ATV de Hacienda en STAG: ${error.message}`, 503);
  }
  if (!result.ok || !result.body?.access_token) {
    const detail = result.body?.error_description || result.body?.error || result.text || `HTTP ${result.status}`;
    throw httpError(`Hacienda rechazó las credenciales ATV de STAG: ${detail}`, 502);
  }
  return {
    accessToken: result.body.access_token,
    expiresAt: Date.now() + (Number(result.body.expires_in) || 300) * 1000,
  };
}

async function getAccessToken({ username, password, forceRefresh = false }) {
  const key = String(username || '').trim().toLowerCase();
  if (!forceRefresh) {
    const cached = tokenCache.get(key);
    if (cached && cached.expiresAt - TOKEN_SKEW_MS > Date.now()) return cached.accessToken;
  }
  const fresh = await requestAccessToken({ username, password });
  tokenCache.set(key, fresh);
  return fresh.accessToken;
}

function clearToken(username) {
  tokenCache.delete(String(username || '').trim().toLowerCase());
}

async function submitRecepcion({ token, clave, fecha, emisor, receptor, signedXml, consecutivoReceptor }) {
  assertStag();
  const payload = {
    clave,
    fecha,
    emisor: {
      tipoIdentificacion: emisor.idType,
      numeroIdentificacion: emisor.identification,
    },
    comprobanteXml: Buffer.from(signedXml, 'utf8').toString('base64'),
  };
  if (receptor?.identification) {
    payload.receptor = {
      tipoIdentificacion: receptor.idType,
      numeroIdentificacion: receptor.identification,
    };
  }
  if (consecutivoReceptor) payload.consecutivoReceptor = consecutivoReceptor;
  try {
    return await fetchJson(STAG.recepcionUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    const failure = httpError(`No se pudo enviar el comprobante a Hacienda: ${error.message}`, 503);
    failure.code = 'NETWORK';
    throw failure;
  }
}

async function consultRecepcion({ token, clave }) {
  assertStag();
  try {
    return await fetchJson(`${STAG.recepcionUrl}/${encodeURIComponent(clave)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch (error) {
    const failure = httpError(`No se pudo consultar el comprobante en Hacienda: ${error.message}`, 503);
    failure.code = 'NETWORK';
    throw failure;
  }
}

function mapMhState(indEstado) {
  const raw = String(indEstado || '').trim().toLowerCase();
  if (!raw) return 'unknown';
  if (raw.includes('acept')) return 'accepted';
  if (raw.includes('rechaz')) return 'rejected';
  if (raw.includes('proces') || raw.includes('recib') || raw.includes('enviad')) return 'sent';
  return 'unknown';
}

function readMhBody(body) {
  let ind = '';
  let detail = '';
  if (body && typeof body === 'object') {
    ind = body['ind-estado'] || body.ind_estado || body.indEstado || '';
    detail = body.detalle || body.mensaje || body.error || '';
    const raw = body['respuesta-xml'] || body.respuesta_xml;
    if (typeof raw === 'string' && raw) {
      try {
        const xml = Buffer.from(raw, 'base64').toString('utf8');
        const estado = xml.match(/<(?:\w+:)?EstadoMensaje>([^<]*)</);
        const message = xml.match(/<(?:\w+:)?DetalleMensaje>([^<]*)</);
        if (estado && !ind) ind = estado[1];
        if (message) detail = message[1];
      } catch {
        /* el JSON sigue siendo la fuente */
      }
    }
  } else if (typeof body === 'string') detail = body;
  return {
    ind: String(ind || '').slice(0, 80),
    detail: String(detail || '').replace(/\s+/g, ' ').trim().slice(0, 2000),
  };
}

module.exports = {
  getAccessToken,
  clearToken,
  submitRecepcion,
  consultRecepcion,
  mapMhState,
  readMhBody,
};
