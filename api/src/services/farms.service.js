const { pool } = require('../db');
const {
  formatLocationDisplay,
  formatFarmLocationDisplay,
  normalizeNullableText,
  resolveFarmGeo,
} = require('./geo-cr.service');
const {
  getCanonicalFarmForClient,
  ensureCanonicalEmpresaForClient,
  assertSingleFarmPolicy,
  recalculateEmpresaAreaIfAuto,
} = require('./tenant-farm.service');
const { resolveEmpresaAreas } = require('../utils/landArea');

const VALID_LABOR_MODES = new Set(['area', 'manual']);
const DEFAULT_LABOR_MODE = 'manual';

const FARM_SELECT = `
  SELECT f.id, f.name, f.area_ha, f.area_mz, f.area_ha_manual, f.labor_allocation_mode,
         f.member_count,
         f.owner_name, f.owner_id_number, f.legal_name, f.legal_id_number,
         f.phone, f.email, f.fe_email, f.address,
         f.province_id, f.canton_id, f.district_id, f.community,
         p.name AS province_name,
         c.name AS canton_name,
         d.name AS district_name,
         f.is_active, f.deactivated_at, f.created_at, f.updated_at
  FROM farms f
  LEFT JOIN provinces p ON p.id = f.province_id
  LEFT JOIN cantons c ON c.id = f.canton_id
  LEFT JOIN districts d ON d.id = f.district_id`;

function mapFarmRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    area_ha: row.area_ha,
    area_mz: row.area_mz,
    area_ha_manual: row.area_ha_manual,
    labor_allocation_mode: row.labor_allocation_mode,
    member_count: row.member_count,
    owner_name: row.owner_name,
    owner_id_number: row.owner_id_number,
    legal_name: row.legal_name,
    legal_id_number: row.legal_id_number,
    phone: row.phone,
    email: row.email,
    fe_email: row.fe_email,
    address: row.address,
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
  };
}

async function loadFarmById({ farmId, clientId }) {
  const loaded = await pool.query(`${FARM_SELECT} WHERE f.id = $1 AND f.client_id = $2`, [
    farmId,
    clientId,
  ]);
  return mapFarmRow(loaded.rows[0]);
}

function normalizeLaborMode(value, { required = false } = {}) {
  if (value === undefined && !required) return undefined;
  const v = String(value || '').trim().toLowerCase();
  if (!VALID_LABOR_MODES.has(v)) {
    const err = new Error('labor_allocation_mode debe ser "area" o "manual".');
    err.status = 400;
    throw err;
  }
  return v;
}

function normalizeOwnerField(value) {
  if (value === undefined) return undefined;
  return normalizeNullableText(value);
}

function normalizeEmail(value, label) {
  if (value === undefined) return undefined;
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (text.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) {
    const err = new Error(`${label} no es válido.`);
    err.status = 400;
    throw err;
  }
  return text;
}

function normalizeMemberCount(value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    const err = new Error('La cantidad de socios debe ser un entero mayor o igual a 0.');
    err.status = 400;
    throw err;
  }
  return n;
}

async function listFarms({ clientId, includeInactive = false }) {
  const res = await pool.query(
    `${FARM_SELECT}
     WHERE f.client_id = $1
       AND ($2::boolean = true OR f.is_active = true)
     ORDER BY f.is_active DESC, f.name ASC`,
    [clientId, includeInactive]
  );
  return res.rows.map(mapFarmRow);
}

async function getEmpresa({ clientId, userId = null }) {
  const farm = await ensureCanonicalEmpresaForClient({ clientId, userId });
  const loaded = await loadFarmById({ farmId: farm.id, clientId });
  if (!loaded) {
    const err = new Error('Empresa no encontrada.');
    err.status = 404;
    throw err;
  }
  return loaded;
}

async function createFarm({
  clientId,
  userId,
  name,
  provinceId,
  cantonId,
  districtId,
  community,
  areaHa,
  areaMz,
  laborAllocationMode,
  ownerName,
  ownerIdNumber,
  legalName,
  legalIdNumber,
  phone,
  email,
  feEmail,
  address,
}) {
  const cleanName = String(name || '').trim();
  if (!cleanName) {
    const err = new Error('El nombre de la empresa es obligatorio.');
    err.status = 400;
    throw err;
  }

  await assertSingleFarmPolicy({ clientId });

  const {
    areaHa: cleanArea,
    areaMz: cleanAreaMz,
    manual: areaManual,
  } = resolveEmpresaAreas({
    areaHa: areaHa === undefined ? null : areaHa,
    areaMz: areaMz === undefined ? null : areaMz,
  });
  const cleanMode =
    laborAllocationMode === undefined
      ? DEFAULT_LABOR_MODE
      : normalizeLaborMode(laborAllocationMode, { required: true });

  const geo = await resolveFarmGeo({
    provinceId,
    cantonId,
    districtId,
    community,
    requireProvince: false,
  });

  const res = await pool.query(
    `INSERT INTO farms (
        name, province_id, canton_id, district_id, community,
        area_ha, area_mz, area_ha_manual, labor_allocation_mode,
        owner_name, owner_id_number, legal_name, legal_id_number, phone, email, fe_email, address,
        client_id, created_by_user_id, updated_by_user_id
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $19)
     RETURNING id`,
    [
      cleanName,
      geo.provinceId ?? null,
      geo.cantonId ?? null,
      geo.districtId ?? null,
      geo.community ?? null,
      cleanArea,
      cleanAreaMz,
      areaManual,
      cleanMode,
      normalizeOwnerField(ownerName) ?? null,
      normalizeOwnerField(ownerIdNumber) ?? null,
      normalizeOwnerField(legalName) ?? null,
      normalizeOwnerField(legalIdNumber) ?? null,
      normalizeOwnerField(phone) ?? null,
      normalizeEmail(email, 'El correo electrónico') ?? null,
      normalizeEmail(feEmail, 'El correo de facturación electrónica') ?? null,
      normalizeOwnerField(address) ?? null,
      clientId,
      userId,
    ]
  );
  const farmId = res.rows[0]?.id;
  return loadFarmById({ farmId, clientId });
}

async function updateFarm({
  farmId,
  clientId,
  userId,
  name,
  provinceId,
  cantonId,
  districtId,
  community,
  areaHa,
  areaMz,
  laborAllocationMode,
  ownerName,
  ownerIdNumber,
  legalName,
  legalIdNumber,
  phone,
  email,
  feEmail,
  address,
  memberCount,
  recalculateFromLots,
}) {
  const fields = [];
  const values = [];
  let idx = 1;
  let shouldRecalculateArea = false;

  if (name !== undefined) {
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      const err = new Error('El nombre de la empresa es obligatorio.');
      err.status = 400;
      throw err;
    }
    fields.push(`name = $${idx++}`);
    values.push(cleanName);
  }

  if (memberCount !== undefined) {
    fields.push(`member_count = $${idx++}`);
    values.push(normalizeMemberCount(memberCount));
  }

  const geoTouched =
    provinceId !== undefined ||
    cantonId !== undefined ||
    districtId !== undefined ||
    community !== undefined;

  if (geoTouched) {
    const geo = await resolveFarmGeo({
      provinceId,
      cantonId,
      districtId,
      community,
      requireProvince: false,
    });
    fields.push(`province_id = $${idx++}`);
    values.push(geo.provinceId ?? null);
    fields.push(`canton_id = $${idx++}`);
    values.push(geo.cantonId ?? null);
    fields.push(`district_id = $${idx++}`);
    values.push(geo.districtId ?? null);
    fields.push(`community = $${idx++}`);
    values.push(geo.community ?? null);
  }

  const areaTouched = areaHa !== undefined || areaMz !== undefined;
  if (areaTouched) {
    const { areaHa: cleanArea, areaMz: cleanAreaMz, manual } = resolveEmpresaAreas({
      areaHa: areaHa === undefined ? null : areaHa,
      areaMz: areaMz === undefined ? null : areaMz,
    });
    fields.push(`area_ha = $${idx++}`);
    values.push(cleanArea);
    fields.push(`area_mz = $${idx++}`);
    values.push(cleanAreaMz);
    fields.push(`area_ha_manual = $${idx++}`);
    values.push(manual);
    if (!manual) {
      shouldRecalculateArea = true;
    }
  }

  if (recalculateFromLots) {
    fields.push(`area_ha_manual = $${idx++}`);
    values.push(false);
    shouldRecalculateArea = true;
  }

  if (laborAllocationMode !== undefined) {
    fields.push(`labor_allocation_mode = $${idx++}`);
    values.push(normalizeLaborMode(laborAllocationMode, { required: true }));
  }

  const ownerFields = [
    ['owner_name', ownerName],
    ['owner_id_number', ownerIdNumber],
    ['legal_name', legalName],
    ['legal_id_number', legalIdNumber],
    ['phone', phone],
    ['address', address],
  ];
  const emailFields = [
    ['email', email, 'El correo electrónico'],
    ['fe_email', feEmail, 'El correo de facturación electrónica'],
  ];
  for (const [column, value, label] of emailFields) {
    if (value !== undefined) {
      fields.push(`${column} = $${idx++}`);
      values.push(normalizeEmail(value, label));
    }
  }
  for (const [column, value] of ownerFields) {
    if (value !== undefined) {
      fields.push(`${column} = $${idx++}`);
      values.push(normalizeOwnerField(value));
    }
  }

  if (!fields.length && !shouldRecalculateArea) {
    const err = new Error('No hay cambios para actualizar.');
    err.status = 400;
    throw err;
  }

  if (fields.length > 0) {
    fields.push(`updated_by_user_id = $${idx++}`);
    values.push(userId);
    fields.push(`updated_at = NOW()`);
    values.push(farmId);
    values.push(clientId);

    const res = await pool.query(
      `UPDATE farms
       SET ${fields.join(', ')}
       WHERE id = $${idx++}
         AND client_id = $${idx}
       RETURNING id`,
      values
    );
    if (!res.rows[0]) return null;
    if (feEmail !== undefined) {
      await pool.query(
        `UPDATE fe_settings
         SET issuer_email = $1, updated_at = now()
         WHERE client_id = $2`,
        [normalizeEmail(feEmail, 'El correo de facturación electrónica'), clientId]
      );
    }
  } else {
    const exists = await pool.query(
      `SELECT id FROM farms WHERE id = $1 AND client_id = $2`,
      [farmId, clientId]
    );
    if (!exists.rows[0]) return null;
  }

  if (shouldRecalculateArea) {
    await recalculateEmpresaAreaIfAuto({ clientId, farmId, userId });
  }

  return loadFarmById({ farmId, clientId });
}

async function recalculateEmpresaArea({ farmId, clientId, userId }) {
  const exists = await pool.query(
    `SELECT id FROM farms WHERE id = $1 AND client_id = $2 AND is_active = true`,
    [farmId, clientId]
  );
  if (!exists.rows[0]) return null;

  await pool.query(
    `UPDATE farms
     SET area_ha_manual = false,
         updated_by_user_id = $3,
         updated_at = NOW()
     WHERE id = $1
       AND client_id = $2`,
    [farmId, clientId, userId]
  );

  await recalculateEmpresaAreaIfAuto({ clientId, farmId, userId });
  return loadFarmById({ farmId, clientId });
}

async function inactivateFarm({ farmId, clientId }) {
  const exists = await pool.query(
    `SELECT id FROM farms WHERE id = $1 AND client_id = $2 AND is_active = true`,
    [farmId, clientId]
  );
  if (!exists.rows[0]) return null;

  const err = new Error('No se puede inactivar la empresa del cliente.');
  err.status = 409;
  throw err;
}

async function activateFarm({ farmId, clientId, userId }) {
  await assertSingleFarmPolicy({ clientId, excludeFarmId: farmId });

  const res = await pool.query(
    `UPDATE farms
     SET is_active = true,
         deactivated_at = NULL,
         updated_by_user_id = $3,
         updated_at = NOW()
     WHERE id = $1
       AND client_id = $2
       AND is_active = false
     RETURNING id`,
    [farmId, clientId, userId]
  );
  if (!res.rows[0]) return null;

  return loadFarmById({ farmId, clientId });
}

module.exports = {
  listFarms,
  getEmpresa,
  createFarm,
  updateFarm,
  recalculateEmpresaArea,
  inactivateFarm,
  activateFarm,
  formatFarmLocationDisplay,
};
