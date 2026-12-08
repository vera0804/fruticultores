import { apiRequest, isNetworkFailure } from '../services/api.js';
import { sanitizeOfflineMutation } from './offlineConfig.js';
import { listMutations, removeMutation } from './mutationQueue.js';
import { listReceptionDrafts, removeReceptionDraft, saveReceptionDraft } from './receptionDraftStore.js';
import { discardRetiredExpenseQueues, listPendingJobs, removePendingJob } from './expensesSyncStore.js';
import { reportOfflineSyncFailure } from './offlineSyncAlerts.js';
import {
  createAssociationExpense,
  setAssociationExpenseActive,
  updateAssociationExpense,
} from '../services/associationExpensesApi.js';

async function flushExpenseNamespace(namespace) {
  const jobs = await listPendingJobs(namespace);
  for (const job of jobs) {
    const p = job.payload;
    try {
      if (namespace === 'association_expenses') {
        if (p.kind === 'create') await createAssociationExpense(p.body);
        else if (p.kind === 'update') await updateAssociationExpense(p.id, p.body);
        else if (p.kind === 'active') await setAssociationExpenseActive(p.id, p.is_active);
      }
      await removePendingJob(namespace, job.id);
    } catch (e) {
      if (!navigator.onLine || isNetworkFailure(e)) break;
      reportOfflineSyncFailure({
        source: 'expense',
        expenseNamespace: namespace,
        jobId: job.id,
        message: e?.message || String(e),
        status: e?.status,
      });
      break;
    }
  }
}

export async function flushReceptionDrafts() {
  const drafts = await listReceptionDrafts();
  for (const draft of drafts) {
    try {
      await apiRequest('/api/fruit-receptions', {
        method: 'POST',
        body: JSON.stringify(draft.payload),
        skipOfflineQueue: true,
      });
      await removeReceptionDraft(draft.id);
    } catch (e) {
      if (!navigator.onLine || isNetworkFailure(e)) break;
      if (e?.status && e.status < 500) {
        await saveReceptionDraft({
          ...draft,
          row: { ...draft.row, sync_error: e.message || 'No se pudo enviar la recepción.' },
        });
        reportOfflineSyncFailure({
          source: 'reception',
          path: '/api/fruit-receptions',
          method: 'POST',
          message: e.message || String(e),
          status: e.status,
          jobId: draft.id,
        });
        continue;
      }
      reportOfflineSyncFailure({
        source: 'reception',
        path: '/api/fruit-receptions',
        method: 'POST',
        message: e?.message || String(e),
        status: e?.status,
        jobId: draft.id,
      });
      break;
    }
  }
}

export async function flushMutationQueue() {
  const jobs = await listMutations();
  for (const job of jobs) {
    try {
      const { path, body } = sanitizeOfflineMutation(job.path, job.method, job.body);
      await apiRequest(path, {
        method: job.method,
        body,
        headers: job.headers || undefined,
        skipOfflineQueue: true,
      });
      await removeMutation(job.id);
    } catch (e) {
      if (!navigator.onLine || isNetworkFailure(e)) break;
      reportOfflineSyncFailure({
        source: 'mutation',
        path: job.path,
        method: job.method,
        message: e?.message || String(e),
        status: e?.status,
        jobId: job.id,
      });
      break;
    }
  }
}

/** Sincroniza cola genérica + gastos al recuperar red. */
export async function flushAllOfflineSync() {
  if (!navigator.onLine) return;
  try {
    window.dispatchEvent(new CustomEvent('wardi-offline-sync-start'));
    await flushMutationQueue();
    await flushReceptionDrafts();
    await discardRetiredExpenseQueues();
    await flushExpenseNamespace('association_expenses');
  } finally {
    window.dispatchEvent(new CustomEvent('wardi-offline-sync-end'));
  }
}
