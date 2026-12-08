import { apiRequest } from './api.js';

export function listFruitSales(params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    search.set(key, String(value));
  });
  const qs = search.toString();
  return apiRequest(`/api/fruit-sales${qs ? `?${qs}` : ''}`);
}

export function listReadySalePicks(search = '') {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  const qs = params.toString();
  return apiRequest(`/api/fruit-sales/ready-picks${qs ? `?${qs}` : ''}`);
}

export function getReadySalePick(pickId) {
  return apiRequest(`/api/fruit-sales/ready-picks/${pickId}`);
}

export function createFruitSale(payload) {
  return apiRequest('/api/fruit-sales', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function getFruitSale(saleId) {
  return apiRequest(`/api/fruit-sales/${saleId}`);
}

export function updateFruitSalePayment(saleId, payload) {
  return apiRequest(`/api/fruit-sales/${saleId}/payment`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function voidFruitSale(saleId) {
  return apiRequest(`/api/fruit-sales/${saleId}/void`, { method: 'POST' });
}

export function returnFruitSale(saleId, payload) {
  return apiRequest(`/api/fruit-sales/${saleId}/return`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function returnEntireFruitSale(saleId) {
  return apiRequest(`/api/fruit-sales/${saleId}/return-all`, { method: 'POST' });
}
