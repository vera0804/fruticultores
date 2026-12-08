import { apiRequest } from './api.js';

function toQuery(params) {
  const qs = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') qs.set(key, String(value));
  });
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export function listColdRooms(filters = {}) {
  return apiRequest(`/api/cold-rooms${toQuery(filters)}`);
}

export function createColdRoom(payload) {
  return apiRequest('/api/cold-rooms', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateColdRoom(id, payload) {
  return apiRequest(`/api/cold-rooms/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function setColdRoomActive(id, isActive) {
  return apiRequest(`/api/cold-rooms/${id}/active`, {
    method: 'PATCH',
    body: JSON.stringify({ is_active: !!isActive }),
  });
}
