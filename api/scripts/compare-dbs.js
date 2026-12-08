#!/usr/bin/env node
/* eslint-disable no-console */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { Pool } = require('pg');

async function stats(dbName) {
  const url = process.env.DATABASE_URL.replace(/\/[^/]+$/, `/${dbName}`);
  const pool = new Pool({ connectionString: url });
  try {
    const r = await pool.query(
      `SELECT current_database() AS db,
              (SELECT count(*)::int FROM clients) AS clients,
              (SELECT count(*)::int FROM users) AS users,
              (SELECT count(*)::int FROM sessions) AS sessions`
    );
    const sa = await pool.query(
      `SELECT u.email FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE lower(trim(r.name)) = 'superadmin' LIMIT 3`
    );
    return { ...r.rows[0], superadmins: sa.rows.map((x) => x.email) };
  } finally {
    await pool.end();
  }
}

async function main() {
  console.log('process.env.DATABASE_URL (shell):', process.env.DATABASE_URL?.replace(/:[^:@]+@/, ':***@') || '(no definida)');
  for (const db of ['wardi_aguacate', 'wardi_cafe']) {
    console.log(`\n${db}:`, await stats(db));
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
