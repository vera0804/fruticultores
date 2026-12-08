import { apiRequest } from './api.js';

export function fetchOperationStats(params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    search.set(key, String(value));
  });
  const qs = search.toString();
  return apiRequest(`/api/stats/operation${qs ? `?${qs}` : ''}`);
}
