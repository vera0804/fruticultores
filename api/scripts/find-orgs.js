#!/usr/bin/env node
/* eslint-disable no-console */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { Pool } = require('pg');

const NAMES = ['Ricardo', 'Prueba', 'Concurrency Test Client'];

async function main() {
  const admin = new Pool({ connectionString: process.env.DATABASE_URL });
  const dbs = await admin.query(
    `SELECT datname FROM pg_database WHERE datistemplate = false AND datname NOT IN ('postgres') ORDER BY datname`
  );
  await admin.end();

  for (const { datname } of dbs.rows) {
    const url = process.env.DATABASE_URL.replace(/\/[^/]+$/, `/${datname}`);
    const pool = new Pool({ connectionString: url });
    try {
      const hasClients = await pool.query(
        `SELECT to_regclass('public.clients') IS NOT NULL AS ok`
      );
      if (!hasClients.rows[0]?.ok) continue;

      const all = await pool.query(`SELECT name FROM clients ORDER BY name`);
      const hits = all.rows.filter((r) =>
        NAMES.some((n) => String(r.name).toLowerCase().includes(n.toLowerCase()))
      );
      if (all.rows.length > 0) {
        console.log(`\n${datname}: ${all.rows.length} cliente(s)`);
        for (const r of all.rows) console.log(`  - ${r.name}`);
      }
      if (hits.length) console.log(`  ^^^ coincide con nombres de tu pantalla`);
    } catch (e) {
      console.log(`${datname}: (sin acceso o sin tabla clients) ${e.code || e.message}`);
    } finally {
      await pool.end();
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
