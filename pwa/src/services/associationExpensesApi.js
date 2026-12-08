import { apiRequest } from './api.js';

function qs(params) {
  const search = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    search.set(key, String(value));
  });
  const text = search.toString();
  return text ? `?${text}` : '';
}

export function listAssociationExpenses(params = {}) {
  return apiRequest(`/api/association-expenses${qs(params)}`);
}

export function getAssociationExpense(id) {
  return apiRequest(`/api/association-expenses/${encodeURIComponent(id)}`);
}

export function createAssociationExpense(body) {
  return apiRequest('/api/association-expenses', { method: 'POST', body: JSON.stringify(body) });
}

export function updateAssociationExpense(id, body) {
  return apiRequest(`/api/association-expenses/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function setAssociationExpenseActive(id, isActive) {
  return apiRequest(`/api/association-expenses/${encodeURIComponent(id)}/active`, {
    method: 'PATCH',
    body: JSON.stringify({ is_active: isActive }),
  });
}
