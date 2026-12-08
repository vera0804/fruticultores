const { after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const bcrypt = require('bcrypt');
const { Client } = require('pg');
const app = require('../src/app');
const { basePool } = require('../src/db');

const PASSWORD = 'Prueba1!';
const EMAIL_A = 'rls-http-a@example.test';
const EMAIL_B = 'rls-http-b@example.test';

function request(port, { method, path, headers, body, cookies }) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
          ...(cookies ? { cookie: cookies } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let json = null;
          if (raw) {
            try {
              json = JSON.parse(raw);
            } catch {
              json = null;
            }
          }
          resolve({ status: res.statusCode, headers: res.headers, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function storeCookies(jar, headers) {
  const raw = headers['set-cookie'] || [];
  const lines = Array.isArray(raw) ? raw : [raw];
  for (const line of lines) {
    const pair = String(line).split(';')[0];
    const name = pair.slice(0, pair.indexOf('='));
    jar.set(name, pair);
  }
  return [...jar.values()].join('; ');
}

describe('login, CSRF y usuario de otra empresa', () => {
  let server;
  let port;
  let owner;
  const createdIds = [];

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (owner && createdIds.length) {
      await owner.query(`DELETE FROM sessions WHERE user_id = ANY($1::uuid[])`, [createdIds]);
      await owner.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [createdIds]);
    }
    if (owner) await owner.end();
    await basePool.end();
  });

  it('exige CSRF, inicia sesión y no entrega un usuario de otra empresa', async () => {
    assert.ok(process.env.MIGRATION_DATABASE_URL, 'Falta MIGRATION_DATABASE_URL');
    owner = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
    await owner.connect();
    const dbName = await owner.query('SELECT current_database() AS name');
    assert.equal(dbName.rows[0].name, 'fruticultores_llano_bonito');

    const role = await owner.query(
      `SELECT id FROM roles WHERE lower(trim(name)) = 'admin' LIMIT 1`
    );
    const accepted = await owner.query(
      `SELECT c.id
       FROM clients c
       WHERE EXISTS (
         SELECT 1 FROM app_contracts a
         WHERE a.client_id = c.id AND a.is_active = true AND a.version = '1.0'
       )
       ORDER BY c.created_at
       LIMIT 1`
    );
    const other = await owner.query(
      `SELECT id FROM clients WHERE id <> $1::uuid LIMIT 1`,
      [accepted.rows[0]?.id || null]
    );
    assert.ok(role.rows[0], 'No hay rol administrador.');
    assert.ok(accepted.rows[0], 'No hay una empresa con los términos aceptados.');
    assert.ok(other.rows[0], 'Hace falta una segunda empresa para la prueba.');

    await owner.query(
      `DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = ANY($1::text[]))`,
      [[EMAIL_A, EMAIL_B]]
    );
    await owner.query(`DELETE FROM users WHERE email = ANY($1::text[])`, [[EMAIL_A, EMAIL_B]]);

    const hash = await bcrypt.hash(PASSWORD, 12);
    const inserted = await owner.query(
      `INSERT INTO users (
         first_name, last_name_1, email, id_type, id_number, password_hash, role_id, client_id, is_active
       )
       VALUES
         ('Prueba', 'Aislamiento', $1, 'nacional', $2, $3, $4, $5, true),
         ('Prueba', 'Ajena', $6, 'nacional', $7, $3, $4, $8, true)
       RETURNING id, email`,
      [
        EMAIL_A,
        `RLS${Date.now()}A`,
        hash,
        role.rows[0].id,
        accepted.rows[0].id,
        EMAIL_B,
        `RLS${Date.now()}B`,
        other.rows[0].id,
      ]
    );
    createdIds.push(...inserted.rows.map((row) => row.id));
    const otherUserId = inserted.rows.find((row) => row.email === EMAIL_B).id;

    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    port = server.address().port;

    const missing = await request(port, {
      method: 'POST',
      path: '/api/auth/login',
      body: { email: EMAIL_A, password: PASSWORD },
    });
    assert.equal(missing.status, 403);
    assert.equal(missing.json?.message, 'CSRF inválido.');

    const jar = new Map();
    const csrf = await request(port, { method: 'GET', path: '/api/auth/csrf' });
    const cookies = storeCookies(jar, csrf.headers);
    assert.equal(csrf.status, 200);
    assert.ok(csrf.json?.csrfToken);

    const bad = await request(port, {
      method: 'POST',
      path: '/api/auth/login',
      cookies,
      headers: { 'x-csrf-token': csrf.json.csrfToken },
      body: { email: EMAIL_A, password: 'ClaveMal1!' },
    });
    assert.equal(bad.status, 401);

    const logged = await request(port, {
      method: 'POST',
      path: '/api/auth/login',
      cookies,
      headers: { 'x-csrf-token': csrf.json.csrfToken },
      body: { email: EMAIL_A, password: PASSWORD },
    });
    assert.equal(logged.status, 200);
    const sessionCookies = storeCookies(jar, logged.headers);

    const list = await request(port, {
      method: 'GET',
      path: '/api/tenant-users',
      cookies: sessionCookies,
    });
    assert.equal(list.status, 200);
    const ids = (list.json || []).map((row) => row.id);
    assert.equal(ids.includes(otherUserId), false);

    const denied = await request(port, {
      method: 'PATCH',
      path: `/api/tenant-users/${otherUserId}`,
      cookies: sessionCookies,
      headers: { 'x-csrf-token': csrf.json.csrfToken },
      body: {},
    });
    assert.equal(denied.status, 404);
  });
});
