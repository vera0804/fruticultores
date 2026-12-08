import { apiRequest } from './api.js';

export function getFeCatalogs() {
  return apiRequest('/api/fe/catalogs');
}

export function getFeSettings() {
  return apiRequest('/api/fe/settings');
}

export function saveFeSettings(payload) {
  return apiRequest('/api/fe/settings', { method: 'PUT', body: JSON.stringify(payload) });
}

export function testFeToken() {
  return apiRequest('/api/fe/settings/test-token', { method: 'POST', body: '{}' });
}

export function getSaleFe(saleId) {
  return apiRequest(`/api/fe/sales/${saleId}`);
}

export function emitSaleFe(saleId, payload) {
  return apiRequest(`/api/fe/sales/${saleId}`, { method: 'POST', body: JSON.stringify(payload) });
}

export function emitCreditNote(documentId, payload) {
  return apiRequest(`/api/fe/documents/${documentId}/credit`, { method: 'POST', body: JSON.stringify(payload) });
}

export function emitDebitNote(documentId, payload) {
  return apiRequest(`/api/fe/documents/${documentId}/debit`, { method: 'POST', body: JSON.stringify(payload) });
}

export function consultFeDocument(documentId) {
  return apiRequest(`/api/fe/documents/${documentId}/consult`, { method: 'POST', body: '{}' });
}

export function retryFeDocument(documentId) {
  return apiRequest(`/api/fe/documents/${documentId}/retry`, { method: 'POST', body: '{}' });
}

export function listFePurchases() {
  return apiRequest('/api/fe/purchases');
}

export function listSelectionPurchases() {
  return apiRequest('/api/fe/purchases/selections');
}

export function emitFec(payload) {
  return apiRequest('/api/fe/purchases/fec', { method: 'POST', body: JSON.stringify(payload) });
}

export function previewReceptor(xml) {
  return apiRequest('/api/fe/purchases/receptor/preview', { method: 'POST', body: JSON.stringify({ xml }) });
}

export function emitReceptor(payload) {
  return apiRequest('/api/fe/purchases/receptor', { method: 'POST', body: JSON.stringify(payload) });
}
