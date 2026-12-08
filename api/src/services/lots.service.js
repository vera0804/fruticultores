const { pool } = require('../db');
const { beginClientRequest, finishClientRequest, readRequestId } = require('./client-write-receipt.service');
const { assertLotCapacityOnFarm } = require('./client-plan-limits.service');
const { formatLocationDisplay, resolveCrGeo } = require('./geo-cr.service');
const { resolveLotAreas } = require('../utils/landArea');
const {
  getCanonicalFarmForClient,
  recalculateEmpresaAreaIfAuto,
} = require('./tenant-farm.service');

const LOT_SELECT = `
  SELECT l.id, l.farm_id, f.name AS farm_name, l.name, l.area_ha, l.area_mz, l.plant_count,
         l.province_id, l.canton_id, l.district_id, l.community,
         p.name AS province_name,
         c.name AS canton_name,
         d.name AS district_name,
         l.is_active, l.deactivated_at, l.created_at, l.updated_at
  FROM lots l
  JOIN farms f ON f.id = l.farm_id
  LEFT JOIN provinces p ON p.id = l.province_id
  LEFT JOIN cantons c ON c.id = l.canton_id
  LEFT JOIN districts d ON d.id = l.district_id`;

function mapLotRow(row, varieties = []) {
  if (!row) return null;
  return {
    id: row.id,
    farm_id: row.farm_id,
    farm_name: row.farm_name,
    name: row.name,
    area_ha: row.area_ha,
    area_mz: row.area_mz,
    plant_count: row.plant_count,
    province_id: row.province_id,
    canton_id: row.canton_id,
    district_id: row.district_id,
    community: row.community,
    province_name: row.province_name,
    canton_name: row.canton_name,
    district_name: row.district_name,
    location_display: formatLocationDisplay({
      provinceName: row.province_name,
      cantonName: row.canton_name,
      districtName: row.district_name,
      community: row.community,
    }),
    is_active: row.is_active,
    deactivated_at: row.deactivated_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    varieties,
    variety_ids: varieties.map((v) => v.id),
  };
}

function normalizeName(value) {
  const cleanName = String(value || '').trim();
  if (!cleanName) {
    const err = new Error('El nombre de la finca es obligatorio.');
    err.status = 400;
    throw err;
  }
  return cleanName;
}

function normalizePlantCount(value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return 0;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    const err = new Error('plant_count debe ser un entero mayor o igual a 0.');
    err.status = 400;
    throw err;
  }
  return n;
}

function normalizeVarietyIds(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    const err = new Error('variety_ids debe ser un arreglo.');
    err.status = 400;
    throw err;
  }
  const unique = [...new Set(value.map((id) => String(id || '').trim()).filter(Boolean))];
  return unique;
}

async function assertUniqueActiveLotNameByClient({ db, clientId, name, excludeLotId = null }) {
  const cx = db || pool;
  const res = await cx.query(
    `SELECT id
     FROM lots
     WHERE client_id = $1
       AND is_active = true
       AND lower(trim(name)) = lower(trim($2))
       AND ($3::uuid IS NULL OR id <> $3::uuid)
     LIMIT 1`,
    [clientId, name, excludeLotId]
  );
  if (res.rows[0]) {
    const err = new Error('Ya existe una finca activa con ese nombre.');
    err.status = 409;
    throw err;
  }
}

async function assertValidVarieties(varietyIds) {
  if (!varietyIds || varietyIds.length === 0) return;
  const res = await pool.query(
    `SELECT id
     FROM avocado_varieties
     WHERE id = ANY($1::uuid[])
       AND is_active = true`,
    [varietyIds]
  );
  if (res.rows.length !== varietyIds.length) {
    const err = new Error('Una o más variedades no son válidas o están inactivas.');
    err.status = 400;
    throw err;
  }
}

async function replaceLotVarieties({ db, lotId, userId, varietyIds }) {
  if (varietyIds === undefined) return;
  await db.query(`DELETE FROM lot_avocado_varieties WHERE lot_id = $1`, [lotId]);
  if (!varietyIds.length) return;
  await db.query(
    `INSERT INTO lot_avocado_varieties (lot_id, avocado_variety_id, created_by_user_id, updated_by_user_id)
     SELECT $1, v.id, $2, $2
     FROM unnest($3::uuid[]) AS v(id)`,
    [lotId, userId, varietyIds]
  );
}

async function getVarietiesByLotIds(lotIds) {
  if (!lotIds.length) return new Map();
  const res = await pool.query(
    `SELECT lcv.lot_id,
            cv.id,
            COALESCE(NULLIF(trim(cv.display_name), ''), cv.name) AS name
     FROM lot_avocado_varieties lcv
     JOIN avocado_varieties cv ON cv.id = lcv.avocado_variety_id
     WHERE lcv.lot_id = ANY($1::uuid[])
       AND lcv.is_active = true
     ORDER BY name ASC`,
    [lotIds]
  );
  const map = new Map();
  for (const row of res.rows) {
    if (!map.has(row.lot_id)) map.set(row.lot_id, []);
    map.get(row.lot_id).push({ id: row.id, name: row.name });
  }
  return map;
}

async function loadLotById({ lotId, clientId, db }) {
  const cx = db || pool;
  const res = await cx.query(`${LOT_SELECT} WHERE l.id = $1 AND l.client_id = $2`, [
    lotId,
    clientId,
  ]);
  const row = res.rows[0] || null;
  if (!row) return null;
  const byLot = await getVarietiesByLotIds([row.id]);
  return mapLotRow(row, byLot.get(row.id) || []);
}

async function listLots({ clientId, includeInactive = false }) {
  const res = await pool.query(
    `${LOT_SELECT}
     WHERE l.client_id = $1
       AND ($2::boolean = true OR l.is_active = true)
     ORDER BY l.is_active DESC, l.name ASC`,
    [clientId, includeInactive]
  );
  const lots = res.rows;
  const byLot = await getVarietiesByLotIds(lots.map((l) => l.id));
  return lots.map((lot) => mapLotRow(lot, byLot.get(lot.id) || []));
}

async function getLotById({ lotId, clientId }) {
  return loadLotById({ lotId, clientId });
}

async function createLot({
  clientId,
  userId,
  clientRequestId,
  name,
  provinceId,
  cantonId,
  districtId,
  community,
  areaHa,
  areaMz,
  plantCount,
  varietyIds,
}) {
  const cleanName = normalizeName(name);
  const { areaHa: cleanArea, areaMz: cleanAreaMz } = resolveLotAreas({ areaHa, areaMz });
  const cleanPlantCount = normalizePlantCount(plantCount);
  const cleanVarietyIds = normalizeVarietyIds(varietyIds) || [];

  const geo = await resolveCrGeo({
    provinceId,
    cantonId,
    districtId,
    community,
    requireProvince: true,
    requireCanton: true,
    requireDistrict: true,
  });

  const requestId = readRequestId({ client_request_id: clientRequestId });
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const replay = await beginClientRequest(db, clientId, requestId);
    if (replay) {
      await db.query('COMMIT');
      return replay;
    }
    const farm = await getCanonicalFarmForClient({
      db,
      clientId,
      forUpdate: true,
    });

    await assertUniqueActiveLotNameByClient({ db, clientId, name: cleanName });
    await assertValidVarieties(cleanVarietyIds);
    await assertLotCapacityOnFarm({ db, clientId, farmId: farm.id, excludeLotId: null });

    const res = await db.query(
      `INSERT INTO lots (
         farm_id, name, area_ha, area_mz, plant_count,
         province_id, canton_id, district_id, community,
         client_id, created_by_user_id, updated_by_user_id
       )
       VALUES ($1, $2, $3, $4, COALESCE($5, 0), $6, $7, $8, $9, $10, $11, $11)
       RETURNING id`,
      [
        farm.id,
        cleanName,
        cleanArea,
        cleanAreaMz,
        cleanPlantCount,
        geo.provinceId,
        geo.cantonId,
        geo.districtId,
        geo.community ?? null,
        clientId,
        userId,
      ]
    );
    const lotId = res.rows[0].id;
    await replaceLotVarieties({ db, lotId, userId, varietyIds: cleanVarietyIds });
    await recalculateEmpresaAreaIfAuto({ db, clientId, farmId: farm.id, userId });
    const lot = await loadLotById({ lotId, clientId });
    await finishClientRequest(db, clientId, requestId, 'lot', lot);
    await db.query('COMMIT');
    return lot;
  } catch (e) {
    await db.query('ROLLBACK');
    if (e.code === '23505' && e.constraint !== 'client_write_receipts_request_unique') {
      const err = new Error('Ya existe una finca activa con ese nombre.');
      err.status = 409;
      throw err;
    }
    throw e;
  } finally {
    db.release();
  }
}

async function updateLot({
  lotId,
  clientId,
  userId,
  name,
  provinceId,
  cantonId,
  districtId,
  community,
  areaHa,
  areaMz,
  plantCount,
  varietyIds,
}) {
  const current = await getLotById({ lotId, clientId });
  if (!current) return null;

  const nextName = name !== undefined ? normalizeName(name) : current.name;
  const areaTouched = areaHa !== undefined || areaMz !== undefined;
  const resolvedArea = areaTouched
    ? resolveLotAreas({
        areaHa: areaHa !== undefined ? areaHa : current.area_ha,
        areaMz: areaMz !== undefined ? areaMz : current.area_mz,
      })
    : null;
  const nextPlantCount = plantCount !== undefined ? normalizePlantCount(plantCount) : undefined;
  const nextVarietyIds = normalizeVarietyIds(varietyIds);

  const geoTouched =
    provinceId !== undefined ||
    cantonId !== undefined ||
    districtId !== undefined ||
    community !== undefined;

  const fields = [];
  const values = [];
  let idx = 1;

  if (name !== undefined) {
    fields.push(`name = $${idx++}`);
    values.push(nextName);
  }
  if (areaTouched) {
    fields.push(`area_ha = $${idx++}`);
    values.push(resolvedArea.areaHa);
    fields.push(`area_mz = $${idx++}`);
    values.push(resolvedArea.areaMz);
  }
  if (plantCount !== undefined) {
    fields.push(`plant_count = $${idx++}`);
    values.push(nextPlantCount);
  }

  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const farm = await getCanonicalFarmForClient({
      db,
      clientId,
      forUpdate: true,
    });

    if (geoTouched) {
      const geo = await resolveCrGeo({
        db,
        provinceId: provinceId !== undefined ? provinceId : current.province_id,
        cantonId: cantonId !== undefined ? cantonId : current.canton_id,
        districtId: districtId !== undefined ? districtId : current.district_id,
        community: community !== undefined ? community : current.community,
        requireProvince: true,
        requireCanton: true,
        requireDistrict: true,
      });
      fields.push(`province_id = $${idx++}`);
      values.push(geo.provinceId);
      fields.push(`canton_id = $${idx++}`);
      values.push(geo.cantonId);
      fields.push(`district_id = $${idx++}`);
      values.push(geo.districtId);
      fields.push(`community = $${idx++}`);
      values.push(geo.community ?? null);
    }

    if (
      fields.length === 0 &&
      nextVarietyIds === undefined
    ) {
      const err = new Error('No hay cambios para actualizar.');
      err.status = 400;
      throw err;
    }

    await assertUniqueActiveLotNameByClient({
      db,
      clientId,
      name: nextName,
      excludeLotId: lotId,
    });
    if (nextVarietyIds !== undefined) {
      await assertValidVarieties(nextVarietyIds);
    }

    if (fields.length > 0) {
      fields.push(`updated_by_user_id = $${idx++}`);
      values.push(userId);
      fields.push(`updated_at = NOW()`);
      values.push(lotId);
      values.push(clientId);
      await db.query(
        `UPDATE lots
         SET ${fields.join(', ')}
         WHERE id = $${idx++}
           AND client_id = $${idx}`,
        values
      );
    }

    await replaceLotVarieties({ db, lotId, userId, varietyIds: nextVarietyIds });
    await recalculateEmpresaAreaIfAuto({ db, clientId, farmId: farm.id, userId });
    await db.query('COMMIT');
    return loadLotById({ lotId, clientId });
  } catch (e) {
    await db.query('ROLLBACK');
    if (e.code === '23505') {
      const err = new Error('Ya existe una finca activa con ese nombre.');
      err.status = 409;
      throw err;
    }
    throw e;
  } finally {
    db.release();
  }
}

async function setLotActive({ lotId, clientId, userId, isActive }) {
  const want = !!isActive;
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const lotRes = await db.query(
      `SELECT l.id, l.farm_id, l.is_active
       FROM lots l
       WHERE l.id = $1
         AND l.client_id = $2
       FOR UPDATE`,
      [lotId, clientId]
    );
    const lotRow = lotRes.rows[0];
    if (!lotRow) {
      await db.query('ROLLBACK');
      return null;
    }

    const farm = await getCanonicalFarmForClient({
      db,
      clientId,
      forUpdate: true,
    });

    if (want) {
      if (String(lotRow.farm_id) !== String(farm.id)) {
        const err = new Error('La finca no pertenece a la empresa del cliente.');
        err.status = 409;
        throw err;
      }
      await assertLotCapacityOnFarm({
        db,
        clientId,
        farmId: farm.id,
        excludeLotId: lotId,
      });
    }

    const res = await db.query(
      `UPDATE lots
       SET is_active = $3,
           deactivated_at = CASE WHEN $3::boolean THEN NULL ELSE NOW() END,
           updated_by_user_id = $4,
           updated_at = NOW()
       WHERE id = $1
         AND client_id = $2
       RETURNING id`,
      [lotId, clientId, want, userId]
    );
    if (!res.rows[0]) {
      await db.query('ROLLBACK');
      return null;
    }

    await recalculateEmpresaAreaIfAuto({ db, clientId, farmId: farm.id, userId });
    await db.query('COMMIT');
    return loadLotById({ lotId, clientId });
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}

async function listActiveFarmsForLots({ clientId }) {
  const res = await pool.query(
    `SELECT id, name
     FROM farms
     WHERE client_id = $1
       AND is_active = true
     ORDER BY name ASC`,
    [clientId]
  );
  return res.rows;
}

async function listActiveVarieties() {
  const res = await pool.query(
    `SELECT id, COALESCE(NULLIF(trim(display_name), ''), name) AS name
     FROM avocado_varieties
     WHERE is_active = true
     ORDER BY name ASC`
  );
  return res.rows;
}

module.exports = {
  listLots,
  getLotById,
  createLot,
  updateLot,
  setLotActive,
  listActiveFarmsForLots,
  listActiveVarieties,
};
