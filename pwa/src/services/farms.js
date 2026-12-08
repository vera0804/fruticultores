import { apiRequest } from './api.js';
import { getOfflineTenantSegmentForCache } from '../offline/offlineCacheScope.js';

function farmsListCacheKey(includeInactive) {
  return `farms:list:cache:v2:${getOfflineTenantSegmentForCache()}:${includeInactive ? '1' : '0'}`;
}

function empresaCacheKey() {
  return `farms:empresa:cache:v1:${getOfflineTenantSegmentForCache()}`;
}

function saveListCache(includeInactive, payload) {
  try {
    localStorage.setItem(farmsListCacheKey(includeInactive), JSON.stringify(payload));
  } catch {
    /* ignore */
  }
}

function readListCache(includeInactive) {
  try {
    const raw = localStorage.getItem(farmsListCacheKey(includeInactive));
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function saveEmpresaCache(empresa) {
  try {
    localStorage.setItem(
      empresaCacheKey(),
      JSON.stringify({ empresa, cachedAt: Date.now() })
    );
    saveListCache(false, {
      rows: empresa ? [empresa] : [],
      includeInactive: false,
      cachedAt: Date.now(),
    });
  } catch {
    /* ignore */
  }
}

function readEmpresaCache() {
  try {
    const raw = localStorage.getItem(empresaCacheKey());
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function listFarms({ includeInactive = false } = {}) {
  const q = includeInactive ? '?includeInactive=true' : '';
  const path = `/api/farms${q}`;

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
    if (isOffline && cached && !!cached.includeInactive === !!includeInactive) {
      return Array.isArray(cached.rows) ? cached.rows : [];
    }
    throw e;
  }
}

/** Ficha única de empresa del tenant (GET /api/farms/empresa). */
export async function getEmpresa() {
  try {
    const empresa = await apiRequest('/api/farms/empresa');
    saveEmpresaCache(empresa);
    return empresa;
  } catch (e) {
    const cached = readEmpresaCache();
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline && cached?.empresa) {
      return cached.empresa;
    }
    throw e;
  }
}

export async function updateEmpresa(farmId, payload) {
  const result = await apiRequest(`/api/farms/${farmId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  saveEmpresaCache(result);
  return result;
}

export function recalculateEmpresaArea() {
  return apiRequest('/api/farms/empresa/recalculate-area', { method: 'POST' });
}

/** @deprecated La empresa se crea al dar de alta la organización; no usar en UI cliente. */
export function createFarm(payload) {
  return apiRequest('/api/farms', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateFarm(farmId, payload) {
  return updateEmpresa(farmId, payload);
}

/** @deprecated No se puede inactivar la empresa. */
export function inactivateFarm(farmId) {
  return apiRequest(`/api/farms/${farmId}/inactivate`, { method: 'POST' });
}

/** @deprecated No se usa en el modelo Empresa única. */
export function activateFarm(farmId) {
  return apiRequest(`/api/farms/${farmId}/activate`, { method: 'POST' });
}
