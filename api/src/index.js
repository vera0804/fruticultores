const app = require('./app');
const { port } = require('./config');
const platformPool = require('./db/platformPool');
const { startLicenseExpiryCron } = require('./jobs/license-expiry.cron');
const { startFeRetryCron } = require('./jobs/fe-retry.cron');

app.listen(port, async () => {
  const publicDir = require('path').join(__dirname, '..', 'public');
  const hasPwa = require('fs').existsSync(publicDir);
  console.log(
    `Wardi escuchando en puerto ${port}${hasPwa ? ' (API + PWA en api/public)' : ' (solo API)'}`
  );
  try {
    const db = await platformPool.query(
      `SELECT current_database() AS db,
              (SELECT count(*)::int FROM clients) AS clients,
              (SELECT count(*)::int FROM sessions) AS sessions`
    );
    const row = db.rows[0];
    console.log(
      `[db] Conectado a "${row.db}" — clientes: ${row.clients}, sesiones: ${row.sessions}`
    );
  } catch (e) {
    console.error('[db] No se pudo verificar la conexión PostgreSQL', e.message);
  }
  startLicenseExpiryCron();
  startFeRetryCron();
});
