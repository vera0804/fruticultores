/**
 * Recepciones anotadas en esta computadora mientras no hay red.
 * El número del lote es temporal hasta que el servidor confirma el alta.
 */

export const RECEPTION_DRAFTS_DB_NAME = 'wardi_reception_drafts';
const DB_NAME = RECEPTION_DRAFTS_DB_NAME;
const STORE = 'drafts';
const DB_VERSION = 1;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
  });
}

export async function listReceptionDrafts() {
  const db = await openDb();
  try {
    const rows = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const q = tx.objectStore(STORE).getAll();
      q.onsuccess = () => resolve(q.result || []);
      q.onerror = () => reject(q.error);
    });
    return rows.sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
  } finally {
    db.close();
  }
}

export async function saveReceptionDraft(draft) {
  const db = await openDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.objectStore(STORE).put(draft);
    });
  } finally {
    db.close();
  }
}

export async function removeReceptionDraft(id) {
  const db = await openDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.objectStore(STORE).delete(id);
    });
  } finally {
    db.close();
  }
}

export async function countReceptionDrafts() {
  const rows = await listReceptionDrafts();
  return rows.length;
}
