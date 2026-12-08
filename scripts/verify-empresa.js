#!/usr/bin/env node
/* eslint-disable no-console */
const path = require('path');
const apiRoot = path.join(__dirname, '..', 'api');
require(path.join(apiRoot, 'node_modules', 'dotenv')).config({
  path: path.join(apiRoot, '.env'),
});
const { pool } = require(path.join(apiRoot, 'src', 'db'));
const { ensureCanonicalEmpresaForClient } = require(path.join(
  apiRoot,
  'src',
  'services',
  'tenant-farm.service'
));
const farmsService = require(path.join(apiRoot, 'src', 'services', 'farms.service'));

async function main() {
  const missing = await pool.query(`
    SELECT c.id, c.name
    FROM clients c
    WHERE NOT EXISTS (
      SELECT 1 FROM farms f WHERE f.client_id = c.id AND f.is_active = true
    )
    ORDER BY c.name
  `);
  console.log('Clientes sin empresa activa:', missing.rows.length);
  for (const r of missing.rows) {
    console.log(`  - ${r.name} (${r.id})`);
  }

  const target = missing.rows[0];
  if (target) {
    console.log(`\nAuto-provisión de prueba: ${target.name}`);
    const farm = await ensureCanonicalEmpresaForClient({ clientId: target.id, userId: null });
    console.log(`  farm id=${farm.id} name=${farm.name}`);

    const empresa = await farmsService.getEmpresa({ clientId: target.id });
    console.log(`  getEmpresa OK: ${empresa.name} (area_ha_manual=${empresa.area_ha_manual})`);
  } else {
    const sample = await pool.query(
      `SELECT f.client_id, f.id, f.name FROM farms f WHERE f.is_active = true LIMIT 1`
    );
    if (sample.rows[0]) {
      const empresa = await farmsService.getEmpresa({ clientId: sample.rows[0].client_id });
      console.log(`\ngetEmpresa OK (org existente): ${empresa.name}`);
    } else {
      console.log('\nNo hay clientes ni farms en la BD.');
    }
  }

  const stillMissing = await pool.query(`
    SELECT COUNT(*)::int AS n
    FROM clients c
    WHERE NOT EXISTS (
      SELECT 1 FROM farms f WHERE f.client_id = c.id AND f.is_active = true
    )
  `);
  console.log('\nClientes sin empresa activa (después):', stillMissing.rows[0].n);
}

main()
  .catch((e) => {
    console.error('ERROR:', e.message);
    if (e.code) console.error('PG code:', e.code);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
