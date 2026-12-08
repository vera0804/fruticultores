# Wardi Aguacate

Monorepo de gestión operativa para cultivo de aguacate: **PWA React** + **API Express** + **PostgreSQL**. En producción un solo proceso sirve la API y los estáticos de la PWA (`api/public`).

## Estructura

```text
wardi_aguacate_app/
├── api/          # Express 5, servicios, rutas
├── pwa/          # React 19 + Vite + PWA offline
├── database/     # Esquema, migraciones SQL, scripts de rol/RLS
├── docs/         # Documentación (checklists, incidencias resueltas)
└── scripts/      # copy-pwa.js (build unificado)
```

Documentación: [docs/README.md](docs/README.md) · Errores y correcciones: [docs/incidents/](docs/incidents/)

## Modelo de datos (Empresa + Fincas operativas)

| Capa UI        | Tabla BD   | Reglas |
|----------------|------------|--------|
| **Empresa**    | `farms`    | Una empresa activa por organización (`max_farms = 1` en plan). Ficha legal, contacto, geo de oficina opcional, área manual o autosuma desde fincas. |
| **Fincas**     | `lots`     | Varias fincas operativas por cliente. Geo CR obligatoria (provincia, cantón, distrito). Operaciones solo por `lot_id`. |
| Histórico      | `cost_scope = farm` | Solo lectura en listados; la API no crea registros nuevos con alcance empresa. |

Migración principal: `database/migrations/20260810120000_empresa_fincas_model.sql`  
Detalle de BD: [database/README.md](database/README.md)

## Desarrollo local

```bash
# Dependencias
npm run install:all

# Terminal 1 — API (puerto 3000 por defecto)
cp api/.env.example api/.env   # ajustar DATABASE_URL
npm run dev:api

# Terminal 2 — PWA (Vite, proxy a /api)
npm run dev:pwa
```

Variables: ver `api/.env.example`.

## Build de producción

```bash
npm run build
npm start
```

`npm run build` compila la PWA, copia `pwa/dist` → `api/public` y deja listo `npm start` (solo API).

## Despliegue

### VPS con Docker + Nginx Proxy Manager

Ver [docs/deployment-docker-vps.md](docs/deployment-docker-vps.md) (redes Docker, `docker-compose.yml`, restauración de BD y errores frecuentes 502/28P01).

### Railway u otro PaaS

1. **PostgreSQL** provisionado; guardar `DATABASE_URL`.
2. **Migraciones** (con URL de superuser o rol con DDL):
   ```bash
   set DATABASE_URL=postgres://...
   npm run db:migrate
   npm run db:verify
   ```
3. **Rol de aplicación + RLS** (recomendado en producción):
   ```bash
   set MIGRATION_DATABASE_URL=postgres://postgres:...
   set PG_APP_PASSWORD=...
   npm run db:setup-role
   npm run db:migrate
   ```
   Luego `DATABASE_URL` con usuario `wardi_app` (ver `database/README.md`).
4. **Variables en el servicio Node:**
   - `NODE_ENV=production`
   - `DATABASE_URL` (rol `wardi_app`)
   - `TRUST_PROXY=1`
   - `FRONTEND_URL` y `CORS_ORIGIN` = URL pública del app
   - `RESEND_API_KEY`, `MAIL_FROM` (correo)
   - Secretos BCCR si usa tipo de cambio
5. **Comando de build / start:**
   - Build: `npm run build`
   - Start: `npm start`
6. **Superadmin:** crear usuario inicial según su procedimiento; planes con `max_farms = 1` y límite de fincas operativas en `max_lots_per_farm`.

No commitear `.env` ni credenciales.

## Verificación post-despliegue (QA)

Ejecutar con una organización de prueba tras migrar y desplegar:

### Empresa y fincas
- [ ] Menú muestra **Empresa** (ficha única) y **Fincas** (CRUD).
- [ ] No se puede crear una segunda empresa; área empresa se recalcula al cambiar fincas.
- [ ] Alta de finca exige provincia, cantón y distrito.

### Operaciones (solo finca operativa)
- [ ] Labores, aplicaciones, producción, gastos por finca y cronograma: selector directo de finca; sin `cost_scope` ni selector empresa→finca en altas.
- [ ] Gasto general: sin elegir empresa; la API asigna la empresa canónica.
- [ ] Edición de registros históricos `cost_scope=farm` sigue visible (solo lectura de alcance).

### Estadísticas y planes
- [ ] Estadísticas: filtro por **finca operativa** (`lot_id`); `farm_id` en query devuelve 400.
- [ ] Superadmin → Planes: texto “1 empresa · N fincas operativas”; no se puede `max_farms > 1`.

### Offline (PWA)
- [ ] Cola offline de fincas y operaciones no envía `farm_id` en mutaciones.

### Smoke opcional (requiere BD + API levantada)
```bash
npm run smoke:precheck-auth
npm run smoke:multitenant
```

## CI

GitHub Actions (`.github/workflows/ci.yml`): `npm ci` + audit en `api` y `pwa`; build de la PWA en PR/push a `main`.

## Referencias

- Licencias y planes: `database/docs/LICENSE.md`
- Multitenant / RLS: `docs/multi-tenant-hardening-checklist.md`
- Esquema de referencia: `database/wardi_aguacate.sql`
