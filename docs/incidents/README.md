# Incidencias y correcciones

Registro de **problemas reales** (errores 4xx/5xx, datos incorrectos, confusión de entorno) con:

- síntomas visibles para el usuario o en logs;
- causa raíz;
- solución aplicada (código, configuración o procedimiento);
- cómo verificar que quedó resuelto.

## Convención de nombres

```text
YYYY-MM-DD-descripcion-corta-en-kebab-case.md
```

Ejemplo: `2026-06-12-crear-organizacion-rls-farms.md`

## Plantilla

Al documentar un incidente nuevo, copie [\_template.md](./_template.md).

## Índice

| Fecha | Título | Área |
|-------|--------|------|
| 2026-06-12 | [Datos fantasma: API conectada a otra BD](./2026-06-12-bd-incorrecta-clientes-fantasma.md) | Entorno / PostgreSQL |
| 2026-06-12 | [500 al crear organización (RLS en `farms`)](./2026-06-12-crear-organizacion-rls-farms.md) | API superadmin |
| 2026-06-12 | [500 al suspender organización (`clients.updated_at`)](./2026-06-12-suspender-organizacion-sin-updated-at.md) | API superadmin |
| 2026-06-15 | [502 red Docker + 500 auth Postgres en VPS](./2026-06-15-docker-red-502-postgres-auth.md) | Despliegue / Docker |

## Scripts útiles (diagnóstico)

Desde `api/`:

```bash
node scripts/db-whoami.js      # BD conectada y conteo de clientes
node scripts/find-orgs.js      # busca organizaciones en todas las BD del servidor
node scripts/compare-dbs.js  # compara wardi_aguacate vs wardi_cafe (u otras)
```

Al arrancar el API, la consola muestra:

```text
[db] Conectado a "wardi_aguacate" — clientes: N, sesiones: M
```
