# 500 al suspender organización (`clients.updated_at` inexistente)

| Campo | Valor |
|-------|--------|
| **Fecha** | 2026-06-12 |
| **Área** | API superadmin |
| **Severidad** | media |
| **Estado** | resuelto |

## Síntomas

- `POST /api/superadmin/clients/:id/status` con `{ "status": "suspended" }` → **500**.
- Mensaje PostgreSQL:

```text
no existe la columna «updated_at» en la relación «clients»
code: 42703
```

## Causa raíz

`setClientStatus` (y otros `UPDATE clients`) asumían la columna `updated_at`, que **no existe** en el esquema actual de `public.clients`. No se requirió migración: el error era solo en el SQL de aplicación.

## Diagnóstico

```bash
cd api
node -e "
require('dotenv').config();
const s = require('./src/services/superadmin.service');
s.setClientStatus('UUID-DEL-CLIENTE', 'suspended').then(console.log).catch(e => console.error(e.message));
"
```

## Solución

Quitar `updated_at = NOW()` de los `UPDATE clients` en:

- `api/src/services/superadmin.service.js` — `setClientStatus`, `updateClientName`, `renewClientLicense`
- `api/src/services/client-license.service.js` — cron `license_expired`

La suspensión sigue revocando sesiones vía `clientLicenseService.revokeAllSessionsForClient(clientId)`.

## Verificación

- [ ] Suspender organización desde detalle superadmin → 200, `status: suspended`.
- [ ] Reactivar con `{ "status": "active" }` → 200.
- [ ] Usuarios del tenant no pueden mantener sesión activa tras suspender (sesiones revocadas).

## Prevención / notas

- Antes de usar `updated_at` en un `UPDATE`, comprobar columnas reales (`information_schema.columns` o migraciones).
- Si en el futuro se añade `updated_at` a `clients`, centralizar timestamps en un solo lugar o migración explícita.
