import { apiRequest } from './api.js';

export function listTransportUnits() {
  return apiRequest('/api/transport-units');
}

export function saveTransportUnit(payload, unitId) {
  return apiRequest(unitId ? `/api/transport-units/${unitId}` : '/api/transport-units', {
    method: unitId ? 'PATCH' : 'POST',
    body: JSON.stringify(payload),
  });
}

export function setTransportUnitActive(unitId, isActive) {
  return apiRequest(`/api/transport-units/${unitId}/active`, {
    method: 'PATCH',
    body: JSON.stringify({ is_active: isActive }),
  });
}

export function listTransportGuides() {
  return apiRequest('/api/transport-guides');
}

export function listTransportDrivers() {
  return apiRequest('/api/transport-guides/drivers');
}

export function listTransportPicks(guideId) {
  const query = guideId ? `?guideId=${encodeURIComponent(guideId)}` : '';
  return apiRequest(`/api/transport-guides/picks${query}`);
}

export function getTransportGuide(guideId) {
  return apiRequest(`/api/transport-guides/${guideId}`);
}

export function saveTransportGuide(payload, guideId) {
  return apiRequest(guideId ? `/api/transport-guides/${guideId}` : '/api/transport-guides', {
    method: guideId ? 'PATCH' : 'POST',
    body: JSON.stringify(payload),
  });
}

export function voidTransportGuide(guideId) {
  return apiRequest(`/api/transport-guides/${guideId}/void`, { method: 'POST' });
}
