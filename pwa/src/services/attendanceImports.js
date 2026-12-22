import { apiRequest } from './api.js';

function toQuery(params) {
  const qs = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') qs.set(key, String(value));
  });
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export function getAttendanceMeta() {
  return apiRequest('/api/attendance-imports/meta');
}

export function getAttendanceSummary(filters) {
  return apiRequest(`/api/attendance-imports/summary${toQuery(filters)}`);
}

export function listAttendanceImports() {
  return apiRequest('/api/attendance-imports');
}

export function getAttendanceImport(id) {
  return apiRequest(`/api/attendance-imports/${id}`);
}

export function uploadAttendanceXml(payload) {
  return apiRequest('/api/attendance-imports', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function mapAttendancePerson(importId, deviceUserId, payload) {
  return apiRequest(`/api/attendance-imports/${importId}/people/${encodeURIComponent(deviceUserId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function createAttendanceWorker(importId, payload) {
  return apiRequest(`/api/attendance-imports/${importId}/workers`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function addAttendancePunch(importId, payload) {
  return apiRequest(`/api/attendance-imports/${importId}/punches`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function ignoreAttendancePunch(importId, punchId) {
  return apiRequest(`/api/attendance-imports/${importId}/punches/${punchId}/ignore`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function resolveAttendanceDay(importId, dayId, resolution) {
  return apiRequest(`/api/attendance-imports/${importId}/days/${dayId}/resolve`, {
    method: 'POST',
    body: JSON.stringify({ resolution }),
  });
}

export function closeAttendanceImport(importId) {
  return apiRequest(`/api/attendance-imports/${importId}/close`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function getAttendanceHourLines(filters) {
  return apiRequest(`/api/attendance-imports/hour-lines${toQuery(filters)}`);
}
