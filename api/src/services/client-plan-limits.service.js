const { pool } = require('../db');

/** Cupos de usuarios activos por organización. */
const ACTIVE_ROLE_LIMITS = {
  admin: 4,
  junta: 6,
  planta: 1,
};

/**
 * Límites del plan asignado al cliente (LEFT JOIN: sin plan devuelve nulls).
 * @param {string} clientId
 */
async function getClientPlanLimits(clientId) {
  const res = await pool.query(
    `SELECT c.id AS client_id,
            c.plan_id,
            p.max_farms,
            p.max_lots_per_farm,
            p.max_users_admin,
            p.max_users_operario
     FROM clients c
     LEFT JOIN plans p ON p.id = c.plan_id
     WHERE c.id = $1`,
    [clientId]
  );
  return res.rows[0] || null;
}

async function countActiveLotsOnFarm({ db, clientId, farmId, excludeLotId = null }) {
  const cx = db || pool;
  const res = await cx.query(
    `SELECT COUNT(*)::int AS n
     FROM lots
     WHERE client_id = $1
       AND farm_id = $2
       AND is_active = true
       AND ($3::uuid IS NULL OR id <> $3::uuid)`,
    [clientId, farmId, excludeLotId]
  );
  return res.rows[0]?.n ?? 0;
}

/**
 * Impide más de una empresa (farms) activa según el plan (max_farms, default 1).
 * @param {{ db?: object, clientId: string, excludeFarmId?: string|null }} params
 */
async function assertMaxOneActiveFarm({ db, clientId, excludeFarmId = null }) {
  const cx = db || pool;
  const row = await getClientPlanLimits(clientId);
  if (!row) {
    const err = new Error('Cliente no encontrado.');
    err.status = 404;
    throw err;
  }
  if (row.plan_id == null) {
    const err = new Error('El cliente no tiene un plan asignado.');
    err.status = 409;
    throw err;
  }
  const maxFarms = row.max_farms == null ? 1 : Number(row.max_farms);
  const res = await cx.query(
    `SELECT COUNT(*)::int AS n
     FROM farms
     WHERE client_id = $1
       AND is_active = true
       AND ($2::uuid IS NULL OR id <> $2::uuid)`,
    [clientId, excludeFarmId]
  );
  const activeOthers = res.rows[0]?.n ?? 0;
  if (activeOthers >= maxFarms) {
    const err = new Error('El cliente ya tiene una empresa activa.');
    err.status = 409;
    throw err;
  }
}

/**
 * Impide crear o activar una finca operativa si se alcanzó max_lots_per_farm del plan.
 * @param {{ db?: object, clientId: string, farmId: string, excludeLotId?: string|null }} params
 */
async function assertLotCapacityOnFarm({ db, clientId, farmId, excludeLotId = null }) {
  const row = await getClientPlanLimits(clientId);
  if (!row) {
    const err = new Error('Cliente no encontrado.');
    err.status = 404;
    throw err;
  }
  if (row.plan_id == null) {
    const err = new Error('El cliente no tiene un plan asignado.');
    err.status = 409;
    throw err;
  }
  const max = row.max_lots_per_farm;
  if (max == null) return;
  const n = await countActiveLotsOnFarm({ db, clientId, farmId, excludeLotId });
  if (n >= Number(max)) {
    const err = new Error(
      'Has alcanzado el máximo de fincas operativas activas permitidas por tu plan.'
    );
    err.status = 409;
    throw err;
  }
}

async function countActiveUsersByRoleName(clientId, roleNameNorm, { excludeUserId = null } = {}) {
  const res = await pool.query(
    `SELECT COUNT(*)::int AS n
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.client_id = $1
       AND u.is_active = true
       AND lower(trim(r.name)) = $2
       AND ($3::uuid IS NULL OR u.id <> $3::uuid)`,
    [clientId, roleNameNorm, excludeUserId]
  );
  return res.rows[0]?.n ?? 0;
}

/**
 * Valida cupo de rol en el plan al sumar `additionalActive` usuarios activos con ese rol
 * (p. ej. 1 al crear o reactivar; al cambiar rol, excluir al usuario y sumar 1 para el rol destino).
 * @param {{ clientId: string, roleName: string, excludeUserId?: string|null, additionalActive?: number }} params
 */
async function assertUserRoleSlotAvailable({
  clientId,
  roleName,
  excludeUserId = null,
  additionalActive = 1,
}) {
  const row = await getClientPlanLimits(clientId);
  if (!row) {
    const err = new Error('Cliente no encontrado.');
    err.status = 404;
    throw err;
  }
  if (row.plan_id == null) {
    const err = new Error('El cliente no tiene un plan asignado.');
    err.status = 409;
    throw err;
  }
  const r = String(roleName || '').trim().toLowerCase();
  const max = ACTIVE_ROLE_LIMITS[r];
  const limitMessage = {
    admin: 'Puede haber hasta 4 administradores activos.',
    junta: 'Puede haber hasta 6 miembros de junta activos.',
    planta: 'Solo puede haber un usuario de planta activo.',
  }[r];
  if (max == null) {
    const err = new Error('El rol debe ser administrador, miembro de junta o rol de planta.');
    err.status = 400;
    throw err;
  }
  const n = await countActiveUsersByRoleName(clientId, r, { excludeUserId });
  if (n + Number(additionalActive) > Number(max)) {
    const err = new Error(limitMessage);
    err.status = 409;
    throw err;
  }
}

module.exports = {
  ACTIVE_ROLE_LIMITS,
  getClientPlanLimits,
  assertMaxOneActiveFarm,
  countActiveLotsOnFarm,
  assertLotCapacityOnFarm,
  countActiveUsersByRoleName,
  assertUserRoleSlotAvailable,
};
