import { apiRequest } from './api.js';

export function listWorkers({ active = 'true', type, search, limit, offset } = {}) {
  const params = new URLSearchParams();
  if (active) params.set('active', active);
  if (type) params.set('type', type);
  if (search) params.set('search', search);
  if (limit != null) params.set('limit', String(limit));
  if (offset != null) params.set('offset', String(offset));
  const qs = params.toString();
  return apiRequest(`/api/workers${qs ? `?${qs}` : ''}`);
}

export async function listAllWorkers(params = {}) {
  const rows = [];
  let offset = 0;
  const limit = 100;
  for (let page = 0; page < 20; page += 1) {
    let data;
    try {
      data = await listWorkers({ ...params, limit, offset });
    } catch (err) {
      if (err?.code === 'OFFLINE_NO_CACHE' && rows.length) return rows;
      throw err;
    }
    const chunk = Array.isArray(data) ? data : data?.rows || [];
    rows.push(...chunk);
    const total = Array.isArray(data) ? chunk.length : Number(data?.total || chunk.length);
    offset += chunk.length;
    if (!chunk.length || offset >= total) break;
  }
  return rows;
}

export function getWorkerById(workerId) {
  return apiRequest(`/api/workers/${workerId}`);
}

export function createWorker(payload) {
  return apiRequest('/api/workers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateWorker(workerId, payload) {
  return apiRequest(`/api/workers/${workerId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function setWorkerActive(workerId, isActive) {
  return apiRequest(`/api/workers/${workerId}/active`, {
    method: 'PATCH',
    body: JSON.stringify({ is_active: !!isActive }),
  });
}

export function getWorkerVacation(workerId, asOf) {
  const q = asOf ? `?as_of=${encodeURIComponent(asOf)}` : '';
  return apiRequest(`/api/workers/${workerId}/vacation${q}`);
}

export function addWorkerVacationDays(workerId, payload) {
  return apiRequest(`/api/workers/${workerId}/vacation-days`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

