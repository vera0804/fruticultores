# Documentación del proyecto

Índice de documentación técnica y operativa de **Wardi Aguacate**.

## Estructura

```text
docs/
├── README.md                 ← este archivo
├── despliegue-produccion-afll.md  ← producción en afll.wardiagricola.com
├── deployment-docker-vps.md  ← referencia anterior de VPS con Docker + Nginx Proxy Manager
├── incidents/                ← errores reales, diagnóstico y corrección
│   ├── README.md
│   ├── _template.md
│   └── YYYY-MM-DD-*.md
└── multi-tenant-hardening-checklist.md
```

## Por dónde empezar

| Tema | Ubicación |
|------|-----------|
| Arranque local, build, modelo Empresa + Fincas | [README.md](../README.md) (raíz) |
| Migraciones, RLS, roles PostgreSQL | [database/README.md](../database/README.md) |
| Licencias y planes | [database/docs/LICENSE.md](../database/docs/LICENSE.md) |
| Checklist aislamiento multitenant | [multi-tenant-hardening-checklist.md](./multi-tenant-hardening-checklist.md) |
| Producción Fruticultores (`afll.wardiagricola.com`) | [despliegue-produccion-afll.md](./despliegue-produccion-afll.md) |
| Despliegue VPS, referencia anterior | [deployment-docker-vps.md](./deployment-docker-vps.md) |
| **Errores y cómo se corrigieron** | [incidents/](./incidents/) |

## Incidencias documentadas

Ver el [índice completo](./incidents/README.md#índice).

## Cómo añadir documentación

- **Error o bug resuelto** → copiar [incidents/_template.md](./incidents/_template.md) a `incidents/YYYY-MM-DD-descripcion-corta.md` y enlazarlo en [incidents/README.md](./incidents/README.md).
- **Proceso o checklist** → archivo en `docs/` con nombre descriptivo en kebab-case.
- **Esquema o licencias** → preferir `database/` si es específico de BD.
