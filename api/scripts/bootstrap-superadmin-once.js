#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Crea el primer superadmin en la BD configurada en api/.env.
 * Uso:
 *   node scripts/bootstrap-superadmin-once.js --email x@y.com --password '...' --first-name Vera --last-name-1 Valverde --last-name-2 Navarro
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const bcrypt = require('bcrypt');
const { Pool } = require('pg');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : null;
}

async function main() {
  const email = String(arg('email') || '').trim().toLowerCase();
  const password = arg('password');
  const firstName = String(arg('first-name') || '').trim();
  const lastName1 = String(arg('last-name-1') || '').trim();
  const lastName2 = arg('last-name-2');
  const lastName2Trim = lastName2 != null && String(lastName2).trim() ? String(lastName2).trim() : null;

  if (!email || !password || !firstName || !lastName1) {
    console.error(
      'Uso: node scripts/bootstrap-superadmin-once.js --email ... --password ... --first-name ... --last-name-1 ... [--last-name-2 ...]'
    );
    process.exitCode = 1;
    return;
  }

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const db = await pool.query(`SELECT current_database() AS db`);
    console.log('BD:', db.rows[0].db);

    const exists = await pool.query(
      `SELECT u.id FROM users u WHERE lower(trim(u.email)) = $1 LIMIT 1`,
      [email]
    );
    if (exists.rows.length) {
      console.error('Ya existe un usuario con ese correo.');
      process.exitCode = 1;
      return;
    }

    const role = await pool.query(
      `SELECT id FROM roles WHERE lower(trim(name)) = 'superadmin' LIMIT 1`
    );
    if (!role.rows[0]) {
      console.error('No existe el rol superadmin. Ejecute migraciones primero.');
      process.exitCode = 1;
      return;
    }

    let clientId = null;
    const clients = await pool.query(
      `SELECT id FROM clients ORDER BY created_at ASC LIMIT 1`
    );
    if (clients.rows[0]) {
      clientId = clients.rows[0].id;
    } else {
      const plan = await pool.query(
        `SELECT id FROM plans WHERE is_active = true ORDER BY name ASC LIMIT 1`
      );
      if (!plan.rows[0]) {
        console.error('No hay planes activos para crear la organización plataforma.');
        process.exitCode = 1;
        return;
      }
      const ins = await pool.query(
        `INSERT INTO clients (name, plan_id, status)
         VALUES ('Plataforma Wardi', $1::uuid, 'active')
         RETURNING id`,
        [plan.rows[0].id]
      );
      clientId = ins.rows[0].id;
      console.log('Organización plataforma creada:', clientId);
    }

    const hash = await bcrypt.hash(password, 12);
    const idNumber = `SA-${Date.now()}`;
    const insUser = await pool.query(
      `INSERT INTO users (
         is_active, first_name, last_name_1, last_name_2, email,
         phone_1, phone_2, id_type, id_number, password_hash,
         client_id, role_id, failed_attempts
       )
       VALUES (true, $1, $2, $3, $4, NULL, NULL, 'extranjero'::id_type, $5, $6, $7::uuid, $8::uuid, 0)
       RETURNING id, email, first_name, last_name_1, last_name_2`,
      [firstName, lastName1, lastName2Trim, email, idNumber, hash, clientId, role.rows[0].id]
    );
    console.log('Superadmin creado:', insUser.rows[0]);
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e.message || e);
  process.exitCode = 1;
});
