import { apiRequest } from './api.js';

export function listHarvestEstimatePeriods() {
  return apiRequest('/api/harvest-estimates/periods');
}

export function createHarvestEstimatePeriod(payload) {
  return apiRequest('/api/harvest-estimates/periods', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateHarvestEstimatePeriod(periodId, payload) {
  return apiRequest(`/api/harvest-estimates/periods/${periodId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deleteHarvestEstimatePeriod(periodId) {
  return apiRequest(`/api/harvest-estimates/periods/${periodId}`, {
    method: 'DELETE',
  });
}

export function getHarvestEstimatePeriod(periodId) {
  return apiRequest(`/api/harvest-estimates/periods/${periodId}`);
}

export function saveHarvestEstimateGeneral(periodId, kilos) {
  return apiRequest(`/api/harvest-estimates/periods/${periodId}/general`, {
    method: 'PUT',
    body: JSON.stringify({ kilos }),
  });
}

export function calculateHarvestEstimateGeneral(periodId) {
  return apiRequest(`/api/harvest-estimates/periods/${periodId}/general/calculate`, {
    method: 'POST',
  });
}

export function saveHarvestEstimateAssociate(periodId, associateId, kilos) {
  return apiRequest(`/api/harvest-estimates/periods/${periodId}/associates/${associateId}`, {
    method: 'PUT',
    body: JSON.stringify({ kilos }),
  });
}

export function calculateHarvestEstimateAssociate(periodId, associateId) {
  return apiRequest(
    `/api/harvest-estimates/periods/${periodId}/associates/${associateId}/calculate`,
    { method: 'POST' }
  );
}

export function saveHarvestEstimateFarm(periodId, farmId, kilos) {
  return apiRequest(`/api/harvest-estimates/periods/${periodId}/farms/${farmId}`, {
    method: 'PUT',
    body: JSON.stringify({ kilos }),
  });
}
