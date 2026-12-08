#!/usr/bin/env node
/* eslint-disable no-console */
const path = require('path');
const apiRoot = path.join(__dirname, '..', 'api');
require(path.join(apiRoot, 'node_modules', 'dotenv')).config({
  path: path.join(apiRoot, '.env'),
});
const { pool } = require(path.join(apiRoot, 'src', 'db'));
const { withTenantTransaction } = require(path.join(apiRoot, 'src', 'db', 'tenantTxn'));
const farmsService = require(path.join(apiRoot, 'src', 'services', 'farms.service'));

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

    const farms = await pool.query(
      `SELECT id, name, is_active FROM farms WHERE client_id = $1`,
      [client.id]
    );
    console.log('Filas farms:', farms.rows.length, farms.rows);
  } finally {
    await pool.query(`DELETE FROM farms WHERE client_id = $1`, [client.id]);
    await pool.query(`DELETE FROM clients WHERE id = $1`, [client.id]);
    console.log('Cliente de prueba eliminado.');
  }
}

main()
  .catch((e) => {
    console.error('FAIL e2e:', e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
