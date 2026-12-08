'use strict';

const { pool } = require('../db');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

function cents(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ''] = raw.split('.');
  return Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
}

function fromCents(amount) {
  const whole = Math.floor(Math.abs(amount) / 100);
  const frac = String(Math.abs(amount) % 100).padStart(2, '0');
  return `${amount < 0 ? '-' : ''}${whole}.${frac}`;
}

function dateOnly(value, label) {
  const raw = String(value ?? '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) httpError(`${label} no es una fecha válida.`, 400);
  return raw;
}

function addDays(iso, days) {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function overlaps(leftStart, leftEnd, rightStart, rightEnd) {
  const leftTo = leftEnd || '9999-12-31';
  const rightTo = rightEnd || '9999-12-31';
  return leftStart <= rightTo && rightStart <= leftTo;
}

async function balanceCents(db, clientId, accountId) {
  const row = await db.query(
    `SELECT a.original_amount::text AS original_amount,
            COALESCE((
              SELECT SUM(m.amount)
              FROM associate_affiliation_movements m
              WHERE m.account_id = a.id AND m.client_id = a.client_id
            ), 0)::text AS applied
     FROM associate_affiliation_accounts a
     WHERE a.id = $1 AND a.client_id = $2`,
    [accountId, clientId]
  );
  if (!row.rows[0]) return 0;
  return (cents(row.rows[0].original_amount) || 0) - (cents(row.rows[0].applied) || 0);
}

async function listPeriods({ clientId }) {
  const rows = await pool.query(
    `SELECT id,
            amount_crc::text AS amount_crc,
            starts_on::text AS starts_on,
            ends_on::text AS ends_on
     FROM affiliation_fee_periods
     WHERE client_id = $1
     ORDER BY starts_on DESC`,
    [clientId]
  );
  return rows.rows.map((row) => ({
    ...row,
    active: row.ends_on == null,
  }));
}

async function createPeriod({ clientId, body }) {
  const amount = cents(body?.amount_crc ?? body?.amountCrc);
  if (amount == null || amount <= 0) httpError('El monto de afiliación debe ser mayor que 0.', 400);
  const startsOn = dateOnly(body?.starts_on ?? body?.startsOn, 'La fecha de inicio');
  const endsRaw = body?.ends_on ?? body?.endsOn;
  const endsOn = endsRaw == null || String(endsRaw).trim() === '' ? null : dateOnly(endsRaw, 'La fecha de cierre');
  if (endsOn && endsOn < startsOn) httpError('La fecha de cierre no puede ser anterior al inicio.', 400);

  const existing = await pool.query(
    `SELECT id, starts_on::text AS starts_on, ends_on::text AS ends_on
     FROM affiliation_fee_periods
     WHERE client_id = $1
     ORDER BY starts_on`,
    [clientId]
  );
  const open = existing.rows.find((row) => row.ends_on == null);
  if (endsOn == null && open) {
    if (startsOn <= open.starts_on) {
      httpError('Para corregir el período vigente use Editar en la fila. Un monto nuevo debe empezar después de su fecha de inicio.', 400);
    }
    const closeOn = addDays(startsOn, -1);
    if (closeOn < open.starts_on) {
      httpError('La fecha de inicio deja el período vigente sin días válidos.', 400);
    }
    await pool.query(
      `UPDATE affiliation_fee_periods
       SET ends_on = $3::date, updated_at = now()
       WHERE id = $1 AND client_id = $2`,
      [open.id, clientId, closeOn]
    );
    open.ends_on = closeOn;
  }
  const clash = existing.rows.find((row) => overlaps(startsOn, endsOn, row.starts_on, row.ends_on));
  if (clash) httpError('Ese período se cruza con otro monto de afiliación.', 400);
  const inserted = await pool.query(
    `INSERT INTO affiliation_fee_periods (client_id, amount_crc, starts_on, ends_on)
     VALUES ($1, $2::numeric, $3::date, $4::date)
     RETURNING id, amount_crc::text AS amount_crc, starts_on::text AS starts_on, ends_on::text AS ends_on`,
    [clientId, fromCents(amount), startsOn, endsOn]
  );
  return { ...inserted.rows[0], active: inserted.rows[0].ends_on == null };
}

async function updatePeriod({ clientId, periodId, body }) {
  if (!UUID_RE.test(String(periodId || ''))) httpError('El período no es válido.', 400);
  const amount = cents(body?.amount_crc ?? body?.amountCrc);
  if (amount == null || amount <= 0) httpError('El monto de afiliación debe ser mayor que 0.', 400);
  const startsOn = dateOnly(body?.starts_on ?? body?.startsOn, 'La fecha de inicio');
  const endsRaw = body?.ends_on ?? body?.endsOn;
  const endsOn = endsRaw == null || String(endsRaw).trim() === '' ? null : dateOnly(endsRaw, 'La fecha de cierre');
  if (endsOn && endsOn < startsOn) httpError('La fecha de cierre no puede ser anterior al inicio.', 400);

  const existing = await pool.query(
    `SELECT id, starts_on::text AS starts_on, ends_on::text AS ends_on
     FROM affiliation_fee_periods
     WHERE client_id = $1`,
    [clientId]
  );
  const current = existing.rows.find((row) => row.id === periodId);
  if (!current) httpError('El período no existe.', 404);
  const otherOpen = existing.rows.find((row) => row.id !== periodId && row.ends_on == null);
  if (endsOn == null && otherOpen) {
    httpError('Ya hay otro período vigente. Indique la fecha de cierre de este.', 400);
  }
  const clash = existing.rows.find((row) => (
    row.id !== periodId && overlaps(startsOn, endsOn, row.starts_on, row.ends_on)
  ));
  if (clash) httpError('Ese período se cruza con otro monto de afiliación.', 400);

  const updated = await pool.query(
    `UPDATE affiliation_fee_periods
     SET amount_crc = $3::numeric,
         starts_on = $4::date,
         ends_on = $5::date,
         updated_at = now()
     WHERE id = $1 AND client_id = $2
     RETURNING id, amount_crc::text AS amount_crc, starts_on::text AS starts_on, ends_on::text AS ends_on`,
    [periodId, clientId, fromCents(amount), startsOn, endsOn]
  );
  return { ...updated.rows[0], active: updated.rows[0].ends_on == null };
}

async function periodForDate(db, clientId, iso) {
  const row = await db.query(
    `SELECT id, amount_crc::text AS amount_crc
     FROM affiliation_fee_periods
     WHERE client_id = $1
       AND starts_on <= $2::date
       AND (ends_on IS NULL OR ends_on >= $2::date)
     ORDER BY starts_on DESC
     LIMIT 1`,
    [clientId, iso]
  );
  return row.rows[0] || null;
}

async function insertMovement(db, { clientId, accountId, kind, movementOn, amountCents, percent, receiptId, note }) {
  await db.query(
    `INSERT INTO associate_affiliation_movements (
       client_id, account_id, kind, movement_on, amount, percent, receipt_id, note
     )
     VALUES ($1, $2, $3, $4::date, $5::numeric, $6::numeric, $7, $8)`,
    [
      clientId,
      accountId,
      kind,
      movementOn,
      fromCents(amountCents),
      percent == null ? null : percent,
      receiptId || null,
      note || null,
    ]
  );
}

function readPayments(value, originalCents) {
  if (!Array.isArray(value) || value.length === 0) return [];
  let used = 0;
  return value.map((item) => {
    const amount = cents(item?.amount);
    if (amount == null || amount <= 0) httpError('Cada aporte debe ser un monto mayor que 0.', 400);
    used += amount;
    if (used > originalCents) httpError('Los aportes no pueden superar el monto de afiliación.', 400);
    return {
      movementOn: dateOnly(item?.movement_on ?? item?.movementOn, 'La fecha del aporte'),
      amount,
    };
  });
}

async function openAccount({ clientId, associateId, body }) {
  if (!UUID_RE.test(String(associateId || ''))) httpError('El asociado no es válido.', 400);
  const associate = await pool.query(
    `SELECT id, not_associate
     FROM associates
     WHERE id = $1 AND client_id = $2`,
    [associateId, clientId]
  );
  if (!associate.rows[0]) httpError('El asociado no existe.', 404);
  if (associate.rows[0].not_associate === true) {
    httpError('Un no asociado no tiene cuenta de afiliación.', 400);
  }
  const existing = await pool.query(
    `SELECT id FROM associate_affiliation_accounts WHERE associate_id = $1 AND client_id = $2`,
    [associateId, clientId]
  );
  if (existing.rows[0]) httpError('Este asociado ya tiene cuenta de afiliación.', 409);
  const choice = String(body?.choice || '').trim();
  if (!['paid', 'pay_now', 'owes'].includes(choice)) {
    httpError('Indique si cancela la afiliación, si ya la pagó o si queda por cobrar.', 400);
  }
  const affiliatedOn = dateOnly(body?.affiliated_on ?? body?.affiliatedOn, 'La fecha de afiliación');
  const period = await periodForDate(pool, clientId, affiliatedOn);
  if (!period) {
    httpError('No hay un monto de afiliación para esa fecha. Defínalo en Configuración.', 400);
  }
  const original = cents(period.amount_crc);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
  let payments = [];
  if (choice === 'paid') payments = [{ movementOn: affiliatedOn, amount: original }];
  if (choice === 'pay_now') payments = [{ movementOn: today, amount: original }];
  if (choice === 'owes') payments = readPayments(body?.payments, original);

  const account = await pool.query(
    `INSERT INTO associate_affiliation_accounts (
       client_id, associate_id, period_id, affiliated_on, original_amount
     )
     VALUES ($1, $2, $3, $4::date, $5::numeric)
     RETURNING id`,
    [clientId, associateId, period.id, affiliatedOn, fromCents(original)]
  );
  const accountId = account.rows[0].id;
  for (const payment of payments) {
    await insertMovement(pool, {
      clientId,
      accountId,
      kind: 'pago',
      movementOn: payment.movementOn,
      amountCents: payment.amount,
    });
  }
  return getAccount({ clientId, associateId });
}

async function getAccount({ clientId, associateId }) {
  if (!UUID_RE.test(String(associateId || ''))) httpError('El asociado no es válido.', 400);
  const account = await pool.query(
    `SELECT a.id,
            a.affiliated_on::text AS affiliated_on,
            a.original_amount::text AS original_amount
     FROM associate_affiliation_accounts a
     WHERE a.associate_id = $1 AND a.client_id = $2`,
    [associateId, clientId]
  );
  if (!account.rows[0]) return { account: null, movements: [], balance: '0.00' };
  const movements = await pool.query(
    `SELECT id,
            kind,
            movement_on::text AS movement_on,
            amount::text AS amount,
            percent::text AS percent,
            receipt_id,
            note
     FROM associate_affiliation_movements
     WHERE account_id = $1 AND client_id = $2
     ORDER BY movement_on, created_at`,
    [account.rows[0].id, clientId]
  );
  const balance = await balanceCents(pool, clientId, account.rows[0].id);
  return {
    account: account.rows[0],
    movements: movements.rows,
    balance: fromCents(balance),
  };
}

async function addPayment({ clientId, associateId, body }) {
  const current = await getAccount({ clientId, associateId });
  if (!current.account) httpError('Este asociado no tiene cuenta de afiliación.', 404);
  const amount = cents(body?.amount);
  if (amount == null || amount <= 0) httpError('El aporte debe ser un monto mayor que 0.', 400);
  const balance = cents(current.balance) || 0;
  if (amount > balance) httpError('El aporte no puede ser mayor que el saldo de afiliación.', 400);
  await insertMovement(pool, {
    clientId,
    accountId: current.account.id,
    kind: 'pago',
    movementOn: dateOnly(body?.movement_on ?? body?.movementOn, 'La fecha del aporte'),
    amountCents: amount,
    note: String(body?.note || '').trim().slice(0, 200) || null,
  });
  return getAccount({ clientId, associateId });
}

async function accountBalanceForAssociate(db, clientId, associateId) {
  const account = await db.query(
    `SELECT id
     FROM associate_affiliation_accounts
     WHERE associate_id = $1 AND client_id = $2
     FOR UPDATE`,
    [associateId, clientId]
  );
  if (!account.rows[0]) return null;
  const balance = await balanceCents(db, clientId, account.rows[0].id);
  return { accountId: account.rows[0].id, balance };
}

function parsePercent(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!raw) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) httpError('El porcentaje de rebajo debe estar entre 0 y 100.', 400);
  const number = Number(raw);
  if (number < 0 || number > 100) httpError('El porcentaje de rebajo debe estar entre 0 y 100.', 400);
  if (number === 0) return null;
  return number;
}

async function planReceiptWithholding(db, { clientId, associateId, notAssociate, fruitTotalCents, percentValue }) {
  const percent = parsePercent(percentValue);
  if (notAssociate || percent == null) {
    return { percent: null, withholding: 0, balanceAfter: null, payable: null, accountId: null };
  }
  const account = await accountBalanceForAssociate(db, clientId, associateId);
  if (!account || account.balance <= 0) {
    return { percent: null, withholding: 0, balanceAfter: null, payable: null, accountId: null };
  }
  const basis = Math.round(percent * 100);
  const computed = Math.round((fruitTotalCents * basis) / 10000);
  const withholding = Math.min(computed, account.balance);
  if (withholding <= 0) {
    return { percent: null, withholding: 0, balanceAfter: null, payable: null, accountId: null };
  }
  return {
    percent,
    withholding,
    balanceAfter: account.balance - withholding,
    payable: fruitTotalCents - withholding,
    accountId: account.accountId,
  };
}

async function recordReceiptWithholding(db, { clientId, plan, receiptId }) {
  if (!plan?.accountId || !plan.withholding) return;
  await insertMovement(db, {
    clientId,
    accountId: plan.accountId,
    kind: 'rebajo',
    movementOn: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date()),
    amountCents: plan.withholding,
    percent: plan.percent.toFixed(2),
    receiptId,
  });
}

async function affiliationStatement({ clientId, associateId }) {
  if (!UUID_RE.test(String(associateId || ''))) httpError('El asociado no es válido.', 400);
  const header = await pool.query(
    `SELECT c.name AS organization_name,
            COALESCE(NULLIF(TRIM(a.full_name), ''), NULLIF(TRIM(a.legal_name), ''), 'Asociado') AS associate_name,
            NULLIF(btrim(a.associate_number), '') AS associate_number,
            COALESCE(a.national_id, a.legal_id) AS associate_id_number
     FROM associates a
     JOIN clients c ON c.id = a.client_id
     WHERE a.id = $1 AND a.client_id = $2`,
    [associateId, clientId]
  );
  if (!header.rows[0]) httpError('El asociado no existe.', 404);
  const account = await getAccount({ clientId, associateId });
  if (!account.account) httpError('Este asociado no tiene cuenta de afiliación.', 404);
  const statementDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
  return {
    ...header.rows[0],
    statement_date: statementDate,
    affiliated_on: account.account.affiliated_on,
    original_cents: cents(account.account.original_amount) || 0,
    balance_cents: cents(account.balance) || 0,
    movements: account.movements.map((movement) => ({
      movement_on: movement.movement_on,
      kind: movement.kind,
      percent: movement.percent,
      amount_cents: cents(movement.amount) || 0,
    })),
  };
}

async function affiliationStatementPdf({ clientId, associateId }) {
  const statement = await affiliationStatement({ clientId, associateId });
  const { buildAffiliationBalancePdf } = require('./affiliation-balance-pdf');
  const pdf = await buildAffiliationBalancePdf(statement);
  return { filename: 'saldos-afiliacion.pdf', pdf };
}

async function affiliationPreview({ clientId, associateId, notAssociate }) {
  if (notAssociate) return { has_account: false, balance: '0.00' };
  const account = await pool.query(
    `SELECT id
     FROM associate_affiliation_accounts
     WHERE associate_id = $1 AND client_id = $2`,
    [associateId, clientId]
  );
  if (!account.rows[0]) return { has_account: false, balance: '0.00' };
  const balance = await balanceCents(pool, clientId, account.rows[0].id);
  return { has_account: true, balance: fromCents(balance) };
}

module.exports = {
  listPeriods,
  createPeriod,
  updatePeriod,
  openAccount,
  getAccount,
  addPayment,
  planReceiptWithholding,
  recordReceiptWithholding,
  affiliationStatementPdf,
  affiliationPreview,
  cents,
  fromCents,
};
