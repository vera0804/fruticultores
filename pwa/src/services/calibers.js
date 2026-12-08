import { apiRequest } from './api.js';

export function listCaliberPeriods(fruitTypeId) {
  const params = new URLSearchParams();
  if (fruitTypeId) params.set('fruit_type_id', fruitTypeId);
  const qs = params.toString();
  return apiRequest(`/api/calibers/periods${qs ? `?${qs}` : ''}`);
}

export function createCaliberPeriod(payload) {
  return apiRequest('/api/calibers/periods', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateCaliberPeriod(periodId, payload) {
  return apiRequest(`/api/calibers/periods/${periodId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function listCalibers({ includeInactive = false, search = '', periodId = '' } = {}) {
  const params = new URLSearchParams();
  if (includeInactive) params.set('include_inactive', 'true');
  if (search) params.set('search', search);
  if (periodId) params.set('period_id', periodId);
  const qs = params.toString();
  return apiRequest(`/api/calibers${qs ? `?${qs}` : ''}`);
}

export function createCaliber(payload) {
  return apiRequest('/api/calibers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateCaliber(caliberId, payload) {
  return apiRequest(`/api/calibers/${caliberId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function listCaliberCatalog(periodId) {
  const params = new URLSearchParams();
  if (periodId) params.set('period_id', periodId);
  const qs = params.toString();
  return apiRequest(`/api/calibers/catalog${qs ? `?${qs}` : ''}`);
}

export function preloadCaliberCatalog(periodId) {
  return apiRequest(`/api/calibers/periods/${periodId}/catalog`, { method: 'POST' });
}

export function deleteCaliber(caliberId) {
  return apiRequest(`/api/calibers/${caliberId}`, { method: 'DELETE' });
}

export function setCaliberActive(caliberId, isActive) {
  return apiRequest(`/api/calibers/${caliberId}/active`, {
    method: 'PATCH',
    body: JSON.stringify({ is_active: !!isActive }),
  });
}

