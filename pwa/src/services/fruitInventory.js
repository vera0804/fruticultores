import { apiRequest } from './api.js';

export function getFruitSummary() {
  return apiRequest('/api/fruit-inventory/summary');
}

export function getFruitStock(classification, fruitTypeId) {
  const params = new URLSearchParams({
    classification: String(classification),
    fruit_type_id: String(fruitTypeId || ''),
  });
  return apiRequest(`/api/fruit-inventory/stock?${params.toString()}`);
}

export function getFruitLotDistribution(id) {
  return apiRequest(`/api/fruit-inventory/lots/${id}/distribution`);
}

export function updateFruitLot(id, payload) {
  return apiRequest(`/api/fruit-inventory/lots/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deleteFruitLot(id) {
  return apiRequest(`/api/fruit-inventory/lots/${id}`, { method: 'DELETE' });
}

export function classifyFruitLot(id, payload) {
  return apiRequest(`/api/fruit-inventory/lots/${id}/classify`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function moveFruitLot(id, payload) {
  return apiRequest(`/api/fruit-inventory/lots/${id}/move`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function listInventoryCounts(fruitTypeId) {
  const params = new URLSearchParams({ fruit_type_id: String(fruitTypeId || '') });
  return apiRequest(`/api/fruit-inventory/counts?${params.toString()}`);
}

export function openInventoryCount(fruitTypeId) {
  return apiRequest('/api/fruit-inventory/counts', {
    method: 'POST',
    body: JSON.stringify({ fruitTypeId }),
  });
}

export function saveInventoryCount(id, lines) {
  return apiRequest(`/api/fruit-inventory/counts/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ lines }),
  });
}

export function closeInventoryCount(id, lines) {
  return apiRequest(`/api/fruit-inventory/counts/${id}/close`, {
    method: 'POST',
    body: JSON.stringify({ lines }),
  });
}

export function reclassifyOptions(fruitTypeId) {
  const params = new URLSearchParams({ fruit_type_id: String(fruitTypeId || '') });
  return apiRequest(`/api/fruit-inventory/reclassify?${params.toString()}`);
}

export function reclassifyInventory(payload) {
  return apiRequest('/api/fruit-inventory/reclassify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function unclassifyFruitLot(id, payload) {
  return apiRequest(`/api/fruit-inventory/lots/${id}/unclassify`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
