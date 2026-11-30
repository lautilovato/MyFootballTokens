# Implementation Plan: Test de arquitectura del backend

**Branch**: `dev` | **Date**: 2026-11-23 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `.specify/specs/17-test-arquitectura/spec.md`

## Summary

Las reglas de capas (§3) y de estructura (§7) de la constitución pasan a verificarse solas, en cada
corrida de `npm test` del backend y en CI.

Enfoque técnico:

1. **Reglas de dependencias** (research #1, #3): `back/.dependency-cruiser.cjs` con diez reglas
   `forbidden`, cada una con su motivo y sección de la constitución (data-model.md).
2. **Test de Jest** (research #2, #4 a #6): `back/test/architecture/architecture.spec.ts` corre
   dependency-cruiser como proceso, formatea todas las violaciones y agrega lo que no son
   dependencias: ubicación de entidades, estructura de los módulos, excepción "valores de entidad"
   (con la API del compilador de TypeScript) y reglas sin alcance.
3. **Correcciones** (research #7): la excepción de WhoScored se importa desde el adapter y
   `normalizeEmail` pasa a `src/shared/auth/`.

## Technical Context

**Language/Version**: TypeScript 6 (estricto), Node.js 24.

**Primary Dependencies**: se agrega `dependency-cruiser@^18.9` como devDependency de `/back`. Se
reusan `typescript` (API del compilador) y Jest, ya presentes.

**Storage**: N/A.

**Testing**: Jest (unitario). El propio test de arquitectura es el entregable; se valida además
introduciendo violaciones a mano (quickstart.md).

**Target Platform**: máquina de desarrollo y runner de GitHub Actions (ubuntu, Node 24).

**Project Type**: web application (`/back` + `/front`); la feature toca solo `/back`.

**Performance Goals**: menos de 30 s agregados a `npm test` (SC-003); se esperan 2-4 s.

**Constraints**: sin base de datos, caché ni red (FR-001). Sin cambios de comportamiento en
endpoints (FR-020). Sin cambios en el workflow de CI.

**Scale/Scope**: ~200 archivos `.ts` en `back/src`, 16 módulos de dominio, 3 adapters.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principio | Estado | Nota |
|-----------|--------|------|
| §2 Stack | ✅ con justificación | `dependency-cruiser` es una librería utilitaria de desarrollo; cumple las tres condiciones de la cláusula (ver Complexity Tracking). |
| §3 Capas | ✅ | La feature las hace cumplir; no agrega capas. |
| §4 No funcionales | ✅ | Sin endpoints, logs ni datos nuevos. |
| §6 Swagger | N/A | No hay endpoints. |
| §7 Estructura | ✅ | El movimiento de `normalizeEmail` a `src/shared/auth/` respeta la estructura (`shared/` ya existe y la usa la infraestructura). El test vive en `back/test/`, fuera de `src/`. |
| §8 Gobernanza | ✅ | Las revisiones de PR pasan a tener la verificación automática de §3 y §7. |

**Post-design re-check**: ✅ sin cambios.

## Project Structure

### Documentation (this feature)

```text
.specify/specs/17-test-arquitectura/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

Sin `contracts/`: la feature no expone interfaces HTTP.

### Source Code (repository root)

```text
back/
├── .dependency-cruiser.cjs                 # NUEVO: reglas (data-model.md)
├── package.json                            # devDependency + scripts test:arch y arch:graph
├── .gitignore                              # architecture.dot
├── test/architecture/
│   ├── architecture.spec.ts                # NUEVO: corre las reglas y comprobaciones extra
│   └── architecture-checks.ts              # NUEVO: comprobaciones por AST y de estructura
└── src/
    ├── adapters/who-scored/who-scored.adapter.ts         # reexporta WhoScoredBlockedException
    ├── modules/player-stats/player-stats.service.ts      # importa la excepción del adapter
    ├── modules/team-whoscored-matching/...service.ts     # ídem
    ├── shared/auth/normalize-email.ts                    # NUEVO: sale de auth.repository.ts
    ├── modules/auth/auth.repository.ts|service.ts|service.spec.ts  # importan de shared
    └── infrastructure/database/seeds/admin.seed.ts       # importa de shared
```

**Structure Decision**: el test vive en `back/test/architecture/` (lo toma el `testRegex` de la
config unitaria; queda fuera de la cobertura de `src/` y de sus propias reglas). La configuración
de dependency-cruiser va en la raíz de `back/`, donde la busca su CLI por convención.

## Complexity Tracking

| Agregado | Por qué | Alternativa descartada |
|----------|---------|------------------------|
| `dependency-cruiser` (devDependency) | Cláusula de librerías utilitarias §2: (1) no compite con NestJS, PostgreSQL, MikroORM, Redis ni Swagger; (2) resuelve un problema acotado, verificar dependencias entre archivos; (3) justificada acá. | Test a mano con la API del compilador de TypeScript: más código propio para resolución de rutas y reglas (research #1). `tsarch`: sin mantenimiento desde 2024 y sin distinción de tipos. |
| Comprobación por AST de "valores de entidad" | La spec (FR-021) exige verificar qué se importa de una entidad; dependency-cruiser solo ve el archivo. | Prohibir toda importación de entidades en controllers y modelos: obligaría a mover enums y constantes (descartado en la spec). |
