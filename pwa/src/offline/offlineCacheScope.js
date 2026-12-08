/**
 * Aísla caché offline (localStorage, Cache API e IndexedDB) por organización
 * y la purga al cambiar de organización o cerrar sesión.
 */
import { EXPENSES_DB_NAME } from './expensesSyncStore.js';
import { MUTATIONS_DB_NAME } from './mutationQueue.js';
import { OFFLINE_API_CACHE_NAME } from './offlineConfig.js';

export const OFFLINE_TENANT_SESSION_KEY = 'wardi_cache_tenant_seg';

function tenantSegmentFromUser(user) {
  if (!user || typeof user !== 'object') return 'anon';
  const id =
    user.clientId ||
    user.client_id ||
    user.actingClientId ||
    user.acting_client_id ||
    user.homeClientId ||
    user.home_client_id;
  if (id != null && String(id).trim()) return String(id).trim();
  return 'anon';
}

export async function dropStaleOfflineApiCaches() {
  if (typeof caches === 'undefined') return;
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith('wardi-api-read-') && name !== OFFLINE_API_CACHE_NAME)
      .map((name) => caches.delete(name)),
  );
}

export async function syncOfflineCacheContext(user, { dropIndexedDb = false } = {}) {
  if (typeof window === 'undefined') return;

  if (!user) {
    await purgeWardiOfflineDataStores({ dropIndexedDb });
    try {
      sessionStorage.removeItem(OFFLINE_TENANT_SESSION_KEY);
    } catch {
      /* ignore */
    }
    return;
  }

  const next = tenantSegmentFromUser(user);
  let prev = null;
  try {
    prev = sessionStorage.getItem(OFFLINE_TENANT_SESSION_KEY);
  } catch {
    prev = null;
  }

  if (prev != null && prev !== next) {
    await purgeWardiOfflineDataStores({ dropIndexedDb: true });
  }

  try {
    sessionStorage.setItem(OFFLINE_TENANT_SESSION_KEY, next);
  } catch {
    /* ignore */
  }
}

export function getOfflineTenantSegmentForCache() {
  if (typeof sessionStorage === 'undefined') return 'anon';
  try {
    return sessionStorage.getItem(OFFLINE_TENANT_SESSION_KEY) || 'anon';
  } catch {
    return 'anon';
  }
}

function deleteIndexedDatabase(name) {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      resolve();
      return;
    }
    try {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error || new Error('No se pudo borrar la cola local.'));
      request.onblocked = () => reject(new Error('La cola local sigue abierta.'));
    } catch (error) {
      reject(error);
    }
  });
}

async function offlineIndexedDbNames() {
  const known = [EXPENSES_DB_NAME, MUTATIONS_DB_NAME];
  if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') {
    return known;
  }
  try {
    const found = await indexedDB.databases();
    const names = found
      .map((db) => db && db.name)
      .filter((name) => typeof name === 'string' && name.startsWith('wardi_'));
    return [...new Set([...known, ...names])];
  } catch {
    return known;
  }
}

export async function purgeWardiOfflineDataStores({ dropIndexedDb = false } = {}) {
  if (typeof localStorage !== 'undefined') {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (
        k &&
        (k.startsWith('wardi:api-get:v1:') ||
          k.startsWith('wardi:api-get:v2:') ||
          k.startsWith('farms:list:cache:') ||
          k.startsWith('lots:list:cache:'))
      ) {
        keys.push(k);
      }
    }
    keys.forEach((k) => localStorage.removeItem(k));
  }

  if (typeof caches !== 'undefined') {
    const names = await caches.keys();
    const personal = names.filter((n) => n.includes('wardi-api') || n.startsWith('wardi-'));
    await Promise.all(personal.map((n) => caches.delete(n)));
    const left = await caches.keys();
    const stillThere = left.filter((n) => n.includes('wardi-api') || n.startsWith('wardi-'));
    if (stillThere.length) {
      throw new Error('No se pudo borrar el caché de lecturas.');
    }
  }

  if (!dropIndexedDb) return;

  const names = await offlineIndexedDbNames();
  await Promise.all(names.map((name) => deleteIndexedDatabase(name)));
}
