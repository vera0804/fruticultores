#!/usr/bin/env node
/* eslint-disable no-console */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { pool } = require('../src/db');
const { withTenantTransaction } = require('../src/db/tenantTxn');
const farmsService = require('../src/services/farms.service');

async function main() {
  const planRes = await pool.query(
    `SELECT id FROM plans WHERE is_active = true ORDER BY name LIMIT 1`
  );
  if (!planRes.rows[0]) {
    console.log('SKIP e2e: no hay planes activos en la BD.');
    return;
  }
  const planId = planRes.rows[0].id;

  const ins = await pool.query(
    `INSERT INTO clients (name, plan_id, status)
     VALUES ($1, $2::uuid, 'active')
     RETURNING id, name`,
    [`_verify_empresa_${Date.now()}`, planId]
  );
  const client = ins.rows[0];
  console.log('Cliente de prueba creado:', client.name, client.id);

  try {
    const empresa = await withTenantTransaction(client.id, () =>
      farmsService.getEmpresa({ clientId: client.id })
    );
    console.log('OK getEmpresa:', empresa.id, empresa.name, `is_active=${empresa.is_active}`);

    const farms = await withTenantTransaction(client.id, async () =>
      pool.query(`SELECT id, name, is_active FROM farms WHERE client_id = $1`, [client.id])
    );
    console.log('Filas farms:', farms.rows.length, farms.rows);

    if (farms.rows.length !== 1 || !farms.rows[0].is_active) {
      throw new Error('Se esperaba exactamente 1 farm activa tras auto-provisión.');
    }
  } finally {
    await withTenantTransaction(client.id, async () => {
      await pool.query(`DELETE FROM farms WHERE client_id = $1`, [client.id]);
    });
    await pool.query(`DELETE FROM clients WHERE id = $1`, [client.id]);
    console.log('Cliente de prueba eliminado.');
  }
}

main()
  .catch((e) => {
    console.error('FAIL e2e:', e.message);
    if (e.code) console.error('PG code:', e.code);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
