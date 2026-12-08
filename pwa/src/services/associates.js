import { apiRequest } from './api.js';

export function listAssociateVarieties() {
  return apiRequest('/api/associates/varieties');
}

export function listAssociates({ includeInactive = false, search, limit, offset } = {}) {
  const params = new URLSearchParams();
  if (includeInactive) params.set('includeInactive', 'true');
  if (search) params.set('search', search);
  if (limit != null) params.set('limit', String(limit));
  if (offset != null) params.set('offset', String(offset));
  const query = params.toString();
  return apiRequest(`/api/associates${query ? `?${query}` : ''}`);
}

export async function listAllAssociates(params = {}) {
  const rows = [];
  let offset = 0;
  const limit = 100;
  for (let page = 0; page < 20; page += 1) {
    let data;
    try {
      data = await listAssociates({ ...params, limit, offset });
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

export function createAssociate(payload) {
  return apiRequest('/api/associates', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateAssociate(associateId, payload) {
  return apiRequest(`/api/associates/${associateId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

function readCookie(name) {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export async function downloadAffiliationBalancePdf(associateId, filename) {
  const res = await fetch(`/api/associates/${associateId}/affiliation/pdf`, {
    credentials: 'include',
    headers: {
      Accept: 'application/pdf',
      'X-CSRF-Token': readCookie('csrf_token') || readCookie('csrfToken') || readCookie('XSRF-TOKEN') || '',
    },
  });
  if (!res.ok) {
    let message = 'No se pudo generar el PDF de saldos de afiliación.';
    try {
      const data = await res.json();
      if (data?.message) message = data.message;
    } catch {
      message = 'No se pudo generar el PDF de saldos de afiliación.';
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename || 'saldos-afiliacion.pdf';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function getAssociateAffiliation(associateId) {
  return apiRequest(`/api/associates/${associateId}/affiliation`);
}

export function openAssociateAffiliation(associateId, payload) {
  return apiRequest(`/api/associates/${associateId}/affiliation`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function addAssociateAffiliationPayment(associateId, payload) {
  return apiRequest(`/api/associates/${associateId}/affiliation/payments`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function listAffiliationFees() {
  return apiRequest('/api/affiliation-fees');
}

export function createAffiliationFee(payload) {
  return apiRequest('/api/affiliation-fees', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateAffiliationFee(periodId, payload) {
  return apiRequest(`/api/affiliation-fees/${periodId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function setAssociateActive(associateId, isActive) {
  return apiRequest(`/api/associates/${associateId}/${isActive ? 'activate' : 'inactivate'}`, {
    method: 'POST',
  });
}
