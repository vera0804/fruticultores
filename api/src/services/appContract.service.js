const { pool, basePool } = require('../db');
const { getTenantStore } = require('../db/tenantContext');
const config = require('../config');
const auditService = require('./audit.service');

async function queryForClient(clientId, text, params) {
  const store = getTenantStore();
  if (store?.client) {
    return store.client.query(text, params);
  }
  if (!clientId) {
    return pool.query(text, params);
  }
  const client = await basePool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [String(clientId)]);
    const result = await client.query(text, params);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw e;
  } finally {
    client.release();
  }
}

function getContractVersion() {
  return config.appContractVersion;
}

function roleMustAcceptTerms(role) {
  const r = String(role || '').trim().toLowerCase();
  return r === 'admin' || r === 'administrador';
}

/**
 * @param {string} clientId
 * @param {string} [version]
 */
async function hasActiveContract(clientId, version = getContractVersion()) {
  if (!clientId) return false;
  const res = await queryForClient(
    clientId,
    `SELECT 1 FROM app_contracts
     WHERE client_id = $1::uuid
       AND is_active = true
       AND version = $2
     LIMIT 1`,
    [clientId, version]
  );
  return res.rowCount > 0;
}

/**
 * @param {string} clientId
 */
async function getPreviousAcceptedVersion(clientId) {
  if (!clientId) return null;
  const res = await queryForClient(
    clientId,
    `SELECT version
     FROM app_contracts
     WHERE client_id = $1::uuid
     ORDER BY accepted_at DESC
     LIMIT 1`,
    [clientId]
  );
  return res.rows[0]?.version ?? null;
}

/**
 * @param {{ role?: string|null, clientId?: string|null }} params
 */
async function contractFieldsForProfile({ role, clientId }) {
  const contractVersion = getContractVersion();
  if (!roleMustAcceptTerms(role) || !clientId) {
    return {
      requiresContractAcceptance: false,
      contractVersion,
      previousContractVersion: null,
    };
  }

  const active = await hasActiveContract(clientId, contractVersion);
  if (active) {
    return {
      requiresContractAcceptance: false,
      contractVersion,
      previousContractVersion: null,
    };
  }

  const previousContractVersion = await getPreviousAcceptedVersion(clientId);
  return {
    requiresContractAcceptance: true,
    contractVersion,
    previousContractVersion,
  };
}

/**
 * @param {{ role?: string|null, clientId?: string|null }} params
 */
async function requiresAcceptance({ role, clientId }) {
  const fields = await contractFieldsForProfile({ role, clientId });
  return fields.requiresContractAcceptance;
}

function createContractAcceptanceRequiredError() {
  const err = new Error(
    'Debe aceptar los términos y condiciones antes de continuar.'
  );
  err.code = 'CONTRACT_ACCEPTANCE_REQUIRED';
  err.status = 403;
  return err;
}

/**
 * @param {{ clientId: string, userId: string, version: string, ip?: string|null, userAgent?: string|null }} params
 */
async function acceptContract({ clientId, userId, version, ip, userAgent }) {
  const expectedVersion = getContractVersion();
  const submitted = String(version || '').trim();
  if (!submitted) {
    const err = new Error('La versión del contrato es obligatoria.');
    err.status = 400;
    throw err;
  }
  if (submitted !== expectedVersion) {
    const err = new Error(
      `La versión del contrato debe ser ${expectedVersion}.`
    );
    err.status = 400;
    throw err;
  }

  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query(
      `UPDATE app_contracts
       SET is_active = false, updated_at = NOW()
       WHERE client_id = $1::uuid AND is_active = true`,
      [clientId]
    );
    await db.query(
      `INSERT INTO app_contracts (client_id, version, accepted_at, accepted_by, is_active)
       VALUES ($1::uuid, $2, NOW(), $3::uuid, true)`,
      [clientId, submitted, userId]
    );
    await db.query('COMMIT');
  } catch (e) {
    try {
      await db.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw e;
  } finally {
    db.release();
  }

  await auditService.logSecurityEvent({
    eventType: 'contract_accepted',
    userId,
    clientId,
    ipAddress: ip,
    userAgent,
    metadata: { version: submitted },
  });

  return contractFieldsForProfile({ role: 'admin', clientId });
}

module.exports = {
  getContractVersion,
  roleMustAcceptTerms,
  hasActiveContract,
  getPreviousAcceptedVersion,
  contractFieldsForProfile,
  requiresAcceptance,
  acceptContract,
  createContractAcceptanceRequiredError,
};
