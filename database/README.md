# Base de datos (PostgreSQL)

## Migraciones reproducibles

- Los archivos están en `database/migrations/` y se aplican **en orden léxico** (`*.sql`).
- El runner registra cada archivo ejecutado en `public.schema_migrations`.
- Ejecutar desde la raíz del monorepo (requiere haber ejecutado `npm install` en `./api` para `pg`):

```bash
set DATABASE_URL=postgres://...
node database/run-migrations.js
```

O con npm desde la raíz:

```bash
npm run db:migrate
```

## Modelo Empresa + Fincas operativas

Migración: `20260810120000_empresa_fincas_model.sql`

- **`farms`** → empresa (una activa por cliente): dueño, datos jurídicos, contacto, geo oficina opcional, `area_ha_manual` / autosuma.
- **`lots`** → fincas operativas: provincia, cantón, distrito obligatorios; índice único de nombre activo por `client_id`.
- **`plans.max_farms`** → siempre **1** (empresa); **`plans.max_lots_per_farm`** → máximo de fincas operativas.

Aplicar con `npm run db:migrate` antes de desplegar la API/PWA que asume este modelo.

## Licencias por organización

- Migración principal: `20260521170000_client_license_plans.sql` (columnas + Plan Demo `trial_days`).
- Si aplicaste una versión corta de esa migración: corre también `20260521181000_client_license_plans_reapply.sql` con `npm run db:migrate`.
- Para **deshacer** la migración 170000: `database/scripts/rollback_client_license_plans.sql` (manual), borra la fila en `schema_migrations` y vuelve a migrar.
- Planes inactivables: `20260522120000_plans_is_active.sql` (`plans.is_active`).
- Guía: `database/docs/LICENSE.md` · verificación: `node database/verify-migrations.js`.

## Historial antes del runner

Si ya aplicaste a mano `20260515150000_users_id_document_per_client.sql`, inserta el registro **una vez** antes de usar el runner, o deja que el archivo sea idempotentemente seguro (`IF NOT EXISTS` / `DROP IF EXISTS`). Si el SQL falla al repetirse, marca la fila:

```sql
INSERT INTO public.schema_migrations (filename)
VALUES ('20260515150000_users_id_document_per_client.sql')
ON CONFLICT DO NOTHING;
```

## Row Level Security (RLS)

1. **`20260718100000_app_tenant_session_function.sql`** define `public.app_current_tenant_id()` leyendo el GUC `app.tenant_id`.
2. **`20260718101000_rls_client_id_tables_dynamic.sql`** activa RLS en tablas públicas que tienen `client_id UUID`, excluyendo `sessions`, `users`, `clients`, `schema_migrations`.

Las tablas cuya columna `client_id` **no sea tipo UUID** no son incluidas automáticamente (necesitan políticas manuales o cambio de tipo antes de confiar en esta migración).

Los **superusuarios** ignoran RLS: el comportamiento actual de desarrollo típico (conexión `postgres`) no cambia.

Para aplicar políticas:

- Crear rol de aplicación **sin** SUPERUSER/BYPASSRLS.
- Dentro de **cada** transacción de negocio del tenant ejecutar:

  ```sql
  SELECT set_config('app.tenant_id', '<uuid-del-tenant>', true);
  ```

  El tercer parámetro `true` equivale a `SET LOCAL` (no contamina el pool de `pg`).
- Opcionalmente usar el helper `api/src/db/tenantTxn.js`:

  ```javascript
  const { withTenantTransaction } = require('./db/tenantTxn');
  await withTenantTransaction(clientId, (c) => c.query(`SELECT …`, [...]));
  ```

**Tablas especiales omitidas:**

- **`users`** / **`clients`**: requieren políticas distintas (superadmin, cambio de org); tratarlas en migración dedicada antes de usar un rol restrictivo global.

## Rol de aplicación + RLS en runtime (API)

1. Crear rol (una vez, como superuser):

   ```bash
   set MIGRATION_DATABASE_URL=postgres://postgres:...@localhost:5432/tu_db
   set PG_APP_PASSWORD=contraseña_larga_segura
   node database/setup-app-role.js
   ```

2. Aplicar migración de grants (si no corrió en `db:migrate`):

   ```bash
   npm run db:migrate
   ```

3. En **producción**, `api/.env` debe usar `DATABASE_URL` con `wardi_app` (no `postgres` superuser).

4. La API fija `app.tenant_id` automáticamente en cada request con organización activa (`requireEffectiveClient` → `bindTenantRlsContext`). Desactivar solo para depuración: `TENANT_RLS_REQUEST_SCOPE=0`.

5. Verificar:

   ```bash
   node database/verify-migrations.js
   ```

   Con `wardi_app` en `DATABASE_URL`, `is_superuser` debe ser **false** y RLS filtrará filas sin `client_id` coincidente.

### BCCR / SSRF (API)

Variables relevantes para `api/src/services/bccr-exchange.service.js`:

| Variable             | Rol |
|----------------------|-----|
| `BCCR_API_URL`       | Solo **HTTPS**. |
| `BCCR_ALLOWED_HOSTS` | Lista separada por comas **opcional**. Si falta: `apim.bccr.fi.cr` (y hosts legados SOAP). |
