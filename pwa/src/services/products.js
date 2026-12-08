import { apiRequest } from './api.js';

export function listProducts({ q = '', status = 'active', missingCabys = false } = {}) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (status) params.set('status', status);
  if (missingCabys) params.set('missing_cabys', '1');
  const query = params.toString();
  return apiRequest(`/api/products${query ? `?${query}` : ''}`);
}

export function nextProductCode() {
  return apiRequest('/api/products/next-code');
}

export function saveProduct(payload, productId) {
  return apiRequest(productId ? `/api/products/${productId}` : '/api/products', {
    method: productId ? 'PATCH' : 'POST',
    body: JSON.stringify(payload),
  });
}

export function searchCabys(q) {
  return apiRequest(`/api/fiscal/cabys?q=${encodeURIComponent(q)}`);
}

export function searchEconomicActivities(q) {
  return apiRequest(`/api/fiscal/economic-activities?q=${encodeURIComponent(q)}`);
}

export function suggestCabysTax(cabysId) {
  return apiRequest(`/api/fiscal/cabys/${cabysId}/tax`);
}

export function listTaxes() {
  return apiRequest('/api/fiscal/taxes');
}

export function listMagCategories() {
  return apiRequest('/api/fiscal/mag-categories');
}

export function searchMagAnnex(categoryId, q) {
  return apiRequest(`/api/fiscal/mag-categories/${categoryId}/items?q=${encodeURIComponent(q)}`);
}
