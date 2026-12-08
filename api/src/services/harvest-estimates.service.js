const { pool } = require('../db');

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function normalizeName(value) {
  if (value == null) return null;
  const name = String(value).trim();
  if (!name) return null;
  if (name.length > 120) httpError('El nombre del período admite hasta 120 caracteres.', 400);
  return name;
}

function normalizeDate(value, label) {
  const date = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) httpError(`${label} no es válida.`, 400);
  const [year, month, day] = date.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) {
    httpError(`${label} no es válida.`, 400);
  }
  return date;
}

function normalizeKilos(value) {
  if (value === undefined || value === null || value === '') return null;
  const raw = String(value).trim().replace(',', '.');
  if (!raw) return null;
  if (!/^\d+(\.\d+)?$/.test(raw)) {
    httpError('Los kilos deben ser un número mayor o igual a 0.', 400);
  }
  const kilos = Math.round(Number(raw) * 100) / 100;
  if (!Number.isFinite(kilos) || kilos < 0) {
    httpError('Los kilos deben ser un número mayor o igual a 0.', 400);
  }
  if (kilos > 999999999999.99) httpError('Los kilos superan el máximo permitido.', 400);
  return kilos;
}

function roundKilos(value) {
  return Math.round(Number(value) * 100) / 100;
}

function sameKilos(left, right) {
  if (left == null || right == null) return false;
  return roundKilos(left) === roundKilos(right);
}

function rethrowEstimateDbError(error) {
  const message = String(error?.message || '').split('\n')[0].replace(/^ERROR:\s*/, '');
  if (message.includes('se superponen')) httpError(message, 409);
  if (
    message.includes('anterior a la fecha inicial')
    || message.includes('no pertenece')
  ) {
    httpError(message, 400);
  }
  throw error;
}

async function assertNoOverlap({ clientId, startsOn, endsOn, excludeId = null }) {
  if (endsOn < startsOn) {
    httpError('La fecha final no puede ser anterior a la fecha inicial.', 400);
  }
  const overlap = await pool.query(
    `SELECT id
     FROM harvest_estimate_periods
     WHERE client_id = $1
       AND ($2::uuid IS NULL OR id <> $2)
       AND daterange(starts_on, ends_on, '[]')
           && daterange($3::date, $4::date, '[]')
     LIMIT 1`,
    [clientId, excludeId, startsOn, endsOn]
  );
  if (overlap.rows[0]) httpError('Las fechas se superponen con otro período.', 409);
}

async function loadPeriod({ periodId, clientId }) {
  const res = await pool.query(
    `SELECT id, name, starts_on::text AS starts_on, ends_on::text AS ends_on,
            created_at, updated_at
     FROM harvest_estimate_periods
     WHERE id = $1 AND client_id = $2`,
    [periodId, clientId]
  );
  if (!res.rows[0]) httpError('El período no existe.', 404);
  return res.rows[0];
}

async function assertAssociateWritable({ clientId, periodId, associateId }) {
  const res = await pool.query(
    `SELECT id, is_active
     FROM associates
     WHERE id = $1 AND client_id = $2`,
    [associateId, clientId]
  );
  const associate = res.rows[0];
  if (!associate) httpError('El asociado no existe.', 404);
  if (associate.is_active) return associate;

  const existing = await pool.query(
    `SELECT 1
     FROM harvest_estimates
     WHERE period_id = $1
       AND client_id = $2
       AND associate_id = $3
       AND scope IN ('associate', 'farm')
     LIMIT 1`,
    [periodId, clientId, associateId]
  );
  if (!existing.rows[0]) {
    httpError('El asociado está inactivo y no tiene estimación en este período.', 400);
  }
  return associate;
}

async function loadFarm({ clientId, farmId }) {
  const res = await pool.query(
    `SELECT f.id, f.associate_id, f.is_active, NULLIF(btrim(f.name), '') AS name
     FROM associate_farms f
     JOIN associates a ON a.id = f.associate_id AND a.client_id = f.client_id
     WHERE f.id = $1
       AND f.client_id = $2
       AND a.client_id = $2`,
    [farmId, clientId]
  );
  if (!res.rows[0]) httpError('La finca no existe.', 404);
  return res.rows[0];
}

function mapEstimate(row) {
  if (!row) return null;
  return {
    kilos: roundKilos(row.kilos),
    source: row.source,
  };
}

async function getPeriodDetail({ periodId, clientId }) {
  const period = await loadPeriod({ periodId, clientId });
  const [estimatesRes, associatesRes] = await Promise.all([
    pool.query(
      `SELECT scope, associate_id, associate_farm_id, kilos, source
       FROM harvest_estimates
       WHERE period_id = $1 AND client_id = $2`,
      [periodId, clientId]
    ),
    pool.query(
      `SELECT a.id,
              COALESCE(
                NULLIF(btrim(CASE WHEN a.person_type = 'juridico' THEN a.legal_name ELSE a.full_name END), ''),
                'Asociado sin nombre'
              ) AS display_name,
              NULLIF(btrim(a.associate_number), '') AS associate_number,
              a.not_associate,
              a.is_active
       FROM associates a
       WHERE a.client_id = $1
         AND (
           a.is_active = true
           OR EXISTS (
             SELECT 1
             FROM harvest_estimates e
             WHERE e.period_id = $2
               AND e.client_id = a.client_id
               AND e.associate_id = a.id
               AND e.scope IN ('associate', 'farm')
           )
         )
       ORDER BY display_name ASC`,
      [clientId, periodId]
    ),
  ]);

  const associateIds = associatesRes.rows.map((row) => row.id);
  const farmsRes = associateIds.length
    ? await pool.query(
        `SELECT f.id, f.associate_id, NULLIF(btrim(f.name), '') AS name
         FROM associate_farms f
         WHERE f.client_id = $1
           AND f.associate_id = ANY($2::uuid[])
           AND (
             f.is_active = true
             OR EXISTS (
               SELECT 1
               FROM harvest_estimates e
               WHERE e.associate_farm_id = f.id
                 AND e.client_id = f.client_id
                 AND e.period_id = $3
                 AND e.scope = 'farm'
             )
           )
         ORDER BY f.name ASC NULLS LAST, f.created_at ASC`,
        [clientId, associateIds, periodId]
      )
    : { rows: [] };

  const generalRow = estimatesRes.rows.find((row) => row.scope === 'general') || null;
  const associateEstimates = new Map(
    estimatesRes.rows
      .filter((row) => row.scope === 'associate')
      .map((row) => [row.associate_id, row])
  );
  const farmEstimates = new Map(
    estimatesRes.rows
      .filter((row) => row.scope === 'farm')
      .map((row) => [row.associate_farm_id, row])
  );
  const farmsByAssociate = new Map();
  for (const farm of farmsRes.rows) {
    const list = farmsByAssociate.get(farm.associate_id) || [];
    list.push(farm);
    farmsByAssociate.set(farm.associate_id, list);
  }

  const associates = associatesRes.rows.map((associate) => {
    const farms = (farmsByAssociate.get(associate.id) || []).map((farm) => ({
      id: farm.id,
      name: farm.name || 'Finca sin nombre',
      estimate: mapEstimate(farmEstimates.get(farm.id)),
    }));
    const farmsWithKilos = farms.filter((farm) => farm.estimate);
    const suggestedKilos = farmsWithKilos.length
      ? roundKilos(farmsWithKilos.reduce((sum, farm) => sum + farm.estimate.kilos, 0))
      : null;
    const estimateRow = associateEstimates.get(associate.id) || null;
    const estimate = mapEstimate(estimateRow);
    if (estimate) {
      estimate.stale = estimate.source === 'calculated'
        && (suggestedKilos == null || !sameKilos(estimate.kilos, suggestedKilos));
    }
    return {
      id: associate.id,
      display_name: associate.display_name,
      associate_number: associate.associate_number || null,
      not_associate: associate.not_associate === true,
      is_active: associate.is_active === true,
      estimate,
      suggested_kilos: suggestedKilos,
      farms_with_kilos: farmsWithKilos.length,
      farms_without_kilos: farms.length - farmsWithKilos.length,
      farms,
    };
  });

  const associatesWithKilos = associates.filter((associate) => associate.estimate);
  const suggestedGeneralKilos = associatesWithKilos.length
    ? roundKilos(associatesWithKilos.reduce((sum, associate) => sum + associate.estimate.kilos, 0))
    : null;
  const general = mapEstimate(generalRow);
  if (general) {
    general.stale = general.source === 'calculated'
      && (suggestedGeneralKilos == null || !sameKilos(general.kilos, suggestedGeneralKilos));
  }

  return {
    period,
    general,
    suggested_general_kilos: suggestedGeneralKilos,
    associates_with_kilos: associatesWithKilos.length,
    associates_without_kilos: associates.length - associatesWithKilos.length,
    associates,
  };
}

async function listPeriods({ clientId }) {
  const res = await pool.query(
    `SELECT id, name, starts_on::text AS starts_on, ends_on::text AS ends_on,
            created_at, updated_at
     FROM harvest_estimate_periods
     WHERE client_id = $1
     ORDER BY starts_on DESC, ends_on DESC`,
    [clientId]
  );
  return res.rows;
}

async function createPeriod({ clientId, userId, body }) {
  const name = normalizeName(body?.name);
  const startsOn = normalizeDate(body?.starts_on, 'La fecha inicial');
  const endsOn = normalizeDate(body?.ends_on, 'La fecha final');
  await assertNoOverlap({ clientId, startsOn, endsOn });
  try {
    const res = await pool.query(
      `INSERT INTO harvest_estimate_periods (
         client_id, name, starts_on, ends_on, created_by_user_id, updated_by_user_id
       )
       VALUES ($1, $2, $3::date, $4::date, $5, $5)
       RETURNING id, name, starts_on::text AS starts_on, ends_on::text AS ends_on,
                 created_at, updated_at`,
      [clientId, name, startsOn, endsOn, userId || null]
    );
    return res.rows[0];
  } catch (error) {
    rethrowEstimateDbError(error);
  }
}

async function updatePeriod({ periodId, clientId, userId, body }) {
  const current = await loadPeriod({ periodId, clientId });
  const name = body?.name === undefined ? current.name : normalizeName(body.name);
  const startsOn = body?.starts_on === undefined
    ? current.starts_on
    : normalizeDate(body.starts_on, 'La fecha inicial');
  const endsOn = body?.ends_on === undefined
    ? current.ends_on
    : normalizeDate(body.ends_on, 'La fecha final');
  await assertNoOverlap({ clientId, startsOn, endsOn, excludeId: periodId });
  try {
    const res = await pool.query(
      `UPDATE harvest_estimate_periods
       SET name = $3,
           starts_on = $4::date,
           ends_on = $5::date,
           updated_by_user_id = $6,
           updated_at = now()
       WHERE id = $1 AND client_id = $2
       RETURNING id, name, starts_on::text AS starts_on, ends_on::text AS ends_on,
                 created_at, updated_at`,
      [periodId, clientId, name, startsOn, endsOn, userId || null]
    );
    return res.rows[0];
  } catch (error) {
    rethrowEstimateDbError(error);
  }
}

async function deletePeriod({ periodId, clientId }) {
  const res = await pool.query(
    `DELETE FROM harvest_estimate_periods
     WHERE id = $1 AND client_id = $2
     RETURNING id`,
    [periodId, clientId]
  );
  if (!res.rows[0]) httpError('El período no existe.', 404);
  return { id: periodId };
}

async function upsertEstimate({
  clientId,
  userId,
  periodId,
  scope,
  associateId = null,
  farmId = null,
  kilos,
  source,
}) {
  const conflict = scope === 'general'
    ? '(period_id) WHERE scope = \'general\''
    : scope === 'associate'
      ? '(period_id, associate_id) WHERE scope = \'associate\''
      : '(period_id, associate_farm_id) WHERE scope = \'farm\'';
  try {
    await pool.query(
      `INSERT INTO harvest_estimates (
         client_id, period_id, scope, associate_id, associate_farm_id,
         kilos, source, created_by_user_id, updated_by_user_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
       ON CONFLICT ${conflict}
       DO UPDATE SET
         kilos = EXCLUDED.kilos,
         source = EXCLUDED.source,
         updated_by_user_id = EXCLUDED.updated_by_user_id,
         updated_at = now()`,
      [clientId, periodId, scope, associateId, farmId, kilos, source, userId || null]
    );
  } catch (error) {
    rethrowEstimateDbError(error);
  }
}

async function deleteScopedEstimate({ clientId, periodId, scope, associateId = null, farmId = null }) {
  if (scope === 'general') {
    await pool.query(
      `DELETE FROM harvest_estimates
       WHERE period_id = $1 AND client_id = $2 AND scope = 'general'`,
      [periodId, clientId]
    );
    return;
  }
  if (scope === 'associate') {
    await pool.query(
      `DELETE FROM harvest_estimates
       WHERE period_id = $1 AND client_id = $2 AND scope = 'associate' AND associate_id = $3`,
      [periodId, clientId, associateId]
    );
    return;
  }
  await pool.query(
    `DELETE FROM harvest_estimates
     WHERE period_id = $1 AND client_id = $2 AND scope = 'farm' AND associate_farm_id = $3`,
    [periodId, clientId, farmId]
  );
}

async function saveGeneral({ periodId, clientId, userId, body }) {
  await loadPeriod({ periodId, clientId });
  const kilos = normalizeKilos(body?.kilos);
  if (kilos == null) {
    await deleteScopedEstimate({ clientId, periodId, scope: 'general' });
  } else {
    await upsertEstimate({
      clientId,
      userId,
      periodId,
      scope: 'general',
      kilos,
      source: 'manual',
    });
  }
  return getPeriodDetail({ periodId, clientId });
}

async function saveAssociate({ periodId, clientId, userId, associateId, body }) {
  await loadPeriod({ periodId, clientId });
  await assertAssociateWritable({ clientId, periodId, associateId });
  const kilos = normalizeKilos(body?.kilos);
  if (kilos == null) {
    await deleteScopedEstimate({ clientId, periodId, scope: 'associate', associateId });
  } else {
    await upsertEstimate({
      clientId,
      userId,
      periodId,
      scope: 'associate',
      associateId,
      kilos,
      source: 'manual',
    });
  }
  return getPeriodDetail({ periodId, clientId });
}

async function saveFarm({ periodId, clientId, userId, farmId, body }) {
  await loadPeriod({ periodId, clientId });
  const farm = await loadFarm({ clientId, farmId });
  await assertAssociateWritable({ clientId, periodId, associateId: farm.associate_id });
  const kilos = normalizeKilos(body?.kilos);
  if (kilos != null && farm.is_active === false) {
    const existing = await pool.query(
      `SELECT 1
       FROM harvest_estimates
       WHERE period_id = $1
         AND client_id = $2
         AND associate_farm_id = $3
         AND scope = 'farm'
       LIMIT 1`,
      [periodId, clientId, farmId]
    );
    if (!existing.rows[0]) httpError('La finca está inactiva.', 400);
  }
  if (kilos == null) {
    await deleteScopedEstimate({ clientId, periodId, scope: 'farm', farmId });
  } else {
    await upsertEstimate({
      clientId,
      userId,
      periodId,
      scope: 'farm',
      associateId: farm.associate_id,
      farmId,
      kilos,
      source: 'manual',
    });
  }
  return getPeriodDetail({ periodId, clientId });
}

async function sumRows({ periodId, clientId, scope, associateId = null }) {
  const res = await pool.query(
    `SELECT COALESCE(SUM(kilos), 0) AS kilos, COUNT(*)::int AS counted
     FROM harvest_estimates
     WHERE period_id = $1
       AND client_id = $2
       AND scope = $3
       AND ($4::uuid IS NULL OR associate_id = $4)`,
    [periodId, clientId, scope, associateId]
  );
  return {
    kilos: roundKilos(res.rows[0].kilos),
    counted: Number(res.rows[0].counted),
  };
}

async function calculateAssociate({ periodId, clientId, userId, associateId }) {
  await loadPeriod({ periodId, clientId });
  await assertAssociateWritable({ clientId, periodId, associateId });
  const sum = await sumRows({ periodId, clientId, scope: 'farm', associateId });
  if (!sum.counted) {
    httpError('No hay fincas con estimación para calcular este asociado.', 400);
  }
  await upsertEstimate({
    clientId,
    userId,
    periodId,
    scope: 'associate',
    associateId,
    kilos: sum.kilos,
    source: 'calculated',
  });
  return getPeriodDetail({ periodId, clientId });
}

async function calculateGeneral({ periodId, clientId, userId }) {
  await loadPeriod({ periodId, clientId });
  const sum = await sumRows({ periodId, clientId, scope: 'associate' });
  if (!sum.counted) {
    httpError('No hay asociados con estimación para calcular el total.', 400);
  }
  await upsertEstimate({
    clientId,
    userId,
    periodId,
    scope: 'general',
    kilos: sum.kilos,
    source: 'calculated',
  });
  return getPeriodDetail({ periodId, clientId });
}

module.exports = {
  listPeriods,
  createPeriod,
  updatePeriod,
  deletePeriod,
  getPeriodDetail,
  saveGeneral,
  saveAssociate,
  saveFarm,
  calculateAssociate,
  calculateGeneral,
};
