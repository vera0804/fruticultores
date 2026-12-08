import { apiRequest } from './api.js';
import { getOfflineTenantSegmentForCache } from '../offline/offlineCacheScope.js';
import { stripFarmIdFromJsonBody } from '../offline/offlineConfig.js';

const LOTS_LIST_CACHE_VERSION = 'v2';

function lotsListCacheKey(includeInactive) {
  return `lots:list:cache:${LOTS_LIST_CACHE_VERSION}:${getOfflineTenantSegmentForCache()}:${includeInactive ? '1' : '0'}`;
}

function saveListCache(includeInactive, payload) {
  try {
    localStorage.setItem(lotsListCacheKey(includeInactive), JSON.stringify(payload));
  } catch {
    // Best effort cache.
  }
}

function readListCache(includeInactive) {
  try {
    const raw = localStorage.getItem(lotsListCacheKey(includeInactive));
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function lotMutationBody(payload) {
  if (payload == null) return payload;
  if (typeof payload === 'string') return stripFarmIdFromJsonBody(payload);
  if (typeof payload !== 'object') return payload;
  const next = { ...payload };
  delete next.farm_id;
  delete next.farmId;
  return next;
}

/** Lista fincas operativas del tenant (sin filtro por empresa; el API usa la canónica). */
export async function listLots({ includeInactive = false } = {}) {
  const params = new URLSearchParams();
  if (includeInactive) params.set('include_inactive', 'true');
  const qs = params.toString();
  const path = `/api/lots${qs ? `?${qs}` : ''}`;

  try {
    const rows = await apiRequest(path);
    saveListCache(!!includeInactive, {
      rows,
      includeInactive: !!includeInactive,
      cachedAt: Date.now(),
    });
    return rows;
  } catch (e) {
    const cached = readListCache(!!includeInactive);
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline && cached && !!cached.includeInactive === !!includeInactive && Array.isArray(cached.rows)) {
      return cached.rows;
    }
    throw e;
  }
}

export function getLotById(lotId) {
  return apiRequest(`/api/lots/${lotId}`);
}

export function createLot(payload) {
  return apiRequest('/api/lots', {
    method: 'POST',
    body: JSON.stringify(lotMutationBody(payload)),
  });
}

export function updateLot(lotId, payload) {
  return apiRequest(`/api/lots/${lotId}`, {
    method: 'PATCH',
    body: JSON.stringify(lotMutationBody(payload)),
  });
}

export function setLotActive(lotId, isActive) {
  return apiRequest(`/api/lots/${lotId}/active`, {
    method: 'PATCH',
    body: JSON.stringify({ is_active: !!isActive }),
  });
}

export function getLotsMeta() {
  return apiRequest('/api/lots/meta');
}
