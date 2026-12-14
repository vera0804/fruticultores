# Guía de despliegue en producción

Plataforma Wardi Fruticultores, publicada en [https://afll.wardiagricola.com](https://afll.wardiagricola.com).

Las contraseñas y claves de este documento son referencias. Los valores reales viven solo en el servidor y no se copian al repositorio.

## 1. Arquitectura e infraestructura

| Pieza | Valor |
| --- | --- |
| Servidor VPS | `137.184.157.200` |
| Usuario de despliegue | `deploy@wardi` |
| Directorio de la aplicación | `~/apps/fruticultores` |
| Aplicación | Monorepo. API Node.js/Express y PWA compilada en `api/public` |
| Contenedor de la aplicación | `fruticultores-api`, puerto interno `3000`, sin publicar el puerto en el anfitrión |
| Base de datos | PostgreSQL `wardi_fruticultores`, en el contenedor compartido `cafe-postgres` (`postgis/postgis:17-3.5`) |
| Proxy y SSL | Contenedor `nginx-proxy-manager-npm-1` (`jc21/nginx-proxy-manager:v2.15.1`). Enruta `https://afll.wardiagricola.com` hacia `http://fruticultores-api:3000` |
| Redes Docker | `docker_cafe-net` y `nginx-proxy-manager_default` |

Las migraciones de este repositorio solo se aplican si la base se llama `fruticultores_llano_bonito`. La base de este servidor se llama `wardi_fruticultores`.

## 2. Paso a paso del despliegue

### Paso 1. Compilar la PWA en el servidor

Express sirve la API y los archivos estáticos de la PWA desde `~/apps/fruticultores/api/public`. El build se ejecuta desde la raíz del monorepo:

```bash
cd ~/apps/fruticultores
npm run build --legacy-peer-deps
```

Eso corre `install:all`, compila `pwa` y copia los assets a `~/apps/fruticultores/api/public`.

### Paso 2. Docker

#### `~/apps/fruticultores/docker/Dockerfile`

Instala las dependencias de producción con `--legacy-peer-deps` y, después, los paquetes de criptografía y firma XML que el contenedor necesita al arrancar:

```dockerfile
FROM node:20-alpine

WORKDIR /app

COPY api/package*.json ./
RUN npm install --omit=dev --legacy-peer-deps && npm install --omit=dev --force webcrypto-core @peculiar/asn1-schema @peculiar/json-schema asn1js

COPY api ./api

WORKDIR /app/api

EXPOSE 3000

CMD ["node", "src/index.js"]
```

#### `~/apps/fruticultores/docker/docker-compose.yml`

El archivo del servidor tiene las claves reales. Esta copia deja los secretos como referencias:

```yaml
services:
  fruticultores-api:
    build:
      context: ..
      dockerfile: docker/Dockerfile
    container_name: fruticultores-api
    restart: always
    environment:
      - NODE_ENV=production
      - DATABASE_URL=postgres://postgres:<PASSWORD>@cafe-postgres:5432/wardi_fruticultores
      - TRUST_PROXY=1
      - APP_CONTRACT_VERSION=1.0
      - CORS_ORIGIN=https://afll.wardiagricola.com
      - FRONTEND_URL=https://afll.wardiagricola.com
      - FE_ENVIRONMENT=prod
      - FE_SECRET_KEY=<FE_SECRET_KEY_PRODUCCION>
      - RESEND_API_KEY=<RESEND_API_KEY>
      - MAIL_FROM=wardi <noreply@mail.wardiagricola.com>
      - BCCR_API_URL=https://apim.bccr.fi.cr/SDDE/api/Bccr.Ge.SDDE.Publico.Indicadores.API
      - BCCR_NOMBRE=API_TipoCambio_Vera2vn
      - BCCR_CORREO=vera2vn@gmail.com
      - BCCR_TOKEN=<BCCR_TOKEN>
      - BCCR_INDICADOR_COMPRA=317
      - BCCR_INDICADOR_VENTA=318
    networks:
      - docker_cafe-net
      - nginx-proxy-manager_default

networks:
  docker_cafe-net:
    external: true
  nginx-proxy-manager_default:
    external: true
```

### Paso 3. Construir y arrancar el contenedor

```bash
cd ~/apps/fruticultores/docker
docker compose up -d --build
```

No usar `--remove-orphans`. Este Compose comparte contexto con `cafe-postgres`, `cafe-api` y `aguacate-api`.

El arranque queda limpio cuando los logs muestran:

```text
Wardi escuchando en puerto 3000 (API + PWA en api/public)
[db] Conectado a "wardi_fruticultores" — clientes: 2, sesiones: 1
[license-cron] programado "59 23 * * *" (America/Costa_Rica)
```

### Paso 4. Dominio y SSL en Nginx Proxy Manager

Panel: [http://137.184.157.200:81](http://137.184.157.200:81).

En Hosts → Proxy Hosts → Add Proxy Host, pestaña Detalles:

- Nombres de dominio: `afll.wardiagricola.com`
- Esquema: `http`
- Nombre de host: `fruticultores-api`
- Puerto de reenvío: `3000`
- Activar Bloquear exploits comunes y Compatibilidad con WebSockets

En la pestaña SSL:

- Solicitar un certificado nuevo de Let's Encrypt
- Activar Forzar SSL y Compatibilidad con HTTP/2

## 3. Incidentes y cómo se resolvieron

### Conflicto de peer dependencies entre xadesjs y xpath

`npm run build` en el host y `npm install --production` en el Dockerfile terminaban con `ERESOLVE could not resolve`. La raíz del proyecto declara `xpath@^0.0.36`, y `xml-core@3.1.0` (requerido por `xadesjs@3.1.0` para la firma XML de Hacienda) exige `xpath@^0.0.34 || ^0.0.35`.

Se usa `--legacy-peer-deps` en la compilación (`npm run build --legacy-peer-deps`) y en la instalación del Dockerfile.

### Módulos ESM faltantes al arrancar

Con la imagen construida así, `fruticultores-api` se reiniciaba y `@peculiar/webcrypto` no encontraba, en este orden, `webcrypto-core`, `@peculiar/asn1-schema`, `asn1js` y `@peculiar/json-schema`. Con `--legacy-peer-deps`, npm no instaló esas dependencias transitivas de `xadesjs` / `@peculiar`.

El Dockerfile hace una segunda instalación forzada:

```bash
npm install --omit=dev --force webcrypto-core @peculiar/asn1-schema @peculiar/json-schema asn1js
```

### Panel de Nginx Proxy Manager v2.15.1

El acceso a [http://137.184.157.200:81](http://137.184.157.200:81) respondía «Correo electrónico o contraseña incorrectos». Las credenciales guardadas en `/data/database.sqlite` estaban desactualizadas. El contenedor (Node.js v22.22.2) no trae el binario `sqlite3` ni la ruta `/app/backend/node_modules`.

Antes del cambio se respaldó `/data` en `~/npm-data-backup.tar.gz` (2.6 MB). Con `node:sqlite` (`DatabaseSync`) y `/app/node_modules/bcrypt` se leyó el usuario administrador (`id` 1, `vera2vn@gmail.com`) y se actualizó el hash en la tabla `auth`:

```bash
docker exec nginx-proxy-manager-npm-1 node -e "const b=require('/app/node_modules/bcrypt'); const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync('/data/database.sqlite'); const hash=b.hashSync('<NUEVA_CLAVE>', 10); const res=db.prepare(\"UPDATE auth SET secret=?, meta='{}' WHERE user_id=1 AND type='password'\").run(hash); console.log(res);"
```

`<NUEVA_CLAVE>` se sustituye en el momento del cambio y no se guarda en este archivo.

## 4. Mantenimiento

Logs en tiempo real:

```bash
cd ~/apps/fruticultores/docker && docker compose logs fruticultores-api -f
```

Desplegar un cambio de código, API y PWA:

```bash
cd ~/apps/fruticultores
git pull
npm run build --legacy-peer-deps
cd ~/apps/fruticultores/docker
docker compose up -d --build
```
