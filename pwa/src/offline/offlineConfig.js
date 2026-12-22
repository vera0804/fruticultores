/** Módulos del menú principal que deben operar sin conexión. */
export const OFFLINE_MENU_LABELS = new Set([
  'Trabajadores',
  'Registro de jornadas',
  'Gastos',
  'Recepción de fruta',
]);

export const OFFLINE_UNAVAILABLE_MESSAGE =
  'Usted está offline, esta funcionalidad estará disponible cuando vuelva a conectarse a una red';

/** Caché de lecturas offline. Un día; la versión anterior se descarta al abrir la app. */
export const OFFLINE_API_CACHE_NAME = 'wardi-api-read-v5';
export const OFFLINE_API_CACHE_MAX_AGE_SECONDS = 60 * 60 * 24;

/**
 * Lecturas que el navegador puede guardar en localStorage para seguir trabajando sin red.
 * El service worker no usa esta lista: las fichas de personas no quedan en Cache Storage.
 */
export const OFFLINE_API_GET_PREFIXES = [
  '/api/exchange-rate',
  '/api/farms',
  '/api/lots',
  '/api/geo',
  '/api/workers',
  '/api/job-positions',
  '/api/associates',
  '/api/fruit-receptions',
  '/api/labor-entries',
  '/api/calibers',
  '/api/fruit-types',
  '/api/association-expenses',
  '/api/expense-categories',
];

/** Lecturas sin datos personales. Solo estas entran al service worker. */
export const SERVICE_WORKER_API_CACHE_PREFIXES = [
  '/api/exchange-rate',
  '/api/farms',
  '/api/lots',
  '/api/geo',
  '/api/job-positions',
  '/api/calibers',
  '/api/fruit-types',
  '/api/expense-categories',
];

/**
 * Mutaciones en cola genérica (gastos usan expensesSyncStore aparte).
 */
export const OFFLINE_API_MUTATION_PREFIXES = [
  '/api/farms',
  '/api/lots',
  '/api/workers',
  '/api/labor-entries',
  '/api/calibers',
];

export const OFFLINE_MUTATION_EXCLUDED_PREFIXES = [
  '/api/association-expenses',
];

export function isOfflineMenuLabel(label) {
  return OFFLINE_MENU_LABELS.has(String(label || '').trim());
}

export function isOfflineSupportedGet(path) {
  const p = String(path || '');
  return OFFLINE_API_GET_PREFIXES.some((prefix) => p.startsWith(prefix));
}

export function isOfflineSupportedMutation(path, method) {
  const m = String(method || 'GET').toUpperCase();
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(m)) return false;
  const p = String(path || '');
  if (OFFLINE_MUTATION_EXCLUDED_PREFIXES.some((prefix) => p.startsWith(prefix))) {
    return false;
  }
  return OFFLINE_API_MUTATION_PREFIXES.some((prefix) => p.startsWith(prefix));
}

export function matchOfflineApiPathname(pathname) {
  return SERVICE_WORKER_API_CACHE_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

const IDEMPOTENT_CREATE_PATHS = new Set([
  '/api/lots',
  '/api/workers',
  '/api/labor-entries',
  '/api/labor-entries/bulk',
  '/api/calibers',
]);

export function isIdempotentCreate(path, method) {
  if (String(method || 'GET').toUpperCase() !== 'POST') return false;
  const pathname = String(path || '').split('?')[0];
  return IDEMPOTENT_CREATE_PATHS.has(pathname);
}

export function withClientRequestId(body) {
  let parsed = {};
  if (typeof body === 'string' && body) {
    try {
      const value = JSON.parse(body);
      if (value && typeof value === 'object' && !Array.isArray(value)) parsed = value;
    } catch {
      return body;
    }
  }
  if (parsed.client_request_id || parsed.clientRequestId) return JSON.stringify(parsed);
  parsed.client_request_id = crypto.randomUUID();
  return JSON.stringify(parsed);
}

/**
 * GET /api/lots sin farm_id: la empresa canónica la resuelve el API.
 * Unifica claves de caché y lecturas offline.
 */
export function normalizeLotsApiGetPath(path) {
  const raw = String(path || '');
  if (!raw.startsWith('/api/lots')) return raw;
  const q = raw.indexOf('?');
  const pathname = q >= 0 ? raw.slice(0, q) : raw;
  const search = q >= 0 ? raw.slice(q + 1) : '';
  if (!search) return pathname;
  try {
    const params = new URLSearchParams(search);
    params.delete('farm_id');
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  } catch {
    return pathname;
  }
}

/** Quita farm_id del JSON (cola offline / mutaciones de fincas operativas). */
export function stripFarmIdFromJsonBody(body) {
  if (body == null || body === '') return body;
  if (typeof body !== 'string') return body;
  try {
    const parsed = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return body;
    const next = { ...parsed };
    delete next.farm_id;
    delete next.farmId;
    return JSON.stringify(next);
  } catch {
    return body;
  }
}

/** Normaliza path y body antes de encolar o reenviar mutaciones offline. */
export function sanitizeOfflineMutation(path, method, body) {
  const p = String(path || '');
  const m = String(method || 'GET').toUpperCase();
  if (!p.startsWith('/api/lots')) return { path: p, body };
  if (m === 'GET') {
    return { path: normalizeLotsApiGetPath(p), body };
  }
  if (['POST', 'PUT', 'PATCH'].includes(m)) {
    return { path: p, body: stripFarmIdFromJsonBody(body) };
  }
  return { path: p, body };
}
