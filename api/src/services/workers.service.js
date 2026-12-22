const { pool } = require('../db');
const { withTenantTransaction } = require('../db/tenantTxn');
const { beginClientRequest, finishClientRequest, readRequestId } = require('./client-write-receipt.service');
const { syncSalaryAmount } = require('./fixed-payroll.service');

/** Valores que pueden existir en BD (incluye legado). */
const DB_WORKER_TYPES = new Set(['fijo', 'ocasional', 'recolector']);
/** Valores que el software permite asignar al crear o al cambiar tipo. */
const ASSIGNABLE_WORKER_TYPES = new Set(['fijo', 'ocasional']);
const VALID_ID_TYPES = new Set(['nacional', 'extranjero']);
const PHONE_ALLOWED_REGEX = /^[0-9+\-() ]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const WORKER_FIELDS = `
  w.id, w.worker_type, w.first_name, w.last_name_1, w.last_name_2,
  w.id_type, w.id_number, w.phone, w.notes, w.is_active,
  w.birth_date::text AS birth_date,
  w.hired_on::text AS hired_on,
  w.email, w.province_id, w.canton_id, w.district_id, w.address,
  w.pay_basis, w.pay_rate::text AS pay_rate, w.clock_user_id,
  (
    SELECT json_build_object(
      'valid_from', sa.valid_from::text,
      'monthly_amount', sa.monthly_amount,
      'daily_rate', sa.daily_rate,
      'ordinary_hour', sa.ordinary_hour,
      'extra_hour', sa.extra_hour,
      'holiday_hour', sa.holiday_hour,
      'holiday_extra_hour', sa.holiday_extra_hour
    )
    FROM salary_amounts sa
    WHERE sa.worker_id = w.id
      AND sa.client_id = w.client_id
      AND sa.valid_to IS NULL
    ORDER BY sa.valid_from DESC
    LIMIT 1
  ) AS open_salary,
  w.created_at, w.updated_at,
  COALESCE((
    SELECT json_agg(json_build_object(
      'id', p.id,
      'name', p.name,
      'is_active', p.is_active
    ) ORDER BY p.sort_order, lower(p.name))
    FROM worker_job_positions wp
    JOIN job_positions p ON p.id = wp.job_position_id
    WHERE wp.worker_id = w.id
      AND wp.client_id = w.client_id
  ), '[]'::json) AS positions
`;

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function normalizeText(value, { required = false, field = 'campo', max = null } = {}) {
  if (value == null) {
    if (required) httpError(`El campo ${field} es obligatorio.`, 400);
    return null;
  }
  const v = String(value).trim();
  if (!v) {
    if (required) httpError(`El campo ${field} es obligatorio.`, 400);
    return null;
  }
  if (max && v.length > max) httpError(`El campo ${field} admite hasta ${max} caracteres.`, 400);
  return v;
}

function normalizeWorkerType(value, { required = false, assignableOnly = false } = {}) {
  if (value === undefined && !required) return undefined;
  const v = String(value || '').trim().toLowerCase();
  const allowed = assignableOnly ? ASSIGNABLE_WORKER_TYPES : DB_WORKER_TYPES;
  if (!allowed.has(v)) {
    httpError(
      assignableOnly ? 'worker_type debe ser fijo u ocasional.' : 'worker_type no es válido para filtrar.',
      400
    );
  }
  return v;
}

function normalizeIdType(value, { required = false } = {}) {
  if (value === undefined && !required) return undefined;
  const v = String(value || '').trim().toLowerCase();
  if (!VALID_ID_TYPES.has(v)) httpError('id_type debe ser nacional o extranjero.', 400);
  return v;
}

function normalizeActiveFilter(value) {
  const v = String(value || '').trim().toLowerCase();
  if (!v || v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'all') return 'all';
  httpError('El filtro active debe ser true, false o all.', 400);
}

function normalizePhone(value) {
  if (value === undefined) return undefined;
  const phone = normalizeText(value);
  if (!phone) return null;
  if (!PHONE_ALLOWED_REGEX.test(phone)) {
    httpError('El teléfono solo puede contener números y caracteres como +, -, paréntesis y espacios.', 400);
  }
  return phone;
}

function normalizeEmail(value) {
  if (value === undefined) return undefined;
  const email = normalizeText(value, { field: 'correo', max: 120 });
  if (!email) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) httpError('El correo no es válido.', 400);
  return email.toLowerCase();
}

function normalizeBirthDate(value) {
  if (value === undefined) return undefined;
  const v = normalizeText(value, { field: 'fecha de nacimiento' });
  if (!v) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) {
    httpError('La fecha de nacimiento no es válida.', 400);
  }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
  if (v > today) httpError('La fecha de nacimiento no puede ser futura.', 400);
  return v;
}

function normalizeOptionalInt(value, label) {
  if (value === undefined) return undefined;
  if (value == null || String(value).trim() === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) httpError(`${label} no es válido.`, 400);
  return n;
}

function normalizeHiredDate(value) {
  if (value == null || String(value).trim() === '') return null;
  const v = String(value).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) httpError('La fecha de ingreso no es válida.', 400);
  return v;
}

function normalizeClockUserId(value) {
  if (value === undefined) return undefined;
  if (value == null || String(value).trim() === '') return null;
  const clean = String(value).trim();
  if (clean.length > 40) httpError('El ID del reloj no puede pasar de 40 caracteres.', 400);
  return clean;
}

function normalizeRate(rate, label) {
  const raw = String(rate).trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    httpError(`${label} debe ser un número mayor o igual a 0, con hasta dos decimales.`, 400);
  }
  return raw;
}

function normalizeWorkerPay({ workerType, payRate }) {
  if (workerType !== 'fijo') return { pay_basis: null, pay_rate: null };
  const rateEmpty = payRate == null || String(payRate).trim() === '';
  if (rateEmpty) httpError('Indique el salario mensual del trabajador fijo.', 400);
  return { pay_basis: 'month', pay_rate: normalizeRate(payRate, 'El salario mensual') };
}

function normalizePositionIds(value, { required = false } = {}) {
  if (value === undefined) {
    if (required) httpError('Seleccione al menos un puesto.', 400);
    return undefined;
  }
  if (!Array.isArray(value)) httpError('Los puestos deben enviarse en una lista.', 400);
  const ids = [...new Set(value.map((id) => String(id || '').trim()).filter(Boolean))];
  if (ids.some((id) => !UUID_RE.test(id))) httpError('Hay un puesto que no es válido.', 400);
  if (ids.length === 0) httpError('Seleccione al menos un puesto.', 400);
  return ids;
}

async function assertUniqueIdentity(db, { clientId, idNumber, excludeWorkerId = null }) {
  if (!idNumber) return;
  const res = await db.query(
    `SELECT id
     FROM workers
     WHERE client_id = $1
       AND lower(btrim(id_number)) = lower(btrim($2))
       AND ($3::uuid IS NULL OR id <> $3::uuid)
     LIMIT 1`,
    [clientId, idNumber, excludeWorkerId]
  );
  if (res.rows[0]) httpError('Ya existe un trabajador con esa identificación.', 409);
}

async function assertGeo(db, { provinceId, cantonId, districtId }) {
  if (!provinceId && !cantonId && !districtId) {
    return { provinceId: null, cantonId: null, districtId: null };
  }
  if ((cantonId || districtId) && !provinceId) httpError('Seleccione la provincia.', 400);
  if (districtId && !cantonId) httpError('Seleccione el cantón.', 400);
  if (provinceId) {
    const province = await db.query(`SELECT id FROM provinces WHERE id = $1`, [provinceId]);
    if (!province.rows[0]) httpError('La provincia no existe.', 400);
  }
  if (cantonId) {
    const canton = await db.query(
      `SELECT id FROM cantons WHERE id = $1 AND province_id = $2`,
      [cantonId, provinceId]
    );
    if (!canton.rows[0]) httpError('El cantón no pertenece a esa provincia.', 400);
  }
  if (districtId) {
    const district = await db.query(
      `SELECT id FROM districts WHERE id = $1 AND canton_id = $2`,
      [districtId, cantonId]
    );
    if (!district.rows[0]) httpError('El distrito no pertenece a ese cantón.', 400);
  }
  return { provinceId, cantonId, districtId };
}

async function assertPositions(db, positionIds, keepInactive) {
  const res = await db.query(
    `SELECT id, is_active FROM job_positions WHERE id = ANY($1::uuid[])`,
    [positionIds]
  );
  if (res.rows.length !== positionIds.length) httpError('Hay un puesto que no existe.', 400);
  for (const row of res.rows) {
    if (!row.is_active && !keepInactive.has(row.id)) {
      httpError('Solo puede asignar puestos activos.', 400);
    }
  }
}

async function replacePositions(db, { clientId, workerId, userId, positionIds }) {
  await db.query(
    `DELETE FROM worker_job_positions
     WHERE client_id = $1
       AND worker_id = $2
       AND NOT (job_position_id = ANY($3::uuid[]))`,
    [clientId, workerId, positionIds]
  );
  await db.query(
    `INSERT INTO worker_job_positions (client_id, worker_id, job_position_id, created_by_user_id)
     SELECT $1, $2, x.id, $4
     FROM unnest($3::uuid[]) AS x(id)
     WHERE NOT EXISTS (
       SELECT 1
       FROM worker_job_positions wp
       WHERE wp.client_id = $1
         AND wp.worker_id = $2
         AND wp.job_position_id = x.id
     )`,
    [clientId, workerId, positionIds, userId || null]
  );
}

async function loadWorker(db, { workerId, clientId }) {
  const res = await db.query(
    `SELECT ${WORKER_FIELDS}
     FROM workers w
     WHERE w.id = $1
       AND w.client_id = $2`,
    [workerId, clientId]
  );
  return res.rows[0] || null;
}

async function listWorkers({ clientId, active, type, search, limit, offset }) {
  const normalizedActive = normalizeActiveFilter(active);
  const normalizedType = type ? normalizeWorkerType(type) : null;
  const normalizedSearch = String(search || '').trim().toLowerCase();
  const searchLike = normalizedSearch ? `%${normalizedSearch}%` : null;
  const pageSize = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const pageOffset = Math.max(Number(offset) || 0, 0);
  const params = [clientId, normalizedActive === 'all' ? 'all' : normalizedActive, normalizedType, searchLike];
  const where = `
     WHERE w.client_id = $1
       AND ($2::text = 'all' OR w.is_active = $2::boolean)
       AND ($3::text IS NULL OR w.worker_type = $3::worker_type)
       AND (
         $4::text IS NULL
         OR lower(concat_ws(' ', w.first_name, w.last_name_1, w.last_name_2)) LIKE $4
         OR lower(COALESCE(w.id_number, '')) LIKE $4
       )`;
  const totalRes = await pool.query(`SELECT COUNT(*)::int AS total FROM workers w ${where}`, params);
  const res = await pool.query(
    `SELECT ${WORKER_FIELDS}
     FROM workers w
     ${where}
     ORDER BY w.is_active DESC, w.first_name ASC, w.last_name_1 ASC, w.last_name_2 ASC
     LIMIT $5 OFFSET $6`,
    [...params, pageSize, pageOffset]
  );
  return {
    rows: res.rows,
    total: totalRes.rows[0]?.total ?? 0,
    limit: pageSize,
    offset: pageOffset,
  };
}

async function getWorkerById({ workerId, clientId }) {
  return loadWorker(pool, { workerId, clientId });
}

async function createWorker({
  clientId,
  userId,
  clientRequestId,
  workerType,
  firstName,
  lastName1,
  lastName2,
  idType,
  idNumber,
  phone,
  notes,
  birthDate,
  email,
  provinceId,
  cantonId,
  districtId,
  address,
  payBasis,
  payRate,
  hiredOn,
  salaryValidFrom,
  positionIds,
  clockUserId,
}) {
  const cleanWorkerType = normalizeWorkerType(workerType, { required: true, assignableOnly: true });
  const cleanFirstName = normalizeText(firstName, { required: true, field: 'nombre' });
  const cleanLastName1 = normalizeText(lastName1);
  const cleanLastName2 = normalizeText(lastName2);
  const cleanIdType = normalizeIdType(idType, { required: true });
  const cleanIdNumber = normalizeText(idNumber, { required: true, field: 'identificación', max: 40 });
  const cleanPhone = normalizePhone(phone) ?? null;
  const cleanNotes = normalizeText(notes);
  const cleanBirth = normalizeBirthDate(birthDate) ?? null;
  const cleanEmail = normalizeEmail(email) ?? null;
  const cleanAddress = normalizeText(address, { field: 'dirección', max: 200 });
  const pay = normalizeWorkerPay({ workerType: cleanWorkerType, payBasis, payRate });
  const ids = normalizePositionIds(positionIds, { required: true });
  const cleanClockUserId = normalizeClockUserId(clockUserId) ?? null;
  const geoInput = {
    provinceId: normalizeOptionalInt(provinceId, 'La provincia'),
    cantonId: normalizeOptionalInt(cantonId, 'El cantón'),
    districtId: normalizeOptionalInt(districtId, 'El distrito'),
  };

  const requestId = readRequestId({ client_request_id: clientRequestId });
  return withTenantTransaction(clientId, async (db) => {
    const replay = await beginClientRequest(db, clientId, requestId);
    if (replay) return replay;
    await assertUniqueIdentity(db, { clientId, idNumber: cleanIdNumber });
    if (cleanClockUserId) {
      const taken = await db.query(
        `SELECT id FROM workers WHERE client_id = $1 AND clock_user_id = $2 LIMIT 1`,
        [clientId, cleanClockUserId]
      );
      if (taken.rows[0]) httpError('Ese ID del reloj ya está asignado a otro trabajador.', 409);
    }
    const geo = await assertGeo(db, geoInput);
    await assertPositions(db, ids, new Set());
    const inserted = await db.query(
      `INSERT INTO workers (
         worker_type, first_name, last_name_1, last_name_2, id_type, id_number,
         phone, notes, birth_date, email, province_id, canton_id, district_id, address,
         pay_basis, pay_rate, clock_user_id, client_id, created_by_user_id, updated_by_user_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $19)
       RETURNING id`,
      [
        cleanWorkerType,
        cleanFirstName,
        cleanLastName1,
        cleanLastName2,
        cleanIdType,
        cleanIdNumber,
        cleanPhone,
        cleanNotes,
        cleanBirth,
        cleanEmail,
        geo.provinceId,
        geo.cantonId,
        geo.districtId,
        cleanAddress,
        pay.pay_basis,
        pay.pay_rate,
        cleanClockUserId,
        clientId,
        userId,
      ]
    );
    const workerId = inserted.rows[0].id;
    await replacePositions(db, { clientId, workerId, userId, positionIds: ids });
    const cleanHired = normalizeHiredDate(hiredOn);
    if (cleanHired) {
      await db.query(
        `UPDATE workers SET hired_on = $3::date WHERE id = $1 AND client_id = $2`,
        [workerId, clientId, cleanHired]
      );
    }
    if (cleanWorkerType === 'fijo' && pay.pay_rate != null) {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
      const validFrom = normalizeHiredDate(salaryValidFrom) || cleanHired || today;
      await syncSalaryAmount(db, {
        clientId,
        workerId,
        userId,
        monthly: pay.pay_rate,
        validFrom,
      });
    }
    const worker = await loadWorker(db, { workerId, clientId });
    await finishClientRequest(db, clientId, requestId, 'worker', worker);
    return worker;
  });
}

async function updateWorker({
  clientId,
  workerId,
  userId,
  workerType,
  firstName,
  lastName1,
  lastName2,
  idType,
  idNumber,
  phone,
  notes,
  birthDate,
  email,
  provinceId,
  cantonId,
  districtId,
  address,
  payBasis,
  payRate,
  hiredOn,
  salaryValidFrom,
  positionIds,
  clockUserId,
  payProvided = false,
  geoProvided = false,
}) {
  return withTenantTransaction(clientId, async (db) => {
    const current = await loadWorker(db, { workerId, clientId });
    if (!current) return null;

    const nextIdNumber = idNumber !== undefined
      ? normalizeText(idNumber, { required: true, field: 'identificación', max: 40 })
      : current.id_number;
    const nextIdType = idType !== undefined ? normalizeIdType(idType, { required: true }) : current.id_type;

    await assertUniqueIdentity(db, {
      clientId,
      idNumber: nextIdNumber,
      excludeWorkerId: workerId,
    });

    const fields = [];
    const values = [];
    let idx = 1;
    const push = (column, value) => {
      fields.push(`${column} = $${idx++}`);
      values.push(value);
    };

    const nextWorkerType = workerType !== undefined
      ? normalizeWorkerType(workerType, { required: true, assignableOnly: true })
      : current.worker_type;

    if (workerType !== undefined) {
      push('worker_type', nextWorkerType);
    }
    if (firstName !== undefined) push('first_name', normalizeText(firstName, { required: true, field: 'nombre' }));
    if (lastName1 !== undefined) push('last_name_1', normalizeText(lastName1));
    if (lastName2 !== undefined) push('last_name_2', normalizeText(lastName2));
    if (idType !== undefined) push('id_type', nextIdType);
    if (idNumber !== undefined) push('id_number', nextIdNumber);
    if (phone !== undefined) push('phone', normalizePhone(phone));
    if (notes !== undefined) push('notes', normalizeText(notes));
    if (birthDate !== undefined) push('birth_date', normalizeBirthDate(birthDate));
    if (hiredOn !== undefined) push('hired_on', normalizeHiredDate(hiredOn));
    if (email !== undefined) push('email', normalizeEmail(email));
    if (address !== undefined) push('address', normalizeText(address, { field: 'dirección', max: 200 }));
    if (clockUserId !== undefined) {
      const cleanClock = normalizeClockUserId(clockUserId);
      if (cleanClock) {
        const taken = await db.query(
          `SELECT id FROM workers
           WHERE client_id = $1 AND clock_user_id = $2 AND id <> $3
           LIMIT 1`,
          [clientId, cleanClock, workerId]
        );
        if (taken.rows[0]) httpError('Ese ID del reloj ya está asignado a otro trabajador.', 409);
      }
      push('clock_user_id', cleanClock);
    }

    if (geoProvided) {
      const geo = await assertGeo(db, {
        provinceId: normalizeOptionalInt(provinceId, 'La provincia'),
        cantonId: normalizeOptionalInt(cantonId, 'El cantón'),
        districtId: normalizeOptionalInt(districtId, 'El distrito'),
      });
      push('province_id', geo.provinceId);
      push('canton_id', geo.cantonId);
      push('district_id', geo.districtId);
    }

    if (nextWorkerType !== 'fijo') {
      push('pay_basis', null);
      push('pay_rate', null);
    } else if (payProvided || workerType !== undefined) {
      const pay = normalizeWorkerPay({
        workerType: 'fijo',
        payRate: payProvided ? payRate : current.pay_rate,
      });
      push('pay_basis', pay.pay_basis);
      push('pay_rate', pay.pay_rate);
    }

    let ids;
    if (positionIds !== undefined) {
      ids = normalizePositionIds(positionIds, { required: true });
      const previous = new Set((current.positions || []).map((p) => p.id));
      await assertPositions(db, ids, previous);
    }

    if (!fields.length && !ids) httpError('No hay cambios para actualizar.', 400);

    if (fields.length) {
      push('updated_by_user_id', userId);
      fields.push('updated_at = NOW()');
      values.push(workerId, clientId);
      const updated = await db.query(
        `UPDATE workers
         SET ${fields.join(', ')}
         WHERE id = $${idx}
           AND client_id = $${idx + 1}`,
        values
      );
      if (!updated.rowCount) return null;
    }

    if (ids) {
      await replacePositions(db, { clientId, workerId, userId, positionIds: ids });
      if (!fields.length) {
        await db.query(
          `UPDATE workers
           SET updated_by_user_id = $3, updated_at = NOW()
           WHERE id = $1 AND client_id = $2`,
          [workerId, clientId, userId]
        );
      }
    }

    if (nextWorkerType === 'fijo' && (payProvided || salaryValidFrom)) {
      const monthly = payProvided ? payRate : current.pay_rate;
      const validFrom = normalizeHiredDate(salaryValidFrom)
        || current.open_salary?.valid_from
        || current.hired_on;
      if (!validFrom) httpError('Indique desde cuándo rige el salario.', 400);
      await syncSalaryAmount(db, {
        clientId,
        workerId,
        userId,
        monthly,
        validFrom,
      });
    }

    return loadWorker(db, { workerId, clientId });
  });
}

async function setWorkerActive({ workerId, clientId, userId, isActive }) {
  const res = await pool.query(
    `UPDATE workers
     SET is_active = $2,
         updated_by_user_id = $3,
         updated_at = NOW()
     WHERE id = $1
       AND client_id = $4
     RETURNING id`,
    [workerId, !!isActive, userId, clientId]
  );
  if (!res.rows[0]) return null;
  return getWorkerById({ workerId, clientId });
}

module.exports = {
  listWorkers,
  getWorkerById,
  createWorker,
  updateWorker,
  setWorkerActive,
};
