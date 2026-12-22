const { pool } = require('../db');
const { withTenantTransaction } = require('../db/tenantTxn');
const { beginClientRequest, finishClientRequest, readRequestId } = require('./client-write-receipt.service');

const AVOCADO_CALIBER_CATALOG = [
  'Supremo',
  'Super Extra',
  'Extra',
  'Extra 1',
  'Extra 1 feo',
  'Extra 2',
  'Primera',
  'Segunda',
  'Tercera',
  'Cuarta',
  'Canica',
  'Roña Grande',
  'Roña Pequeña',
  'Primera Criollo',
  'Segunda Criollo',
  'Tercera Criollo',
  'Morado',
  'Maduro',
  'Desecho',
];

const LINKED_CALIBER_PRICES = [
  ['extra 1 feo', 'rona pequena'],
  ['segunda', 'rona grande'],
  ['morado', 'extra 1'],
];

function foldedCaliberName(name) {
  return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function linkedCaliberName(name) {
  const key = foldedCaliberName(name);
  for (const [left, right] of LINKED_CALIBER_PRICES) {
    if (key === left) return right;
    if (key === right) return left;
  }
  return null;
}

async function syncLinkedCaliberPrice(db, clientId, periodId, name, price) {
  const pair = linkedCaliberName(name);
  if (!pair || !periodId) return;
  const rows = await db.query(
    `SELECT id, name
     FROM calibers
     WHERE client_id = $1 AND period_id = $2`,
    [clientId, periodId]
  );
  const match = rows.rows.find((row) => foldedCaliberName(row.name) === pair);
  if (!match) return;
  await db.query(
    `UPDATE calibers
     SET price_per_kg = $1
     WHERE id = $2 AND client_id = $3`,
    [price, match.id, clientId]
  );
}

async function fillMissingLinkedPrices(db, clientId, periodId) {
  const rows = await db.query(
    `SELECT id, name, price_per_kg
     FROM calibers
     WHERE client_id = $1 AND period_id = $2`,
    [clientId, periodId]
  );
  for (const [sourceKey, targetKey] of LINKED_CALIBER_PRICES) {
    const source = rows.rows.find((row) => foldedCaliberName(row.name) === sourceKey);
    const target = rows.rows.find((row) => foldedCaliberName(row.name) === targetKey);
    if (!source || !target) continue;
    if (source.price_per_kg != null && target.price_per_kg == null) {
      await db.query(
        `UPDATE calibers SET price_per_kg = $1 WHERE id = $2 AND client_id = $3`,
        [source.price_per_kg, target.id, clientId]
      );
    } else if (target.price_per_kg != null && source.price_per_kg == null) {
      await db.query(
        `UPDATE calibers SET price_per_kg = $1 WHERE id = $2 AND client_id = $3`,
        [target.price_per_kg, source.id, clientId]
      );
    }
  }
}

function normalizeText(value, { required = false, field = 'campo', max = null } = {}) {
  if (value == null) {
    if (required) {
      const err = new Error(`El campo ${field} es obligatorio.`);
      err.status = 400;
      throw err;
    }
    return null;
  }
  const v = String(value).trim();
  if (!v) {
    if (required) {
      const err = new Error(`El campo ${field} es obligatorio.`);
      err.status = 400;
      throw err;
    }
    return null;
  }
  if (max && v.length > max) {
    const err = new Error(`El campo ${field} no puede superar ${max} caracteres.`);
    err.status = 400;
    throw err;
  }
  return v;
}

function normalizeOptionalPrice(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    const err = new Error('El precio debe ser un número mayor o igual a 0, o quedar vacío.');
    err.status = 400;
    throw err;
  }
  return Math.round(n * 100) / 100;
}

function parseIsoDate(value, { required = false, field = 'La fecha' } = {}) {
  if (value == null || value === '') {
    if (required) {
      const err = new Error(`${field} es obligatoria.`);
      err.status = 400;
      throw err;
    }
    return null;
  }
  const s = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const err = new Error(`${field} no es válida.`);
    err.status = 400;
    throw err;
  }
  return s;
}

function rethrowPeriodDbError(e) {
  if (e?.code === '23505' && String(e.constraint || '').includes('one_open')) {
    const err = new Error(
      'Ya hay un período sin fecha de vencimiento para esta fruta. Cierre ese período antes de abrir otro.'
    );
    err.status = 409;
    throw err;
  }
  const msg = String(e?.message || '');
  if (
    msg.includes('se superponen')
    || msg.includes('sin fecha de vencimiento')
    || msg.includes('anterior a la fecha de inicio')
    || msg.includes('no pertenece a un período')
    || msg.includes('clasifica por calibres')
  ) {
    const err = new Error(msg.split('\n')[0]);
    err.status = 409;
    throw err;
  }
  throw e;
}

async function assertUniqueName({ clientId, periodId, name, excludeId = null }) {
  const res = await pool.query(
    `SELECT id
     FROM calibers
     WHERE client_id = $1
       AND period_id = $2
       AND lower(trim(name)) = lower(trim($3))
       AND ($4::uuid IS NULL OR id <> $4::uuid)
     LIMIT 1`,
    [clientId, periodId, name, excludeId]
  );
  if (res.rows[0]) {
    const err = new Error('Ya existe un calibre con ese nombre en este período.');
    err.status = 409;
    throw err;
  }
}

async function assertPeriodOwned({ periodId, clientId }) {
  const res = await pool.query(
    `SELECT id FROM caliber_periods WHERE id = $1 AND client_id = $2`,
    [periodId, clientId]
  );
  if (!res.rows[0]) {
    const err = new Error('El período no existe.');
    err.status = 404;
    throw err;
  }
}

async function assertCaliberFruit(clientId, fruitTypeId) {
  const res = await pool.query(
    `SELECT id, storage_mode, is_active, is_system
     FROM fruit_types
     WHERE id = $1 AND client_id = $2`,
    [fruitTypeId, clientId]
  );
  if (!res.rows[0]) {
    const err = new Error('Seleccione la fruta.');
    err.status = 400;
    throw err;
  }
  if (res.rows[0].storage_mode !== 'calibers') {
    const err = new Error('Esa fruta no se clasifica por calibres.');
    err.status = 400;
    throw err;
  }
  if (res.rows[0].is_active !== true) {
    const err = new Error('Esa fruta está inactiva.');
    err.status = 400;
    throw err;
  }
  return res.rows[0];
}

async function preloadCatalog({ clientId, periodId }) {
  const period = await pool.query(
    `SELECT fruit_type_id
     FROM caliber_periods
     WHERE id = $1 AND client_id = $2`,
    [periodId, clientId]
  );
  if (!period.rows[0]) {
    const err = new Error('El período no existe.');
    err.status = 404;
    throw err;
  }
  const fruit = await assertCaliberFruit(clientId, period.rows[0].fruit_type_id);
  if (fruit.is_system !== true) return { inserted: 0 };
  const existing = await pool.query(
    `SELECT lower(trim(name)) AS name
     FROM calibers
     WHERE client_id = $1 AND period_id = $2`,
    [clientId, periodId]
  );
  const taken = new Set(existing.rows.map((row) => row.name));
  let inserted = 0;
  for (const name of AVOCADO_CALIBER_CATALOG) {
    if (taken.has(name.toLowerCase())) continue;
    await pool.query(
      `INSERT INTO calibers (name, description, price_per_kg, client_id, period_id)
       VALUES ($1, NULL, NULL, $2, $3)`,
      [name, clientId, periodId]
    );
    inserted += 1;
  }
  await fillMissingLinkedPrices(pool, clientId, periodId);
  return { inserted };
}

async function assertPeriodRange({ clientId, fruitTypeId, startsOn, endsOn, excludeId = null }) {
  if (endsOn && endsOn < startsOn) {
    const err = new Error('La fecha de vencimiento no puede ser anterior a la fecha de inicio.');
    err.status = 400;
    throw err;
  }
  if (!endsOn) {
    const open = await pool.query(
      `SELECT id
       FROM caliber_periods
       WHERE client_id = $1
         AND fruit_type_id = $2
         AND ends_on IS NULL
         AND ($3::uuid IS NULL OR id <> $3)
       LIMIT 1`,
      [clientId, fruitTypeId, excludeId]
    );
    if (open.rows[0]) {
      const err = new Error(
        'Ya hay un período sin fecha de vencimiento para esta fruta. Cierre ese período antes de abrir otro.'
      );
      err.status = 409;
      throw err;
    }
  }
  const overlap = await pool.query(
    `SELECT id
     FROM caliber_periods
     WHERE client_id = $1
       AND fruit_type_id = $2
       AND ($3::uuid IS NULL OR id <> $3)
       AND daterange(starts_on, COALESCE(ends_on, 'infinity'::date), '[]')
           && daterange($4::date, COALESCE($5::date, 'infinity'::date), '[]')
     LIMIT 1`,
    [clientId, fruitTypeId, excludeId, startsOn, endsOn]
  );
  if (overlap.rows[0]) {
    const err = new Error('Las fechas se superponen con otro período de esta fruta.');
    err.status = 409;
    throw err;
  }
}

async function listCalibers({ clientId, includeInactive = false, search = '', periodId = null } = {}) {
  const term = String(search || '').trim().toLowerCase();
  const like = term ? `%${term}%` : null;
  const res = await pool.query(
    `SELECT id, name, description, price_per_kg, is_active, period_id
     FROM calibers
     WHERE client_id = $1
       AND ($2::uuid IS NULL OR period_id = $2)
       AND ($3::boolean = true OR is_active = true)
       AND (
         $4::text IS NULL
         OR lower(name) LIKE $4
         OR lower(COALESCE(description, '')) LIKE $4
       )
     ORDER BY is_active DESC, name ASC`,
    [clientId, periodId, includeInactive, like]
  );
  return res.rows;
}

async function getCaliberById({ id, clientId }) {
  const res = await pool.query(
    `SELECT id, name, description, price_per_kg, is_active, period_id
     FROM calibers
     WHERE id = $1
       AND client_id = $2`,
    [id, clientId]
  );
  return res.rows[0] || null;
}

async function createCaliber({
  clientId,
  name,
  description,
  periodId,
  period_id,
  price_per_kg,
  pricePerKg,
  client_request_id,
  clientRequestId,
}) {
  const cleanName = normalizeText(name, { required: true, field: 'name', max: 50 });
  const cleanDescription = normalizeText(description, { max: 1000 });
  const cleanPeriodId = normalizeText(periodId ?? period_id, { required: true, field: 'período' });
  const cleanPrice = normalizeOptionalPrice(price_per_kg !== undefined ? price_per_kg : pricePerKg);
  const requestId = readRequestId({ client_request_id, clientRequestId });
  return withTenantTransaction(clientId, async (db) => {
    const replay = await beginClientRequest(db, clientId, requestId);
    if (replay) return replay;
    await assertPeriodOwned({ periodId: cleanPeriodId, clientId });
    await assertUniqueName({ clientId, periodId: cleanPeriodId, name: cleanName });
    const res = await db.query(
      `INSERT INTO calibers (name, description, price_per_kg, client_id, period_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, description, price_per_kg, is_active, period_id`,
      [cleanName, cleanDescription, cleanPrice, clientId, cleanPeriodId]
    );
    const row = res.rows[0];
    if (cleanPrice == null) {
      const pair = linkedCaliberName(cleanName);
      if (pair) {
        const siblings = await db.query(
          `SELECT name, price_per_kg
           FROM calibers
           WHERE client_id = $1 AND period_id = $2`,
          [clientId, cleanPeriodId]
        );
        const source = siblings.rows.find((item) => foldedCaliberName(item.name) === pair);
        if (source?.price_per_kg != null) {
          const priced = await db.query(
            `UPDATE calibers
             SET price_per_kg = $1
             WHERE id = $2 AND client_id = $3
             RETURNING id, name, description, price_per_kg, is_active, period_id`,
            [source.price_per_kg, row.id, clientId]
          );
          row.price_per_kg = priced.rows[0].price_per_kg;
        }
      }
    } else {
      await syncLinkedCaliberPrice(db, clientId, cleanPeriodId, cleanName, cleanPrice);
    }
    await finishClientRequest(db, clientId, requestId, 'caliber', row);
    return row;
  });
}

async function updateCaliber({ id, clientId, name, description, price_per_kg, pricePerKg }) {
  const current = await getCaliberById({ id, clientId });
  if (!current) return null;

  const fields = [];
  const values = [];
  let idx = 1;
  const priceProvided = price_per_kg !== undefined || pricePerKg !== undefined;
  const cleanPrice = priceProvided
    ? normalizeOptionalPrice(price_per_kg !== undefined ? price_per_kg : pricePerKg)
    : null;

  if (name !== undefined) {
    const cleanName = normalizeText(name, { required: true, field: 'name', max: 50 });
    await assertUniqueName({ clientId, periodId: current.period_id, name: cleanName, excludeId: id });
    fields.push(`name = $${idx++}`);
    values.push(cleanName);
  }

  if (description !== undefined) {
    fields.push(`description = $${idx++}`);
    values.push(normalizeText(description, { max: 1000 }));
  }

  if (priceProvided) {
    fields.push(`price_per_kg = $${idx++}`);
    values.push(cleanPrice);
  }

  if (!fields.length) {
    const err = new Error('No hay cambios para actualizar.');
    err.status = 400;
    throw err;
  }

  values.push(id);
  values.push(clientId);
  return withTenantTransaction(clientId, async (db) => {
    const res = await db.query(
      `UPDATE calibers
       SET ${fields.join(', ')}
       WHERE id = $${idx}
         AND client_id = $${idx + 1}
       RETURNING id, name, description, price_per_kg, is_active, period_id`,
      values
    );
    const row = res.rows[0] || null;
    if (row && priceProvided) {
      await syncLinkedCaliberPrice(db, clientId, row.period_id, row.name, cleanPrice);
    }
    return row;
  });
}

async function setCaliberActive({ id, clientId, isActive }) {
  const res = await pool.query(
    `UPDATE calibers
     SET is_active = $2
     WHERE id = $1
       AND client_id = $3
     RETURNING id, name, description, price_per_kg, is_active, period_id`,
    [id, !!isActive, clientId]
  );
  return res.rows[0] || null;
}

async function listPeriods({ clientId, fruitTypeId }) {
  const fruitId = String(fruitTypeId || '').trim();
  if (!fruitId) {
    const err = new Error('Seleccione la fruta.');
    err.status = 400;
    throw err;
  }
  const res = await pool.query(
    `SELECT p.id,
            p.fruit_type_id,
            p.starts_on::text AS starts_on,
            p.ends_on::text AS ends_on,
            COUNT(c.id)::int AS caliber_count
     FROM caliber_periods p
     LEFT JOIN calibers c ON c.period_id = p.id AND c.client_id = p.client_id
     WHERE p.client_id = $1
       AND p.fruit_type_id = $2
     GROUP BY p.id
     ORDER BY p.starts_on DESC`,
    [clientId, fruitId]
  );
  return res.rows;
}

async function createPeriod({ clientId, fruitTypeId, startsOn, endsOn }) {
  const fruitId = String(fruitTypeId || '').trim();
  if (!fruitId) {
    const err = new Error('Seleccione la fruta.');
    err.status = 400;
    throw err;
  }
  const fruit = await assertCaliberFruit(clientId, fruitId);
  const start = parseIsoDate(startsOn, { required: true, field: 'La fecha de inicio' });
  const end = parseIsoDate(endsOn, { field: 'La fecha de vencimiento' });
  await assertPeriodRange({ clientId, fruitTypeId: fruitId, startsOn: start, endsOn: end });
  try {
    const res = await pool.query(
      `INSERT INTO caliber_periods (client_id, fruit_type_id, starts_on, ends_on)
       VALUES ($1, $2, $3, $4)
       RETURNING id, fruit_type_id, starts_on::text AS starts_on, ends_on::text AS ends_on`,
      [clientId, fruitId, start, end]
    );
    const seeded = fruit.is_system === true
      ? await preloadCatalog({ clientId, periodId: res.rows[0].id })
      : { inserted: 0 };
    return { ...res.rows[0], caliber_count: seeded.inserted };
  } catch (e) {
    rethrowPeriodDbError(e);
  }
}

async function deleteCaliber({ id, clientId }) {
  const current = await getCaliberById({ id, clientId });
  if (!current) return null;
  const used = await pool.query(
    `SELECT 1
     FROM fruit_stock_lines
     WHERE caliber_id = $1 AND client_id = $2
     UNION ALL
     SELECT 1
     FROM fruit_selection_receipt_lines
     WHERE caliber_id = $1 AND client_id = $2
     UNION ALL
     SELECT 1
     FROM fruit_selection_draft_lines
     WHERE caliber_id = $1 AND client_id = $2
     LIMIT 1`,
    [id, clientId]
  );
  if (used.rows[0]) {
    const err = new Error('Ese calibre ya se usó en inventario o en un recibo de selección. Puede inactivarlo, no quitarlo del período.');
    err.status = 409;
    throw err;
  }
  const res = await pool.query(
    `DELETE FROM calibers
     WHERE id = $1 AND client_id = $2
     RETURNING id`,
    [id, clientId]
  );
  return res.rows[0] || null;
}

async function updatePeriod({ id, clientId, startsOn, endsOn }) {
  const current = await pool.query(
    `SELECT id, fruit_type_id, starts_on::text AS starts_on, ends_on::text AS ends_on
     FROM caliber_periods
     WHERE id = $1 AND client_id = $2`,
    [id, clientId]
  );
  if (!current.rows[0]) return null;
  const start = startsOn !== undefined
    ? parseIsoDate(startsOn, { required: true, field: 'La fecha de inicio' })
    : current.rows[0].starts_on;
  const end = endsOn !== undefined
    ? parseIsoDate(endsOn, { field: 'La fecha de vencimiento' })
    : current.rows[0].ends_on;
  await assertPeriodRange({
    clientId,
    fruitTypeId: current.rows[0].fruit_type_id,
    startsOn: start,
    endsOn: end,
    excludeId: id,
  });
  try {
    const res = await pool.query(
      `UPDATE caliber_periods
       SET starts_on = $3, ends_on = $4, updated_at = NOW()
       WHERE id = $1 AND client_id = $2
       RETURNING id, starts_on::text AS starts_on, ends_on::text AS ends_on`,
      [id, clientId, start, end]
    );
    return res.rows[0] || null;
  } catch (e) {
    rethrowPeriodDbError(e);
  }
}

module.exports = {
  AVOCADO_CALIBER_CATALOG,
  listCalibers,
  getCaliberById,
  createCaliber,
  updateCaliber,
  setCaliberActive,
  deleteCaliber,
  listPeriods,
  createPeriod,
  updatePeriod,
  preloadCatalog,
};

