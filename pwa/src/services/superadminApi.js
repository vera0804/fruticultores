import { apiRequest } from './api.js';

export function fetchSuperadminPlans() {
  return apiRequest('/api/superadmin/plans');
}

export function fetchSuperadminPlansAll() {
  return apiRequest('/api/superadmin/plans/all');
}

export function fetchSuperadminPlanImpact(planId) {
  return apiRequest(`/api/superadmin/plans/${planId}/impact`);
}

export function createSuperadminPlan(payload) {
  return apiRequest('/api/superadmin/plans', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateSuperadminPlan(planId, payload) {
  return apiRequest(`/api/superadmin/plans/${planId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deactivateSuperadminPlan(planId, { acknowledge_affected_clients = false } = {}) {
  return apiRequest(`/api/superadmin/plans/${planId}/deactivate`, {
    method: 'POST',
    body: JSON.stringify({ acknowledge_affected_clients }),
  });
}

export function fetchSuperadminClients() {
  return apiRequest('/api/superadmin/clients');
}

export function fetchSuperadminClient(clientId) {
  return apiRequest(`/api/superadmin/clients/${clientId}`);
}

export function updateSuperadminClientName(clientId, name) {
  return apiRequest(`/api/superadmin/clients/${clientId}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  });
}

export function updateSuperadminClientAdminEmail(clientId, adminEmail) {
  return apiRequest(`/api/superadmin/clients/${clientId}/admin`, {
    method: 'PATCH',
    body: JSON.stringify({ admin_email: adminEmail }),
  });
}

export function resendSuperadminClientAdminCredentials(clientId, payload = {}) {
  return apiRequest(`/api/superadmin/clients/${clientId}/admin/resend-credentials`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function setSuperadminClientStatus(clientId, status) {
  return apiRequest(`/api/superadmin/clients/${clientId}/status`, {
    method: 'POST',
    body: JSON.stringify({ status }),
  });
}

export function createSuperadminClient(payload) {
  return apiRequest('/api/superadmin/clients', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function superadminEnterTenant(clientId) {
  return apiRequest('/api/superadmin/session/tenant', {
    method: 'POST',
    body: JSON.stringify({ client_id: clientId }),
  });
}

export function superadminLeaveTenant() {
  return apiRequest('/api/superadmin/session/tenant', {
    method: 'DELETE',
  });
}

export function fetchSuperadminJobPositions() {
  return apiRequest('/api/superadmin/job-positions?active=all');
}

export function createSuperadminJobPosition(payload) {
  return apiRequest('/api/superadmin/job-positions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateSuperadminJobPosition(positionId, payload) {
  return apiRequest(`/api/superadmin/job-positions/${positionId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function setSuperadminJobPositionActive(positionId, isActive) {
  return apiRequest(`/api/superadmin/job-positions/${positionId}/active`, {
    method: 'PATCH',
    body: JSON.stringify({ is_active: !!isActive }),
  });
}

export function renewSuperadminClientLicense(clientId, payload) {
  return apiRequest(`/api/superadmin/clients/${clientId}/license/renew`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
