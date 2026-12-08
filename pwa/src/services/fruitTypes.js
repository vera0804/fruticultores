import { apiRequest } from './api.js';

function toQuery(params) {
  const qs = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') qs.set(key, String(value));
  });
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export function listFruitTypes(filters = {}) {
  return apiRequest(`/api/fruit-types${toQuery(filters)}`);
}

export function createFruitType(payload) {
  return apiRequest('/api/fruit-types', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateFruitType(id, payload) {
  return apiRequest(`/api/fruit-types/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function setFruitTypeActive(id, isActive) {
  return apiRequest(`/api/fruit-types/${id}/active`, {
    method: 'PATCH',
    body: JSON.stringify({ is_active: !!isActive }),
  });
}
