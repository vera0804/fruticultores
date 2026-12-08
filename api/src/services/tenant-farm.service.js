const { pool } = require('../db');
const { getClientPlanLimits } = require('./client-plan-limits.service');
const { hectaresToManzanas, roundArea } = require('../utils/landArea');

/**
 * Empresa activa del tenant (farms ×1). Falla si no hay ninguna o hay más de una.
 * @param {{ db?: object, clientId: string, farmId?: string|null, forUpdate?: boolean }} params
 */
async function getCanonicalFarmForClient({ db, clientId, farmId = null, forUpdate = false }) {
  const cx = db || pool;
  const lockClause = forUpdate ? 'FOR UPDATE' : '';

  if (farmId) {
    const res = await cx.query(
      `SELECT id, client_id, name, area_ha, area_ha_manual, labor_allocation_mode, is_active
       FROM farms
       WHERE id = $1
         AND client_id = $2
         AND is_active = true
       ${lockClause}`,
      [farmId, clientId]
    );
    if (!res.rows[0]) {
      const err = new Error('La empresa del cliente no existe o está inactiva.');
      err.status = 404;
      throw err;
    }
    return res.rows[0];
  }

  const res = await cx.query(
    `SELECT id, client_id, name, area_ha, area_ha_manual, labor_allocation_mode, is_active
     FROM farms
     WHERE client_id = $1
       AND is_active = true
     ORDER BY created_at ASC
     LIMIT 2
     ${lockClause}`,
    [clientId]
  );

  if (!res.rows[0]) {
    const err = new Error('La empresa del cliente no está configurada.');
    err.status = 404;
    throw err;
  }
  if (res.rows[1]) {
    const err = new Error('El cliente tiene más de una empresa activa; contacte soporte.');
    err.status = 409;
    throw err;
  }
  return res.rows[0];
}

/**
 * Garantiza una empresa activa por cliente (crea o reactiva si faltaba).
 * Organizaciones antiguas pueden no tener fila en farms hasta esta provisión.
 */
async function ensureCanonicalEmpresaForClient({ db, clientId, userId = null }) {
  const cx = db || pool;
  try {
    return await getCanonicalFarmForClient({ db: cx, clientId });
  } catch (e) {
    if (e.status === 409) throw e;
    if (e.status !== 404) throw e;
  }

  const clientRes = await cx.query(`SELECT name FROM clients WHERE id = $1::uuid`, [clientId]);
  if (!clientRes.rows[0]) {
    const err = new Error('Cliente no encontrado.');
    err.status = 404;
    throw err;
  }

  const inactiveRes = await cx.query(
    `SELECT id
     FROM farms
     WHERE client_id = $1::uuid
       AND is_active = false
     ORDER BY created_at ASC
     LIMIT 1`,
    [clientId]
  );
  if (inactiveRes.rows[0]) {
    await assertSingleFarmPolicy({ db: cx, clientId, excludeFarmId: inactiveRes.rows[0].id });
    await cx.query(
      `UPDATE farms
       SET is_active = true,
           deactivated_at = NULL,
           updated_at = NOW(),
           updated_by_user_id = COALESCE($2::uuid, updated_by_user_id)
       WHERE id = $1`,
      [inactiveRes.rows[0].id, userId]
    );
    return getCanonicalFarmForClient({ db: cx, clientId });
  }

  await assertSingleFarmPolicy({ db: cx, clientId });
  await cx.query(
    `INSERT INTO farms (
       name, client_id, labor_allocation_mode, area_ha_manual, is_active,
       created_by_user_id, updated_by_user_id
     )
     VALUES ($1, $2::uuid, 'manual', false, true, $3::uuid, $3::uuid)`,
    [clientRes.rows[0].name, clientId, userId]
  );
  return getCanonicalFarmForClient({ db: cx, clientId });
}

/**
 * Impide crear o activar una segunda empresa activa (política 1 empresa por cliente).
 * @param {{ db?: object, clientId: string, excludeFarmId?: string|null }} params
 */
async function assertSingleFarmPolicy({ db, clientId, excludeFarmId = null }) {
  const cx = db || pool;
  const planRow = await getClientPlanLimits(clientId);
  if (!planRow) {
    const err = new Error('Cliente no encontrado.');
    err.status = 404;
    throw err;
  }
  if (planRow.plan_id == null) {
    const err = new Error('El cliente no tiene un plan asignado.');
    err.status = 409;
    throw err;
  }

  const maxFarms = planRow.max_farms == null ? 1 : Number(planRow.max_farms);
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
 * Autosuma área de empresa desde fincas activas cuando area_ha_manual = false.
 * - Manual → no modifica.
 * - Alguna finca activa sin área (> 0) → area_ha = NULL.
 * - Todas con área → area_ha = SUM(lots.area_ha).
 * @param {{ db?: object, clientId: string, farmId?: string|null, userId?: string|null }} params
 */
async function recalculateEmpresaAreaIfAuto({ db, clientId, farmId = null, userId = null }) {
  const cx = db || pool;
  const farm = await getCanonicalFarmForClient({
    db: cx,
    clientId,
    farmId,
    forUpdate: !!db,
  });

  if (farm.area_ha_manual) {
    return {
      farmId: farm.id,
      area_ha: farm.area_ha,
      area_ha_manual: true,
      recalculated: false,
    };
  }

  const lotsRes = await cx.query(
    `SELECT area_ha
     FROM lots
     WHERE client_id = $1
       AND farm_id = $2
       AND is_active = true`,
    [clientId, farm.id]
  );

  const rows = lotsRes.rows;
  const hasMissingArea = rows.some((row) => {
    if (row.area_ha == null) return true;
    const n = Number(row.area_ha);
    return !Number.isFinite(n) || n <= 0;
  });

  let nextArea = null;
  if (rows.length > 0 && !hasMissingArea) {
    nextArea = roundArea(rows.reduce((sum, row) => sum + Number(row.area_ha), 0));
  }
  const nextAreaMz = nextArea == null ? null : hectaresToManzanas(nextArea);

  const updateRes = await cx.query(
    `UPDATE farms
     SET area_ha = $3,
         area_mz = $4,
         updated_at = NOW(),
         updated_by_user_id = COALESCE($5::uuid, updated_by_user_id)
     WHERE id = $1
       AND client_id = $2
     RETURNING id, area_ha, area_mz, area_ha_manual`,
    [farm.id, clientId, nextArea, nextAreaMz, userId]
  );

  const updated = updateRes.rows[0];
  return {
    farmId: updated.id,
    area_ha: updated.area_ha,
    area_mz: updated.area_mz,
    area_ha_manual: updated.area_ha_manual,
    recalculated: true,
  };
}

module.exports = {
  getCanonicalFarmForClient,
  ensureCanonicalEmpresaForClient,
  assertSingleFarmPolicy,
  recalculateEmpresaAreaIfAuto,
};
