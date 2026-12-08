# Datos fantasma: organizaciones en UI con BD vacía

| Campo | Valor |
|-------|--------|
| **Fecha** | 2026-06-12 |
| **Área** | Entorno / PostgreSQL |
| **Severidad** | media |
| **Estado** | resuelto |

## Síntomas

- `api/.env` apunta a `wardi_aguacate` y `node scripts/db-whoami.js` muestra **0 clientes**.
- En `/superadmin/clients` aparecen organizaciones de prueba (p. ej. Concurrency Test Client, Prueba, Ricardo).
- `localhost:3000` muestra UI de otro producto (“Cafetaleras”) y `localhost:5173` la de aguacate.

## Causa raíz

1. **Proceso API antiguo** en el puerto 3000 conectado a otra base (`wardi_cafe`) o a otro proyecto.
2. Varios proyectos Wardi comparten **puerto 3000**; el PWA en 5173 hace proxy a `/api` → lo que escuche en 3000 define los datos.
3. `node scripts/db-whoami.js` lee el `.env` del disco; el proceso en ejecución puede haber arrancado con otra `DATABASE_URL` o antes de editar el archivo.

## Diagnóstico

```powershell
cd api
node scripts/db-whoami.js
node scripts/find-orgs.js
node scripts/compare-dbs.js
```

- `wardi_aguacate`: 0 clientes.
- `wardi_cafe`: 4 clientes con los nombres visibles en pantalla.

Al arrancar el API correcto debe verse:

```text
[db] Conectado a "wardi_aguacate" — clientes: 0, sesiones: 0
```

## Solución

1. Detener **todos** los procesos en el puerto 3000 (otros proyectos / instancias viejas).
2. Levantar solo el API de este repo: `cd api && npm run dev`.
3. Desarrollo PWA en **http://localhost:5173** (no depender de `:3000` salvo build unificado).
4. Cerrar sesión / borrar cookies si la sesión era de otra BD.
5. Log de arranque `[db] Conectado a "..."` añadido en `api/src/index.js`.

## Verificación

- [ ] `db-whoami.js` y línea `[db]` del API muestran la misma BD.
- [ ] Listado superadmin coherente con el conteo de `clients`.
- [ ] Solo un proyecto escuchando en 3000.

## Prevención / notas

- Tras cambiar `api/.env`, **reiniciar** el API.
- No asumir que `echo $env:DATABASE_URL` vacío implica que Node no lee `.env` (dotenv carga desde archivo).
- Variable de entorno Windows `DATABASE_URL` puede sobrescribir el `.env` si está definida a nivel usuario/sistema.
