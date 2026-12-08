# 502 Bad Gateway (red Docker) y 500 por autenticación Postgres (28P01)

| Campo | Valor |
|-------|--------|
| **Fecha** | 2026-06-15 |
| **Área** | Despliegue / Docker / PostgreSQL |
| **Severidad** | alta |
| **Estado** | resuelto |

## Síntomas

### Parte 1 — Red Docker / NPM

- Al acceder a `https://aguacate.wardiagricola.com/api/auth/login` (u otros endpoints), el cliente recibía **502 Bad Gateway** (respuesta de openresty / Nginx Proxy Manager).

### Parte 2 — Credenciales Postgres

- Tras corregir la red, las solicitudes llegaban a la API pero fallaban con **500 Internal Server Error**.
- Logs de `aguacate-api`:

```text
FATAL: password authentication failed for user "postgres" (code: '28P01')
```

## Causa raíz

### Red Docker

La API y la base de datos estaban en la red interna `aguacate-net`, pero **Nginx Proxy Manager** corre en otra red (`nginx-proxy-manager_default`). Al levantar `aguacate-api` solo en `aguacate-net`, NPM quedó aislado y no pudo reenviar tráfico al backend.

### Credenciales Postgres

PostgreSQL en Docker aplica `POSTGRES_PASSWORD` únicamente en la **primera** inicialización del volumen `postgres_data`. Se había cambiado `DATABASE_URL` en Compose a la contraseña de ejemplo que entonces traía la guía, pero el volumen existente seguía exigiendo la contraseña anterior. La API intentaba autenticarse con la nueva clave; Postgres rechazaba la conexión. La guía vigente ya no publica el puerto 5432 y la API entra como `wardi_app`.

## Diagnóstico

```bash
# Redes del contenedor API (debe incluir la red de NPM)
docker inspect aguacate-api --format '{{json .NetworkSettings.Networks}}'

# Logs de la API
docker compose logs aguacate-api --tail 50

# Probar conexión desde el contenedor API
docker exec aguacate-api node -e "require('pg').Pool({connectionString:process.env.DATABASE_URL}).query('SELECT 1').then(()=>console.log('ok')).catch(console.error)"
```

## Solución

### 1. Conectar la API a la red de NPM

Reestructurar `docker-compose.yml` para que `aguacate-api` esté en `aguacate-net` (BD) y en la red externa de NPM (`nginx-proxy-manager_default`). Ver [deployment-docker-vps.md](../deployment-docker-vps.md).

### 2. Saneamiento de credenciales y restauración de BD

Con respaldo `wardi_aguacate.sql` disponible:

```bash
docker compose down -v
docker compose up -d --build
docker cp ~/wardi_aguacate.sql postgres-postgres-1:/tmp/wardi_aguacate.sql
docker exec -it postgres-postgres-1 psql -U postgres -d wardi_aguacate -f /tmp/wardi_aguacate.sql
docker compose restart aguacate-api
```

## Verificación

- [ ] Proxy Host en NPM alcanza `aguacate-api:3000` sin 502.
- [ ] Login en `/api/auth/login` responde 200/401 según credenciales, no 500.
- [ ] Logs sin `28P01`.
- [ ] `aguacate-api` aparece en `docker network inspect nginx-proxy-manager_default`.

## Prevención / notas

- Cualquier backend detrás de NPM (o Traefik) **debe** compartir red Docker con el proxy.
- No asumir que cambiar `POSTGRES_PASSWORD` en Compose actualiza un volumen ya creado; usar `ALTER USER` o recrear volumen con backup previo.
- Errores `\restrict` / `\unrestrict` al importar SQL desde pgAdmin son inofensivos en `psql` por consola.
- Tras cambios de BD o credenciales, reiniciar `aguacate-api`.

## Referencias

- Guía de despliegue VPS: [deployment-docker-vps.md](../deployment-docker-vps.md)
- Esquema de referencia: [database/wardi_aguacate.sql](../../database/wardi_aguacate.sql)
