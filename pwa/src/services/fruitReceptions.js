import { apiRequest } from './api.js';

export function listFruitReceptions(params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    search.set(key, String(value));
  });
  const qs = search.toString();
  return apiRequest(`/api/fruit-receptions${qs ? `?${qs}` : ''}`);
}

export function createFruitReception(payload) {
  return apiRequest('/api/fruit-receptions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateFruitReception(receptionId, payload) {
  return apiRequest(`/api/fruit-receptions/${receptionId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function voidFruitReception(receptionId) {
  return apiRequest(`/api/fruit-receptions/${receptionId}/void`, { method: 'POST' });
}
