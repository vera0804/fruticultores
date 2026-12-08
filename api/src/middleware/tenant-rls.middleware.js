'use strict';

const TENANT_CLOSE_PUBLIC_MESSAGE = 'Error interno del servidor.';

const config = require('../config');
const { basePool } = require('../db/poolProxy');
const { runWithTenantStore } = require('../db/tenantContext');

function writeTenantCloseFailure(res, originalEnd, chunk, encoding, callback) {
  if (res.headersSent) return originalEnd(chunk, encoding, callback);
  res.statusCode = 500;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return originalEnd(JSON.stringify({ message: TENANT_CLOSE_PUBLIC_MESSAGE }));
}

/**
 * Una respuesta de error, o una conexión cerrada antes de responder, no puede
 * confirmar inserciones que ya se ejecutaron en la transacción de la petición.
 * @param {{ writableEnded?: boolean, statusCode?: number }} res
 * @returns {'commit' | 'rollback'}
 */
function tenantTransactionAction(res) {
  if (!res || res.writableEnded !== true) return 'rollback';
  if (Number(res.statusCode) >= 400) return 'rollback';
  return 'commit';
}

/**
 * @param {import('pg').PoolClient} client
 * @param {{ writableEnded?: boolean, statusCode?: number }} res
 */
async function closeTenantTransaction(client, res) {
  const action = tenantTransactionAction(res);
  try {
    await client.query(action === 'commit' ? 'COMMIT' : 'ROLLBACK');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* La transacción ya no se puede cerrar con COMMIT. */
    }
    console.error('tenant RLS transaction end', error);
    throw error;
  }
}

/**
 * Abre una transacción por request HTTP, fija app.tenant_id (SET LOCAL) y enruta pool.query
 * a esa conexión. Requiere DATABASE_URL con rol sin SUPERUSER/BYPASSRLS para que RLS aplique.
 */
function bindTenantRlsContext(req, res, next) {
  if (!config.tenantRlsRequestScope) {
    return next();
  }

  const tenantId = req.user?.clientId != null ? String(req.user.clientId).trim() : '';
  if (!tenantId) {
    return next();
  }

  let settling = null;

  const settle = (outcome) => {
    if (settling) return settling;
    const client = req._tenantRlsClient;
    if (!client) {
      settling = Promise.resolve();
      return settling;
    }
    settling = closeTenantTransaction(client, outcome)
      .finally(() => {
        try {
          client.release();
        } catch {
          /* ignore */
        }
        req._tenantRlsClient = null;
      });
    return settling;
  };

  basePool
    .connect()
    .then(async (client) => {
      req._tenantRlsClient = client;
      const userId = req.user?.id != null ? String(req.user.id).trim() : '';
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      await client.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);

      const originalEnd = res.end.bind(res);
      let ended = false;
      res.end = function endAfterTenantCommit(chunk, encoding, callback) {
        if (ended) return originalEnd(chunk, encoding, callback);
        ended = true;
        const statusCode = res.statusCode;
        return settle({ writableEnded: true, statusCode })
          .then(() => originalEnd(chunk, encoding, callback))
          .catch(() => writeTenantCloseFailure(res, originalEnd, chunk, encoding, callback));
      };

      res.once('close', () => {
        if (settling || res.writableEnded) return;
        settle({ writableEnded: false, statusCode: res.statusCode }).catch(() => {});
      });

      runWithTenantStore({ client, tenantId, userId }, () => {
        next();
      });
    })
    .catch((e) => {
      console.error('bindTenantRlsContext', e);
      const client = req._tenantRlsClient;
      req._tenantRlsClient = null;
      const release = () => {
        if (!client) return Promise.resolve();
        return client.query('ROLLBACK').catch(() => {}).then(() => client.release()).catch(() => {});
      };
      release().finally(() => next(e));
    });
}

module.exports = {
  bindTenantRlsContext,
  tenantTransactionAction,
  closeTenantTransaction,
  writeTenantCloseFailure,
  TENANT_CLOSE_PUBLIC_MESSAGE,
};
