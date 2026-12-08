import { apiRequest } from './api.js';

export function listJobPositions({ active = 'true' } = {}) {
  const params = new URLSearchParams();
  if (active) params.set('active', active);
  const qs = params.toString();
  return apiRequest(`/api/job-positions${qs ? `?${qs}` : ''}`);
}
