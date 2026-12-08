# 500 al crear organización (RLS en `farms`)

| Campo | Valor |
|-------|--------|
| **Fecha** | 2026-06-12 |
| **Área** | API superadmin |
| **Severidad** | alta |
| **Estado** | resuelto |

## Síntomas

- `POST /api/superadmin/clients` → **500 Internal Server Error**.
- En logs de PostgreSQL / Node:

```text
el nuevo registro viola la política de seguridad de registros para la tabla «farms»
code: 42501
```

## Causa raíz

La API usa el rol `wardi_app` con **RLS** en tablas con `client_id` (incluida `farms`). Al crear una organización, el servicio insertaba en `clients` y `users` dentro de una transacción, pero el `INSERT` en `farms` **no fijaba** `app.tenant_id` en esa misma transacción, por lo que RLS bloqueaba la fila nueva.

## Diagnóstico

Reproducir con el servicio directamente:

```bash
cd api
node scripts/repro-create-client.js   # script temporal de depuración; ya no está en el repo
```

O revisar el stack apuntando a `superadmin.service.js` → `INSERT INTO farms`.

## Solución

En `api/src/services/superadmin.service.js`, dentro de `createClientWithAdmin`, **antes** del `INSERT` en `farms`:

```sql
SELECT set_config('app.tenant_id', '<id-del-cliente-nuevo>', true)
```

(`true` = `SET LOCAL`, válido solo en la transacción actual.)

## Verificación

- [ ] Crear organización desde `/superadmin/clients` sin 500.
- [ ] Existe fila en `farms` para el nuevo `client_id`.
- [ ] `node scripts/db-whoami.js` refleja el nuevo cliente si se creó en esa BD.

## Prevención / notas

- Cualquier escritura RLS en `farms`, `lots`, etc. desde rutas **sin** tenant de request (p. ej. superadmin) debe usar `set_config('app.tenant_id', ...)` en la misma transacción o rol con bypass (no usado en producción).
- Ver también `api/src/db/tenantTxn.js` y `database/README.md` (RLS).
