const { pool } = require('../db');
const { ensureCanonicalEmpresaForClient } = require('./tenant-farm.service');
const { resolveEmpresaAreas } = require('../utils/landArea');
const { formatLocationDisplay, resolveCrGeo } = require('./geo-cr.service');

const ASSOCIATE_SELECT = `
  SELECT a.id, a.client_id, a.farm_id, a.person_type,
         a.full_name, a.national_id,
         a.legal_name, a.legal_id, a.legal_representative, a.contact_person,
         a.phone, a.email, a.economic_activity_code, a.economic_activity_name, a.not_associate,
         a.associate_number,
         a.is_active, a.deactivated_at, a.created_at, a.updated_at
  FROM associates a`;

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function emptyToNull(value) {
  if (value === undefined) return undefined;
  const v = String(value ?? '').trim();
  return v || null;
}

function upperName(value) {
  const text = emptyToNull(value);
  if (!text) return text;
  return text.toLocaleUpperCase('es-CR');
}

function normalizeNotAssociate(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  return value === true || value === 'true' || value === 1 || value === '1';
}

async function resolveAssociateNumber(clientId, raw, excludeId) {
  const typed = String(raw ?? '').trim();
  if (typed.length > 20) httpError('El número de asociado admite hasta 20 caracteres.', 400);
  let number = typed;
  if (!number) {
    await pool.query(
      `SELECT pg_advisory_xact_lock(hashtext('associate-number'), hashtext($1))`,
      [String(clientId)]
    );
    const rows = await pool.query(
      `SELECT associate_number
       FROM associates
       WHERE client_id = $1
         AND associate_number ~* '^AF[0-9]+$'
         AND ($2::uuid IS NULL OR id <> $2)`,
      [clientId, excludeId || null]
    );
    let max = 0;
    for (const row of rows.rows) {
      const value = Number(String(row.associate_number).slice(2));
      if (Number.isInteger(value) && value > max) max = value;
    }
    number = `AF${String(max + 1).padStart(2, '0')}`;
  }
  const dup = await pool.query(
    `SELECT id
     FROM associates
     WHERE client_id = $1
       AND lower(associate_number) = lower($2)
       AND ($3::uuid IS NULL OR id <> $3)`,
    [clientId, number, excludeId || null]
  );
  if (dup.rows[0]) httpError('Ese número de asociado ya está en uso.', 409);
  return number;
}

function rethrowAssociateNumber(error) {
  if (error?.code === '23505' && String(error.constraint || '') === 'associates_number_uidx') {
    httpError('Ese número de asociado ya está en uso.', 409);
  }
  throw error;
}

function normalizePersonType(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v !== 'fisico' && v !== 'juridico') {
    httpError('El tipo de asociado debe ser físico o jurídico.', 400);
  }
  return v;
}

function normalizeOptionalEmail(value) {
  const v = emptyToNull(value);
  if (v == null) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
    httpError('El correo no tiene un formato válido.', 400);
  }
  return v;
}

function normalizeActivity(body) {
  const rawCode = emptyToNull(body?.economic_activity_code ?? body?.economicActivityCode);
  const name = emptyToNull(body?.economic_activity_name ?? body?.economicActivityName);
  const clipped = name ? name.slice(0, 200) : null;
  if (!rawCode) return { code: null, name: clipped };
  const code = rawCode.replace(',', '.');
  if (!/^\d{4}\.\d$/.test(code) && !/^\d{6}$/.test(code)) {
    httpError('La actividad económica debe tener 6 caracteres, por ejemplo 0122.9.', 400);
  }
  return { code, name: clipped };
}

function normalizeOptionalNumber(value, { integer = false, label }) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || (integer && !Number.isInteger(n))) {
    httpError(`${label} debe ser un número mayor o igual a 0.`, 400);
  }
  return n;
}

function normalizeIdentity(body) {
  const personType = normalizePersonType(body?.personType ?? body?.person_type);
  const phone = emptyToNull(body?.phone);
  const email = normalizeOptionalEmail(body?.email);

  if (personType === 'fisico') {
    const fullName = upperName(body?.fullName ?? body?.full_name);
    const nationalId = emptyToNull(body?.nationalId ?? body?.national_id);
    if (!fullName) httpError('El nombre del socio es obligatorio.', 400);
    if (!nationalId) httpError('La cédula del socio es obligatoria.', 400);
    return {
      personType,
      fullName,
      nationalId,
      legalName: null,
      legalId: null,
      legalRepresentative: null,
      contactPerson: null,
      phone,
      email,
    };
  }

  const legalName = upperName(body?.legalName ?? body?.legal_name);
  const legalId = emptyToNull(body?.legalId ?? body?.legal_id);
  const legalRepresentative = emptyToNull(body?.legalRepresentative ?? body?.legal_representative);
  const contactPerson = emptyToNull(body?.contactPerson ?? body?.contact_person);
  if (!legalName) httpError('La razón social es obligatoria.', 400);
  if (!legalId) httpError('La cédula jurídica es obligatoria.', 400);
  if (!legalRepresentative) httpError('El representante legal es obligatorio.', 400);
  if (!contactPerson) httpError('La persona de contacto es obligatoria.', 400);
  return {
    personType,
    fullName: null,
    nationalId: null,
    legalName,
    legalId,
    legalRepresentative,
    contactPerson,
    phone,
    email,
  };
}

async function normalizeFarms(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    httpError('Las fincas del asociado deben enviarse como una lista.', 400);
  }
  const farms = [];
  for (const farm of value) {
    const geo = await resolveCrGeo({
      provinceId: farm?.province_id ?? farm?.provinceId ?? null,
      cantonId: farm?.canton_id ?? farm?.cantonId ?? null,
      districtId: farm?.district_id ?? farm?.districtId ?? null,
      community: farm?.other_signs ?? farm?.otherSigns ?? null,
      requireProvince: false,
    });
    const areas = resolveEmpresaAreas({
      areaHa: farm?.area_ha ?? farm?.areaHa,
      areaMz: farm?.area_mz ?? farm?.areaMz,
    });
    farms.push({
      id: normalizeFarmId(farm?.id),
      isActive: farm?.is_active !== false && farm?.isActive !== false,
      name: emptyToNull(farm?.name),
      provinceId: geo.provinceId ?? null,
      cantonId: geo.cantonId ?? null,
      districtId: geo.districtId ?? null,
      otherSigns: geo.community ?? null,
      areaHa: areas.areaHa,
      areaMz: areas.areaMz,
      treeCount: normalizeOptionalNumber(farm?.tree_count ?? farm?.treeCount, {
        integer: true,
        label: 'La cantidad de árboles',
      }),
      heightM: normalizeOptionalNumber(farm?.height_m ?? farm?.heightM, {
        label: 'La altura',
      }),
      varietyIds: normalizeVarietyIds(farm?.variety_ids ?? farm?.varietyIds),
    });
  }
  const varietyIds = [...new Set(farms.flatMap((farm) => farm.varietyIds))];
  await assertValidVarieties(varietyIds);
  return farms;
}

function normalizeFarmId(value) {
  if (value == null || value === '') return null;
  const id = String(value).trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    httpError('La finca no es válida.', 400);
  }
  return id;
}

function normalizeVarietyIds(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) {
    httpError('variety_ids debe ser un arreglo.', 400);
  }
  return [...new Set(value.map((id) => String(id || '').trim()).filter(Boolean))];
}

async function assertValidVarieties(varietyIds) {
  if (!varietyIds.length) return;
  const res = await pool.query(
    `SELECT id
     FROM avocado_varieties
     WHERE id = ANY($1::uuid[])
       AND is_active = true`,
    [varietyIds]
  );
  if (res.rows.length !== varietyIds.length) {
    httpError('Una o más variedades no son válidas o están inactivas.', 400);
  }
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

function mapAssociate(row, farms = []) {
  if (!row) return null;
  return {
    id: row.id,
    client_id: row.client_id,
    farm_id: row.farm_id,
    person_type: row.person_type,
    full_name: row.full_name,
    national_id: row.national_id,
    legal_name: row.legal_name,
    legal_id: row.legal_id,
    legal_representative: row.legal_representative,
    contact_person: row.contact_person,
    phone: row.phone,
    email: row.email,
    economic_activity_code: row.economic_activity_code,
    economic_activity_name: row.economic_activity_name,
    not_associate: row.not_associate === true,
    associate_number: row.associate_number || null,
    display_name: row.person_type === 'juridico' ? row.legal_name : row.full_name,
    is_active: row.is_active,
    deactivated_at: row.deactivated_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    farms,
  };
}

function mapFarm(row) {
  return {
    id: row.id,
    associate_id: row.associate_id,
    name: row.name,
    province_id: row.province_id,
    canton_id: row.canton_id,
    district_id: row.district_id,
    province_name: row.province_name,
    canton_name: row.canton_name,
    district_name: row.district_name,
    other_signs: row.other_signs,
    location_display: formatLocationDisplay({
      provinceName: row.province_name,
      cantonName: row.canton_name,
      districtName: row.district_name,
      community: row.other_signs,
    }),
    area_ha: row.area_ha,
    area_mz: row.area_mz,
    tree_count: row.tree_count,
    height_m: row.height_m,
    is_active: row.is_active !== false,
    deactivated_at: row.deactivated_at,
    varieties: row.varieties || [],
    variety_ids: (row.varieties || []).map((variety) => variety.id),
  };
}

async function farmsByAssociateIds(associateIds) {
  const map = new Map();
  if (!associateIds.length) return map;
  const res = await pool.query(
    `SELECT f.id, f.associate_id, f.name,
            f.province_id, f.canton_id, f.district_id, f.other_signs,
            p.name AS province_name, c.name AS canton_name, d.name AS district_name,
            f.area_ha, f.area_mz, f.tree_count, f.height_m,
            f.is_active, f.deactivated_at
     FROM associate_farms f
     LEFT JOIN provinces p ON p.id = f.province_id
     LEFT JOIN cantons c ON c.id = f.canton_id
     LEFT JOIN districts d ON d.id = f.district_id
     WHERE f.associate_id = ANY($1::uuid[])
     ORDER BY f.created_at ASC, f.id ASC`,
    [associateIds]
  );
  const varietiesByFarm = await varietiesByFarmIds(res.rows.map((row) => row.id));
  for (const row of res.rows) {
    if (!map.has(row.associate_id)) map.set(row.associate_id, []);
    row.varieties = varietiesByFarm.get(row.id) || [];
    map.get(row.associate_id).push(mapFarm(row));
  }
  return map;
}

async function varietiesByFarmIds(farmIds) {
  const map = new Map();
  if (!farmIds.length) return map;
  const res = await pool.query(
    `SELECT afv.associate_farm_id,
            v.id,
            COALESCE(NULLIF(trim(v.display_name), ''), v.name) AS name
     FROM associate_farm_avocado_varieties afv
     JOIN avocado_varieties v ON v.id = afv.avocado_variety_id
     WHERE afv.associate_farm_id = ANY($1::uuid[])
       AND afv.is_active = true
     ORDER BY name ASC`,
    [farmIds]
  );
  for (const row of res.rows) {
    if (!map.has(row.associate_farm_id)) map.set(row.associate_farm_id, []);
    map.get(row.associate_farm_id).push({ id: row.id, name: row.name });
  }
  return map;
}

async function replaceVarieties({ farmId, clientId, userId, varietyIds }) {
  await pool.query(
    `DELETE FROM associate_farm_avocado_varieties
     WHERE associate_farm_id = $1
       AND client_id = $2`,
    [farmId, clientId]
  );
  if (!varietyIds.length) return;
  await pool.query(
    `INSERT INTO associate_farm_avocado_varieties (
        associate_farm_id, avocado_variety_id, client_id, created_by_user_id, updated_by_user_id
     )
     SELECT $1, v.id, $2, $3, $3
     FROM unnest($4::uuid[]) AS v(id)`,
    [farmId, clientId, userId, varietyIds]
  );
}

async function insertFarm({ associateId, clientId, userId, farm }) {
  const inserted = await pool.query(
    `INSERT INTO associate_farms (
        associate_id, client_id, name, province_id, canton_id, district_id, other_signs,
        area_ha, area_mz, tree_count, height_m, is_active, deactivated_at,
        created_by_user_id, updated_by_user_id
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CASE WHEN $12 THEN NULL ELSE NOW() END, $13, $13)
     RETURNING id`,
    [
      associateId,
      clientId,
      farm.name,
      farm.provinceId,
      farm.cantonId,
      farm.districtId,
      farm.otherSigns,
      farm.areaHa,
      farm.areaMz,
      farm.treeCount,
      farm.heightM,
      farm.isActive,
      userId,
    ]
  );
  await replaceVarieties({
    farmId: inserted.rows[0].id,
    clientId,
    userId,
    varietyIds: farm.varietyIds,
  });
}

async function updateFarm({ associateId, clientId, userId, farm }) {
  const res = await pool.query(
    `UPDATE associate_farms
     SET name = $4,
         province_id = $5,
         canton_id = $6,
         district_id = $7,
         other_signs = $8,
         area_ha = $9,
         area_mz = $10,
         tree_count = $11,
         height_m = $12,
         is_active = $13,
         deactivated_at = CASE WHEN $13 THEN NULL ELSE COALESCE(deactivated_at, NOW()) END,
         updated_by_user_id = $14,
         updated_at = NOW()
     WHERE id = $1
       AND associate_id = $2
       AND client_id = $3
     RETURNING id`,
    [
      farm.id,
      associateId,
      clientId,
      farm.name,
      farm.provinceId,
      farm.cantonId,
      farm.districtId,
      farm.otherSigns,
      farm.areaHa,
      farm.areaMz,
      farm.treeCount,
      farm.heightM,
      farm.isActive,
      userId,
    ]
  );
  if (!res.rows[0]) httpError('La finca no pertenece a este asociado.', 400);
  await replaceVarieties({
    farmId: farm.id,
    clientId,
    userId,
    varietyIds: farm.varietyIds,
  });
}

async function syncFarms({ associateId, clientId, userId, farms }) {
  const existing = await pool.query(
    `SELECT id
     FROM associate_farms
     WHERE associate_id = $1
       AND client_id = $2`,
    [associateId, clientId]
  );
  const existingIds = new Set(existing.rows.map((row) => row.id));
  const seen = new Set();
  for (const farm of farms) {
    if (!farm.id) {
      await insertFarm({ associateId, clientId, userId, farm });
      continue;
    }
    if (!existingIds.has(farm.id)) httpError('La finca no pertenece a este asociado.', 400);
    if (seen.has(farm.id)) httpError('La finca está repetida.', 400);
    seen.add(farm.id);
    await updateFarm({ associateId, clientId, userId, farm });
  }
  if ([...existingIds].some((id) => !seen.has(id))) {
    httpError('No se pueden quitar fincas. Inactive la finca si ya no se usa.', 400);
  }
}

async function loadAssociate({ associateId, clientId }) {
  const res = await pool.query(
    `${ASSOCIATE_SELECT} WHERE a.id = $1 AND a.client_id = $2`,
    [associateId, clientId]
  );
  const row = res.rows[0];
  if (!row) return null;
  const farms = await farmsByAssociateIds([row.id]);
  return mapAssociate(row, farms.get(row.id) || []);
}

async function listAssociates({ clientId, includeInactive = false, search, limit, offset }) {
  const pageSize = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const pageOffset = Math.max(Number(offset) || 0, 0);
  const term = String(search || '').trim();
  const params = [clientId, includeInactive];
  let searchSql = '';
  if (term) {
    params.push(`%${term}%`);
    const n = params.length;
    searchSql = `AND (
      COALESCE(a.full_name, '') ILIKE $${n}
      OR COALESCE(a.national_id, '') ILIKE $${n}
      OR COALESCE(a.legal_name, '') ILIKE $${n}
      OR COALESCE(a.legal_id, '') ILIKE $${n}
      OR COALESCE(a.legal_representative, '') ILIKE $${n}
      OR COALESCE(a.contact_person, '') ILIKE $${n}
      OR COALESCE(a.phone, '') ILIKE $${n}
      OR COALESCE(a.email, '') ILIKE $${n}
      OR COALESCE(a.associate_number, '') ILIKE $${n}
    )`;
  }
  const where = `
     WHERE a.client_id = $1
       AND ($2::boolean = true OR a.is_active = true)
       ${searchSql}`;
  const totalRes = await pool.query(`SELECT COUNT(*)::int AS total FROM associates a ${where}`, params);
  const res = await pool.query(
    `${ASSOCIATE_SELECT}
     ${where}
     ORDER BY a.is_active DESC, COALESCE(a.full_name, a.legal_name) ASC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, pageSize, pageOffset]
  );
  const farms = await farmsByAssociateIds(res.rows.map((row) => row.id));
  return {
    rows: res.rows.map((row) => mapAssociate(row, farms.get(row.id) || [])),
    total: totalRes.rows[0]?.total ?? 0,
    limit: pageSize,
    offset: pageOffset,
  };
}

async function createAssociate({ clientId, userId, body }) {
  const identity = normalizeIdentity(body);
  const activity = normalizeActivity(body);
  const farms = (await normalizeFarms(body?.farms)) || [];
  const empresa = await ensureCanonicalEmpresaForClient({ clientId, userId });
  const notAssociate = normalizeNotAssociate(body?.not_associate ?? body?.notAssociate, false);
  const associateNumber = notAssociate
    ? null
    : await resolveAssociateNumber(clientId, body?.associate_number ?? body?.associateNumber, null);
  let associateId;
  try {
    const res = await pool.query(
      `INSERT INTO associates (
          client_id, farm_id, person_type,
          full_name, national_id,
          legal_name, legal_id, legal_representative, contact_person,
          phone, email, economic_activity_code, economic_activity_name, not_associate,
          associate_number, created_by_user_id, updated_by_user_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $16)
       RETURNING id`,
      [
        clientId,
        empresa.id,
        identity.personType,
        identity.fullName,
        identity.nationalId,
        identity.legalName,
        identity.legalId,
        identity.legalRepresentative,
        identity.contactPerson,
        identity.phone,
        identity.email,
        activity.code,
        activity.name,
        notAssociate,
        associateNumber,
        userId,
      ]
    );
    associateId = res.rows[0].id;
  } catch (error) {
    rethrowAssociateNumber(error);
  }
  if (farms.length) {
    for (const farm of farms) {
      await insertFarm({ associateId, clientId, userId, farm });
    }
  }
  if (!notAssociate && body?.affiliation) {
    const affiliation = require('./affiliation.service');
    await affiliation.openAccount({
      clientId,
      associateId,
      body: body.affiliation,
    });
  }
  return loadAssociate({ associateId, clientId });
}

async function updateAssociate({ associateId, clientId, userId, body }) {
  const current = await loadAssociate({ associateId, clientId });
  if (!current) return null;
  const identity = normalizeIdentity({
    person_type: body?.person_type ?? body?.personType ?? current.person_type,
    full_name: body?.full_name ?? body?.fullName ?? current.full_name,
    national_id: body?.national_id ?? body?.nationalId ?? current.national_id,
    legal_name: body?.legal_name ?? body?.legalName ?? current.legal_name,
    legal_id: body?.legal_id ?? body?.legalId ?? current.legal_id,
    legal_representative:
      body?.legal_representative ?? body?.legalRepresentative ?? current.legal_representative,
    contact_person: body?.contact_person ?? body?.contactPerson ?? current.contact_person,
    phone: body?.phone !== undefined ? body.phone : current.phone,
    email: body?.email !== undefined ? body.email : current.email,
  });
  const activity = normalizeActivity({
    economic_activity_code: body?.economic_activity_code !== undefined
      ? body.economic_activity_code
      : current.economic_activity_code,
    economic_activity_name: body?.economic_activity_name !== undefined
      ? body.economic_activity_name
      : current.economic_activity_name,
  });
  const notAssociate = normalizeNotAssociate(body?.not_associate ?? body?.notAssociate, current.not_associate);
  const numberProvided = body?.associate_number !== undefined || body?.associateNumber !== undefined;
  const typedNumber = body?.associate_number ?? body?.associateNumber ?? current.associate_number;
  const associateNumber = notAssociate
    ? null
    : await resolveAssociateNumber(
      clientId,
      numberProvided ? typedNumber : current.associate_number,
      associateId,
    );
  let updated;
  try {
    updated = await pool.query(
      `UPDATE associates
       SET person_type = $3,
           full_name = $4,
           national_id = $5,
           legal_name = $6,
           legal_id = $7,
           legal_representative = $8,
           contact_person = $9,
           phone = $10,
           email = $11,
           economic_activity_code = $12,
           economic_activity_name = $13,
           not_associate = $14,
           associate_number = $15,
           updated_by_user_id = $16,
           updated_at = NOW()
       WHERE id = $1
         AND client_id = $2
       RETURNING id`,
      [
        associateId,
        clientId,
        identity.personType,
        identity.fullName,
        identity.nationalId,
        identity.legalName,
        identity.legalId,
        identity.legalRepresentative,
        identity.contactPerson,
        identity.phone,
        identity.email,
        activity.code,
        activity.name,
        notAssociate,
        associateNumber,
        userId,
      ]
    );
  } catch (error) {
    rethrowAssociateNumber(error);
  }
  if (!updated.rows[0]) return null;
  const farms = await normalizeFarms(body?.farms);
  if (farms) {
    await syncFarms({ associateId, clientId, userId, farms });
  }
  return loadAssociate({ associateId, clientId });
}

async function setAssociateActive({ associateId, clientId, userId, isActive }) {
  const res = await pool.query(
    `UPDATE associates
     SET is_active = $3,
         deactivated_at = CASE WHEN $3 THEN NULL ELSE NOW() END,
         updated_by_user_id = $4,
         updated_at = NOW()
     WHERE id = $1
       AND client_id = $2
     RETURNING id`,
    [associateId, clientId, isActive, userId]
  );
  if (!res.rows[0]) return null;
  return loadAssociate({ associateId, clientId });
}

module.exports = {
  listAssociates,
  loadAssociate,
  createAssociate,
  updateAssociate,
  setAssociateActive,
  listActiveVarieties,
};
