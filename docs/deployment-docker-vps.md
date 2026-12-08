# Despliegue en VPS (Docker + Nginx Proxy Manager)

Guía operativa para el servidor de la Asociación. PostgreSQL queda solo en la red interna de Docker. La API entra como `wardi_app`, que no es superusuario y no puede saltarse el aislamiento por fila.

El usuario `postgres` sirve para crear el rol, aplicar migraciones y sacar copias. No es el usuario de la API.

La contraseña no se escribe en este documento ni en git. Vive en el entorno del servidor.

## Arquitectura de red

| Red Docker | Uso |
|------------|-----|
| `aguacate-net` | Comunicación interna API ↔ PostgreSQL. El puerto 5432 no se publica al anfitrión. |
| `nginx-proxy-manager_default` (externa) | NPM ↔ API (tráfico HTTPS entrante) |

El contenedor `aguacate-api` debe estar en ambas redes. Si la API solo está en la red interna, NPM no puede alcanzarla y el dominio devuelve 502 Bad Gateway.

## `docker-compose.yml` de referencia

Ubicación típica en el servidor: `docker/docker-compose.yml`.

```yaml
services:
  postgres:
    image: postgis/postgis:17-3.5
    container_name: postgres-postgres-1
    restart: always
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: DEFINIR_EN_EL_SERVIDOR
      POSTGRES_DB: fruticultores_llano_bonito
    volumes:
      - postgres_data:/var/lib/postgresql/data
    networks:
      - aguacate-net

  aguacate-api:
    build:
      context: ..
      dockerfile: docker/Dockerfile
    container_name: aguacate-api
    restart: always
    ports:
      - "3000:3000"
    environment:
      NODE_ENV: production
      DATABASE_URL: postgres://wardi_app:DEFINIR_EN_EL_SERVIDOR@postgres:5432/fruticultores_llano_bonito
    depends_on:
      - postgres
    networks:
      - aguacate-net
      - npm-network

volumes:
  postgres_data:

networks:
  aguacate-net:
    driver: bridge
  npm-network:
    external: true
    name: nginx-proxy-manager_default
```

`DEFINIR_EN_EL_SERVIDOR` no es una contraseña: hay que sustituirlo en el servidor y no copiar el archivo con el valor real al repositorio. La de `postgres` y la de `wardi_app` son distintas.

El servicio `postgres` no lleva `ports`. Así 5432 solo existe dentro de `aguacate-net`. Publicar `5432:5432` deja la base alcanzable desde el anfitrión.

La base se llama `fruticultores_llano_bonito`. Las migraciones rechazan otro nombre.

El nombre real de la red externa de NPM puede variar. Listar redes con `docker network ls` y ajustar `name:` en `npm-network`.

## Arranque inicial

```bash
docker compose up -d --build
```

Dentro de la red de Docker, con el usuario `postgres`:

1. Crear el rol con `npm run db:setup-role`. Hace falta `MIGRATION_DATABASE_URL` hacia `postgres` y `PG_APP_PASSWORD` de al menos 12 caracteres.
2. Aplicar el esquema con `npm run db:migrate`.
3. Dejar `DATABASE_URL` de la API con `wardi_app` y la misma contraseña del paso 1.
4. Reiniciar `aguacate-api`.

No importar `database/wardi_aguacate.sql` en este servidor. Ese archivo es un volcado de desarrollo y trae datos de esta computadora.

## NPM (proxy inverso)

En Nginx Proxy Manager, crear un Proxy Host hacia `aguacate-api:3000` (nombre del contenedor en la red compartida). El dominio público apunta al VPS. NPM termina TLS y reenvía a la API.

## Credenciales de PostgreSQL

La imagen oficial de PostgreSQL solo aplica `POSTGRES_PASSWORD` la primera vez que se crea el volumen `postgres_data`. Cambiar `DATABASE_URL` o `POSTGRES_PASSWORD` en Compose no actualiza una base ya inicializada.

Si hay desajuste de contraseña (error `28P01`):

1. Cambiar la contraseña dentro de Postgres con `ALTER USER`, entrando por la red de Docker, no por un puerto publicado.
2. Recrear el volumen solo con una copia reciente y después de volver a correr las migraciones. `docker compose down -v` borra la base.

Tras cualquier cambio de credenciales o de URL, reiniciar la API para refrescar el pool.

## Comprobar el servidor

Desde el anfitrión, el puerto 5432 no debe aceptar conexiones. Desde la API, el rol tiene que ser `wardi_app`, sin superusuario y sin `BYPASSRLS`:

```bash
docker exec aguacate-api node -e "const {Pool}=require('pg'); const p=new Pool({connectionString:process.env.DATABASE_URL}); p.query('SELECT current_user AS usuario, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user').then(r=>{console.log(r.rows[0]); return p.end()}).catch(e=>{console.error(e.message); process.exit(1)})"
```

El resultado esperado es `usuario: wardi_app`, `rolsuper: false`, `rolbypassrls: false`.

## Lecciones aprendidas

1. El proxy y la API comparten red Docker. PostgreSQL no se publica.
2. La API no entra como `postgres`. Ese usuario se reserva a migraciones y copias.
3. Las variables de contraseña en Compose no alteran un volumen existente. Hay que tener copia antes de `docker compose down -v`.
4. Tras cambiar `DATABASE_URL` o el esquema, reiniciar `aguacate-api`.

## Incidencias relacionadas

| Fecha | Problema | Documento |
|-------|----------|-----------|
| 2026-06-15 | 502 por aislamiento de red Docker; 500 por credenciales Postgres obsoletas | [incidents/2026-06-15-docker-red-502-postgres-auth.md](./incidents/2026-06-15-docker-red-502-postgres-auth.md) |

## Verificación

- [ ] Desde el anfitrión, 5432 no acepta conexiones.
- [ ] `current_user` de la API es `wardi_app`, con `rolsuper` y `rolbypassrls` en falso.
- [ ] El dominio público responde sin 502.
- [ ] Los logs de `aguacate-api` no muestran `password authentication failed` (`28P01`).
- [ ] El ingreso y las pantallas autenticadas abren.
