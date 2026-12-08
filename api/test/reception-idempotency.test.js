const { after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const receptionService = require('../src/services/fruit-reception.service');
const { basePool } = require('../src/db');

function costaRicaStamp(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Costa_Rica',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || '';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`;
}

function bodyFor(fixture, requestId, stamp) {
  const body = {
    client_request_id: requestId,
    fruit_type_id: fixture.fruit_type_id,
    associate_id: fixture.associate_id,
    responsible_worker_id: fixture.worker_id,
    received_at: stamp,
    box_count: 1,
  };
  if (fixture.storage_mode === 'calibers' || fixture.storage_mode === 'kilos') body.gross_kg = '20.00';
  if (fixture.storage_mode === 'units') body.quantity = '3';
  return body;
}

describe('recepción con identificador local', () => {
  let owner;
  const requestIds = [];

  after(async () => {
    if (owner && requestIds.length) {
      await owner.query(
        `DELETE FROM fruit_lots WHERE client_request_id = ANY($1::uuid[])`,
        [requestIds]
      );
    }
    if (owner) await owner.end();
    await basePool.end();
  });

  it('repite el alta y devuelve el mismo lote', async (t) => {
    assert.ok(process.env.MIGRATION_DATABASE_URL, 'Falta MIGRATION_DATABASE_URL');
    owner = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
    await owner.connect();
    const dbName = await owner.query('SELECT current_database() AS name');
    assert.equal(dbName.rows[0].name, 'fruticultores_llano_bonito');

    const fixture = await owner.query(
      `SELECT c.id::text AS client_id,
              t.id::text AS fruit_type_id,
              t.storage_mode,
              a.id::text AS associate_id,
              w.id::text AS worker_id
       FROM clients c
       JOIN fruit_types t ON t.client_id = c.id AND t.is_active = true
       JOIN associates a ON a.client_id = c.id AND a.is_active = true
       JOIN workers w ON w.client_id = c.id AND w.is_active = true
       JOIN worker_job_positions wp ON wp.worker_id = w.id AND wp.client_id = w.client_id
       JOIN job_positions p ON p.id = wp.job_position_id
       WHERE lower(btrim(p.name)) = 'recepción de fruta'
       LIMIT 1`
    );
    if (!fixture.rows[0]) {
      t.skip('No hay fruta, asociado y responsable de recepción para la prueba.');
      return;
    }
    const row = fixture.rows[0];
    const stamp = costaRicaStamp(new Date(Date.now() - 2 * 60 * 1000));
    const requestId = randomUUID();
    requestIds.push(requestId);
    const body = bodyFor(row, requestId, stamp);

    const first = await receptionService.createReception({
      clientId: row.client_id,
      userId: null,
      body,
    });
    const second = await receptionService.createReception({
      clientId: row.client_id,
      userId: null,
      body,
    });
    assert.equal(second.id, first.id);
    assert.notEqual(String(first.lot_number || '').startsWith('TMP'), true);

    const otherId = randomUUID();
    requestIds.push(otherId);
    const other = await receptionService.createReception({
      clientId: row.client_id,
      userId: null,
      body: bodyFor(row, otherId, stamp),
    });
    assert.notEqual(other.id, first.id);

    const count = await owner.query(
      `SELECT COUNT(*)::int AS total
       FROM fruit_lots
       WHERE client_request_id = $1`,
      [requestId]
    );
    assert.equal(count.rows[0].total, 1);

    await assert.rejects(
      () => receptionService.createReception({
        clientId: row.client_id,
        userId: null,
        body: { ...body, client_request_id: 'no-es-uuid' },
      }),
      (error) => error.status === 400
    );
  });
});
