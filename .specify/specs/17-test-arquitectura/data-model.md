# Data Model: Test de arquitectura del backend

**Feature**: [spec.md](./spec.md) · **Date**: 2026-11-23

Sin cambios en la base de datos. Las "entidades" de esta feature son las reglas y las violaciones,
que viven en `back/.dependency-cruiser.cjs` y en el test `back/test/architecture/`.

## Regla de arquitectura

| Campo | Descripción |
|-------|-------------|
| `name` | Identificador en kebab-case; aparece en el mensaje de falla. |
| `comment` | Motivo en una frase, con la sección de la constitución (`§7 ...`). |
| `severity` | Siempre `error`. |
| `from` | Archivos a los que aplica (`path`, `pathNot`). Debe coincidir con al menos uno (FR-005). |
| `to` | Dependencias prohibidas (`path`, `pathNot`, `dependencyTypesNot: ["type-only"]` cuando la regla excluye tipos). |

### Catálogo

Convenciones: `M` = `^src/modules/([^/]+)/`; "puro" = archivo de `M` fuera de `dto/` que no es
`.module|.controller|.service|.repository|.spec` (research #3); "valor" = importación no
`type-only`.

| Regla | FR | Desde | Prohibido hacia | Excluye tipos |
|-------|----|-------|-----------------|---------------|
| `entities-only-in-infrastructure` | 010 | todo `src/` menos `infrastructure/database/entities/` | `@mikro-orm/decorators` | sí |
| `controller-no-repository` | 011 | `*.controller.ts` | `*.repository.ts`, `@mikro-orm/*` | sí |
| `repository-no-upper-layers` | 012 | `*.repository.ts` | `*.service.ts`, `*.controller.ts`, `*.module.ts` | sí |
| `service-no-controller` | 013 | `*.service.ts` | `*.controller.ts` | sí |
| `module-public-surface` | 014 | `M` | `src/modules/` de otro dominio, salvo `.module|.service|.model` y `dto/` | sí |
| `pure-domain-logic` | 015 | puro | ver research #3 | sí |
| `adapter-no-modules` | 016 | `src/adapters/` | `src/modules/` | no |
| `adapter-public-surface` | 017 | `src/modules/` | `src/adapters/` salvo `.adapter.ts` y `.module.ts` | no |
| `infrastructure-no-modules` | 018 | `src/infrastructure/` | `src/modules/` | no |
| `shared-no-modules` | 018 | `src/shared/` | `src/modules/` | no |

### Comprobaciones del test (fuera de dependency-cruiser)

| Comprobación | FR | Qué hace |
|--------------|----|----------|
| `entity-file-location` | 010 | Ningún `*.entity.ts` fuera de `infrastructure/database/entities/`, y ningún archivo fuera de esa carpeta importa `EntitySchema` o `defineEntity`. |
| `module-structure` | 019 | Cada carpeta de `src/modules/` tiene sus 5 elementos. |
| `entity-values-only` | 021 | En controllers y archivos puros, lo que se importa como valor desde una entidad es `export enum` o `export const`. |
| `rule-has-scope` | 005 | Cada regla de dependency-cruiser coincide con al menos un archivo. |

## Violación

| Campo | Origen |
|-------|--------|
| regla | `rule.name` |
| motivo | `comment` de la regla |
| origen | `from` (ruta relativa a `back/`) |
| destino | `to` (ruta o paquete), o vacío en reglas sobre archivos |

Formato del mensaje (una línea por violación, todas juntas):

```text
[controller-no-repository] §3/§7: un controller delega en su service; no accede a repositorios ni al ORM.
    src/modules/foo/foo.controller.ts → src/modules/foo/foo.repository.ts
```
