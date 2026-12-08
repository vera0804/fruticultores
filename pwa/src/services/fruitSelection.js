import { apiRequest } from './api.js';

function readCookie(name) {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export function listFruitSelection() {
  return apiRequest('/api/fruit-selections');
}

export function getFruitSelectionLot(lotId) {
  return apiRequest(`/api/fruit-selections/lots/${lotId}`);
}

export function saveFruitSelection(payload) {
  return apiRequest('/api/fruit-selections', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateFruitSelection(receiptId, payload) {
  return apiRequest(`/api/fruit-selections/${receiptId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function voidFruitSelection(receiptId) {
  return apiRequest(`/api/fruit-selections/${receiptId}/void`, { method: 'POST' });
}

export function resetFruitSelectionDraft(lotId) {
  return apiRequest(`/api/fruit-selections/lots/${lotId}/reset`, { method: 'POST' });
}

export function getFruitSelectionReceipt(receiptId) {
  return apiRequest(`/api/fruit-selections/${receiptId}`);
}

export async function downloadFruitSelectionPdf(receiptId, filename) {
  const res = await fetch(`/api/fruit-selections/${receiptId}/pdf`, {
    credentials: 'include',
    headers: {
      Accept: 'application/pdf',
      'X-CSRF-Token': readCookie('csrf_token') || readCookie('csrfToken') || readCookie('XSRF-TOKEN') || '',
    },
  });
  if (!res.ok) {
    let message = 'No se pudo generar el PDF.';
    try {
      const data = await res.json();
      if (data?.message) message = data.message;
    } catch {
      message = 'No se pudo generar el PDF.';
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename || 'recibo-seleccion.pdf';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
