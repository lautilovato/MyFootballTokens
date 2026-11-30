---

description: "Tasks: test de arquitectura del backend"
---

# Tasks: Test de arquitectura del backend

**Input**: Design documents from `.specify/specs/17-test-arquitectura/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, quickstart.md

**Tests**: la feature *es* un test; no se agregan tests aparte. Cada historia se valida
introduciendo a mano las violaciones de quickstart.md.

**Organization**: por historia de usuario. Rutas relativas a la raíz del repositorio.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: puede ir en paralelo (archivos distintos, sin dependencias pendientes)
- **[Story]**: historia de usuario de spec.md (US1, US2, US3)

---

## Phase 1: Setup

- [x] T001 Agregar `dependency-cruiser@^18.9` como devDependency en `back/package.json` (y `back/package-lock.json` vía `npm install -D`)
- [x] T002 Agregar scripts `test:arch` (Jest solo sobre `test/architecture/`) y `arch:graph` (`depcruise src --config .dependency-cruiser.cjs --output-type dot > architecture.dot`) en `back/package.json`; agregar `architecture.dot` a `back/.gitignore`

---

## Phase 2: Foundational

**Purpose**: el ejecutor y el formato de reporte, que usan las tres historias.

- [x] T003 Crear `back/.dependency-cruiser.cjs` con `options` (`doNotFollow: node_modules`, `tsPreCompilationDeps: true`, `tsConfig: tsconfig.json`, `exclude: \\.spec\\.ts$`) y `forbidden: []`
- [x] T004 Crear `back/test/architecture/architecture-checks.ts` con: `runDependencyCruiser()` (ejecuta `node node_modules/dependency-cruiser/bin/dependency-cruise.mjs src --config .dependency-cruiser.cjs --output-type json` con `execFileSync` desde `back/` y parsea el JSON; acepta exit code distinto de 0), el tipo `Violation {rule, reason, from, to?}`, `formatViolations()` (formato de data-model.md) y `listSourceFiles()` (recorre `back/src`)
- [x] T005 Crear `back/test/architecture/architecture.spec.ts` que corra dependency-cruiser una vez (`beforeAll`), junte las violaciones de todas las comprobaciones y falle con `formatViolations` si hay alguna (FR-003, FR-004)
- [x] T006 Implementar `rule-has-scope` en `back/test/architecture/architecture-checks.ts` y llamarlo desde el spec: cada regla de `forbidden` debe coincidir con al menos un módulo del resultado por `from.path`/`from.pathNot` (FR-005)

**Checkpoint**: `npm run test:arch` corre y pasa (sin reglas).

---

## Phase 3: User Story 1 - Una violación de capas rompe la verificación (P1) 🎯 MVP

**Goal**: entidades y capas controller → service → repository verificadas.

**Independent Test**: casos "Controller usa repositorio" y "Entidad fuera de lugar" de quickstart.md.

- [x] T007 [US1] Agregar a `back/.dependency-cruiser.cjs` las reglas `entities-only-in-infrastructure`, `controller-no-repository`, `repository-no-upper-layers` y `service-no-controller` (data-model.md), con `comment` citando §3/§7 y `dependencyTypesNot: ['type-only']`
- [x] T008 [US1] Implementar `entity-file-location` en `back/test/architecture/architecture-checks.ts` (ningún `*.entity.ts` fuera de `src/infrastructure/database/entities/`; ningún import de `EntitySchema`/`defineEntity` fuera de esa carpeta, por AST) y llamarlo desde el spec
- [x] T009 [US1] Implementar `module-structure` en `back/test/architecture/architecture-checks.ts` (cada carpeta de `src/modules/` tiene `.module`, `.controller`, `.service`, `.repository` y `dto/`) y llamarlo desde el spec (FR-019)
- [x] T010 [US1] Implementar `entity-values-only` en `back/test/architecture/architecture-checks.ts` con la API de `typescript`: en controllers (y luego archivos puros), cada nombre importado como valor desde `src/infrastructure/database/entities/*.entity.ts` debe ser `export enum` o `export const` del archivo destino; `import *` y default fallan (FR-021)
- [x] T011 [US1] Correr `npm run test:arch` y validar los casos de US1 de quickstart.md

**Checkpoint**: MVP: controllers, repositories, services y entidades protegidos.

---

## Phase 4: User Story 2 - La lógica pura del dominio se mantiene pura (P2)

**Goal**: `.model.ts` y utilidades puras sin framework, ORM ni caché en tiempo de ejecución.

**Independent Test**: casos "Modelo impuro" y "Solo tipo" de quickstart.md.

- [x] T012 [US2] Agregar a `back/.dependency-cruiser.cjs` la regla `pure-domain-logic` (research #3): desde archivos de `src/modules/<d>/` fuera de `dto/` que no son `.module|.controller|.service|.repository|.spec`, prohibido en runtime `@nestjs/*`, `@mikro-orm/*`, `cache-manager`, `keyv`, `@keyv/*`, `redis`, archivos `.module|.controller|.service|.repository`, `dto/`, `src/adapters/`, `src/infrastructure/` salvo `database/entities/`, y `src/shared/` salvo `shared/matching/`
- [x] T013 [US2] Extender `entity-values-only` en `back/test/architecture/architecture-checks.ts` a los archivos puros (mismo criterio de "puro" que T012, en una función compartida `isPureModuleFile`)
- [x] T014 [US2] Correr `npm run test:arch` y validar los casos de US2 de quickstart.md (incluido que `import type` pasa)

---

## Phase 5: User Story 3 - Los límites entre módulos y adapters se respetan (P3)

**Goal**: superficie pública de módulos y adapters; adapters, infraestructura y shared sin depender de módulos.

**Independent Test**: casos "Repositorio de otro módulo", "Adapter usa módulo" y "Cliente de proveedor" de quickstart.md.

- [x] T015 [P] [US3] Reexportar `WhoScoredBlockedException` desde `back/src/adapters/who-scored/who-scored.adapter.ts` y cambiar su import en `back/src/modules/player-stats/player-stats.service.ts` y `back/src/modules/team-whoscored-matching/team-whoscored-matching.service.ts` (FR-020)
- [x] T016 [P] [US3] Mover `normalizeEmail` de `back/src/modules/auth/auth.repository.ts` a `back/src/shared/auth/normalize-email.ts` y actualizar sus imports en `auth.repository.ts`, `auth.service.ts`, `auth.service.spec.ts` y `back/src/infrastructure/database/seeds/admin.seed.ts` (FR-020)
- [x] T017 [US3] Agregar a `back/.dependency-cruiser.cjs` las reglas `module-public-surface` (con `$1` para el dominio propio), `adapter-no-modules`, `adapter-public-surface`, `infrastructure-no-modules` y `shared-no-modules` (data-model.md)
- [x] T018 [US3] Correr `npm run test:arch` y validar los casos de US3 de quickstart.md

---

## Phase 6: Polish

- [x] T019 Correr en `back/`: `npm run lint`, `npm run build`, `npm test` (verifica SC-003: tiempo de la suite de arquitectura) y `npm run test:e2e` si hay Postgres/Redis disponibles (FR-020 sin cambios de comportamiento)
- [x] T020 [P] Documentar en `back/README.md` la verificación de arquitectura: qué reglas hay, `npm run test:arch`, cómo leer una falla y cómo declarar una excepción
- [x] T021 Marcar `Status: Implemented` en `.specify/specs/17-test-arquitectura/spec.md`

---

## Dependencies & Execution Order

- Setup (T001-T002) → Foundational (T003-T006) → US1 → US2 → US3 → Polish.
- US2 reusa `entity-values-only` de US1 (T010 → T013). US3 es independiente de US2.
- T015 y T016 deben estar antes de T017, o la regla falla con los desvíos existentes.

## Parallel Example: User Story 3

```text
Task: "T015 Reexportar WhoScoredBlockedException desde el adapter"
Task: "T016 Mover normalizeEmail a src/shared/auth/normalize-email.ts"
```

## Implementation Strategy

MVP = Setup + Foundational + US1. Luego US2 y US3, cada una validada con su fila de quickstart.md
antes de pasar a la siguiente.
