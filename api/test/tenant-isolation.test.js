const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { Client } = require('pg');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const TABLES = ['fruit_lots', 'fruit_pick_lists', 'workers', 'association_expenses'];
const OTHER_TENANT = '00000000-0000-4000-8000-000000000099';

function appClient() {
  return new Client({ connectionString: process.env.DATABASE_URL });
}

function ownerClient() {
  return new Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
}

async function setTenant(client, tenantId) {
  await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId || '']);
}

async function countRows(client, table, id) {
  if (id) {
    const res = await client.query(
      `SELECT COUNT(*)::int AS n FROM ${table} WHERE id = $1::uuid`,
      [id]
    );
    return res.rows[0].n;
  }
  const res = await client.query(`SELECT COUNT(*)::int AS n FROM ${table}`);
  return res.rows[0].n;
}

describe('aislamiento entre empresas', () => {
  it('la API no entra como superusuario y no ve datos de otra empresa', async () => {
    assert.ok(process.env.DATABASE_URL, 'Falta DATABASE_URL');
    assert.ok(process.env.MIGRATION_DATABASE_URL, 'Falta MIGRATION_DATABASE_URL');

    const app = appClient();
    const owner = ownerClient();
    await app.connect();
    await owner.connect();
    try {
      const who = await app.query(
        `SELECT current_user AS user_name,
                current_database() AS db_name,
                rolsuper,
                rolbypassrls
         FROM pg_roles
         WHERE rolname = current_user`
      );
      const session = who.rows[0];
      assert.equal(session.db_name, 'fruticultores_llano_bonito');
      assert.equal(session.rolsuper, false);
      assert.equal(session.rolbypassrls, false);
      assert.notEqual(session.user_name, 'postgres');

      const ownerDb = await owner.query('SELECT current_database() AS db_name');
      assert.equal(ownerDb.rows[0].db_name, session.db_name);

      const forced = await app.query(
        `SELECT c.relname, c.relforcerowsecurity
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])`,
        [TABLES]
      );
      assert.equal(forced.rows.length, TABLES.length);
      for (const row of forced.rows) {
        assert.equal(row.relforcerowsecurity, true, row.relname);
      }

      await app.query('BEGIN');
      try {
        await setTenant(app, '');
        for (const table of TABLES) {
          assert.equal(await countRows(app, table), 0, table);
        }
        assert.equal(await countRows(app, 'users'), 0);
        assert.equal(await countRows(app, 'sessions'), 0);
        assert.equal(await countRows(app, 'clients'), 0);

        for (const table of TABLES) {
          const owned = await owner.query(
            `SELECT id::text AS id, client_id::text AS client_id FROM ${table}`
          );
          const byClient = new Map();
          for (const row of owned.rows) {
            byClient.set(row.client_id, (byClient.get(row.client_id) || 0) + 1);
          }
          let seen = 0;
          for (const [clientId, expected] of byClient) {
            await setTenant(app, clientId);
            const visible = await countRows(app, table);
            assert.equal(visible, expected, table);
            seen += visible;
          }
          assert.equal(seen, owned.rows.length, table);

          if (owned.rows.length) {
            const sample = owned.rows[0];
            const other = [...byClient.keys()].find((id) => id !== sample.client_id) || OTHER_TENANT;
            await setTenant(app, other);
            assert.equal(await countRows(app, table, sample.id), 0, table);
            await setTenant(app, sample.client_id);
            assert.equal(await countRows(app, table, sample.id), 1, table);
          }
        }

        const userRows = await owner.query(
          `SELECT id::text AS id, client_id::text AS client_id FROM users`
        );
        const usersByClient = new Map();
        for (const row of userRows.rows) {
          if (!row.client_id) continue;
          usersByClient.set(row.client_id, (usersByClient.get(row.client_id) || 0) + 1);
        }
        let seenUsers = 0;
        for (const [clientId, expected] of usersByClient) {
          await setTenant(app, clientId);
          const visible = await countRows(app, 'users');
          assert.equal(visible, expected, 'users');
          seenUsers += visible;
          assert.equal(await countRows(app, 'clients', clientId), 1, 'clients');
        }
        assert.equal(seenUsers, userRows.rows.filter((row) => row.client_id).length);
        const sampleUser = userRows.rows.find((row) => row.client_id);
        if (sampleUser) {
          const other = [...usersByClient.keys()].find((id) => id !== sampleUser.client_id) || OTHER_TENANT;
          await setTenant(app, other);
          assert.equal(await countRows(app, 'users', sampleUser.id), 0, 'users');
        }
      } finally {
        await app.query('ROLLBACK');
      }
    } finally {
      await app.end();
      await owner.end();
    }
  });
});
