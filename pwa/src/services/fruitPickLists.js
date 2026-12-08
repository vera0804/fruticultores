import { apiRequest } from './api.js';

export function listFruitPickLists(params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    search.set(key, String(value));
  });
  const qs = search.toString();
  return apiRequest(`/api/fruit-pick-lists${qs ? `?${qs}` : ''}`);
}

export function getFruitPickList(pickId) {
  return apiRequest(`/api/fruit-pick-lists/${pickId}`);
}

export function saveFruitPickList(payload, pickId) {
  return apiRequest(pickId ? `/api/fruit-pick-lists/${pickId}` : '/api/fruit-pick-lists', {
    method: pickId ? 'PATCH' : 'POST',
    body: JSON.stringify(payload),
  });
}

export function closeFruitPickList(pickId, approve) {
  return apiRequest(`/api/fruit-pick-lists/${pickId}/close`, {
    method: 'POST',
    body: JSON.stringify({ approve: approve === true }),
  });
}

export function deleteFruitPickList(pickId) {
  return apiRequest(`/api/fruit-pick-lists/${pickId}`, { method: 'DELETE' });
}

export function reopenFruitPickList(pickId) {
  return apiRequest(`/api/fruit-pick-lists/${pickId}/reopen`, { method: 'POST' });
}

export function voidFruitPickList(pickId) {
  return apiRequest(`/api/fruit-pick-lists/${pickId}/void`, { method: 'POST' });
}
