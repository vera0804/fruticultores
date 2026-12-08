#!/usr/bin/env node
/* eslint-disable no-console */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { pool } = require('../src/db');
const { withTenantTransaction } = require('../src/db/tenantTxn');

(async () => {
  const c = await pool.query(
    `SELECT id, name FROM clients WHERE name LIKE '_verify_empresa_%'`
  );
  for (const r of c.rows) {
    await withTenantTransaction(r.id, async () => {
      await pool.query(`DELETE FROM farms WHERE client_id = $1`, [r.id]);
    });
    await pool.query(`DELETE FROM clients WHERE id = $1`, [r.id]);
    console.log('cleaned', r.name);
  }
  if (!c.rows.length) console.log('nothing to clean');
  await pool.end();
})();
