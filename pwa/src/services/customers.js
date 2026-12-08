import { apiRequest } from './api.js';

export function listCustomers({ search = '', status = 'active', limit, offset, detail = false } = {}) {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (status) params.set('status', status);
  if (detail) params.set('detail', '1');
  if (limit != null) params.set('limit', String(limit));
  if (offset != null) params.set('offset', String(offset));
  const query = params.toString();
  return apiRequest(`/api/customers${query ? `?${query}` : ''}`);
}

export async function listAllCustomers(params = {}) {
  const rows = [];
  let offset = 0;
  const limit = 100;
  for (let page = 0; page < 20; page += 1) {
    const data = await listCustomers({ ...params, limit, offset });
    const chunk = Array.isArray(data) ? data : data?.rows || [];
    rows.push(...chunk);
    const total = Array.isArray(data) ? chunk.length : Number(data?.total || chunk.length);
    offset += chunk.length;
    if (!chunk.length || offset >= total) break;
  }
  return rows;
}

export function listAssociateCalibers() {
  return apiRequest('/api/customers/associate-calibers');
}

export function getCustomer(id) {
  return apiRequest(`/api/customers/${id}`);
}

export function createCustomer(body) {
  return apiRequest('/api/customers', { method: 'POST', body: JSON.stringify(body) });
}

export function updateCustomer(id, body) {
  return apiRequest(`/api/customers/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
}

export function lookupCustomerHacienda({ identification, idType }) {
  const params = new URLSearchParams({ identification, idType });
  return apiRequest(`/api/customers/hacienda-lookup?${params}`);
}
