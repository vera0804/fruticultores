#!/usr/bin/env node
/* eslint-disable no-console */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { Pool } = require('pg');

async function probe(label, url) {
  const pool = new Pool({ connectionString: url });
  try {
    const who = await pool.query(
      `SELECT current_database() AS db, current_user AS db_user, inet_server_addr()::text AS host`
    );
    const clients = await pool.query(
      `SELECT id, name, status, created_at::date AS created FROM clients ORDER BY name`
    );
    console.log(`\n=== ${label} ===`);
    console.log('URL (oculta pwd):', url.replace(/:[^:@]+@/, ':***@'));
    console.log('Conectado a:', who.rows[0]);
    console.log(`Clientes: ${clients.rows.length}`);
    for (const r of clients.rows) {
      console.log(`  - ${r.name} (${r.status}) ${r.id}`);
    }
  } finally {
    await pool.end();
  }
}

async function main() {
  const dbs = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const list = await dbs.query(
      `SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname`
    );
    console.log('Bases PostgreSQL en este servidor:');
    console.log(' ', list.rows.map((r) => r.datname).join(', '));
  } finally {
    await dbs.end();
  }

  await probe('DATABASE_URL (API)', process.env.DATABASE_URL);
  if (process.env.MIGRATION_DATABASE_URL && process.env.MIGRATION_DATABASE_URL !== process.env.DATABASE_URL) {
    await probe('MIGRATION_DATABASE_URL', process.env.MIGRATION_DATABASE_URL);
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
