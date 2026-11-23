# Research: Test de arquitectura del backend

**Feature**: [spec.md](./spec.md) · **Date**: 2026-11-23

## 1. Herramienta de verificación

- **Decision**: `dependency-cruiser` (^18.9, devDependency de `/back`) para las reglas de
  dependencias (FR-011 a FR-018 y la parte de importaciones de FR-010), envuelto en un test de Jest
  que agrega las comprobaciones que no son dependencias (FR-005, FR-010 por nombre de archivo,
  FR-019 y FR-021).
- **Rationale**:
  - Reglas declarativas `from`/`to` por expresión regular, con referencias de grupo (`$1`) para
    expresar "otro módulo distinto del propio" (FR-014).
  - Distingue importaciones de solo tipos (`dependencyTypes: ["type-only"]` con
    `tsPreCompilationDeps: true`), que la spec excluye de las reglas de capas y pureza.
  - Reporta todas las violaciones de una corrida (FR-004), cada una con el nombre de la regla y su
    `comment`, que se usa para el motivo con la referencia a la constitución (FR-003).
  - Soporta TypeScript `>=2 <7`; el back usa 6.0.3. Node `^22||^24`; CI usa 24.
  - Mantenido y conocido; además genera grafos, útil para mostrarle la arquitectura al tribunal.
- **Alternatives considered**:
  - **`tsarch` / `ts-arch`**: API de Jest más directa, pero sin actividad desde 2024 y sin
    distinción de importaciones de solo tipos.
  - **Test a mano con la API del compilador de TypeScript** (sin dependencias nuevas): control
    total, pero reimplementa resolución de rutas y el lenguaje de reglas; más código propio que
    mantener y revisar. Se usa solo para la comprobación fina de FR-021, donde
    dependency-cruiser no alcanza.
  - **Reglas de oxlint** (`no-restricted-imports`): no entiende módulos de dominio ni grupos, y
    no distingue tipos de valores en todos los casos.

## 2. Cómo corre dentro de `npm test`

- **Decision**: un test de Jest en `back/test/architecture/architecture.spec.ts` que ejecuta
  dependency-cruiser sobre `src/` y falla con el listado formateado. Se ejecuta la CLI
  (`node_modules/dependency-cruiser/bin/dependency-cruise.mjs --output-type json`) con
  `child_process`, no la API en proceso.
- **Rationale**:
  - El `testRegex` de `jest.config.ts` (`.*\.spec\.ts$`, `rootDir: '.'`) ya toma archivos de
    `test/`; los e2e (`*.e2e-spec.ts`) no coinciden. Así corre en `npm test` y en el job
    "Build y tests unitarios" de CI sin tocar el workflow (FR-001, FR-006).
  - Jest corre en modo ESM experimental con ts-jest transformando también `node_modules`
    (`transformIgnorePatterns: []`). La CLI en un proceso aparte evita depender de cómo ese
    entorno carga `typescript` y los `.mjs` de dependency-cruiser. Cuesta 2-4 s (SC-003).
  - Fuera de `src/`, el test no entra en la cobertura (`collectCoverageFrom: src/**`) ni queda
    sujeto a sus propias reglas.
- **Comando propio (FR-002)**: `npm run test:arch` corre solo ese test de Jest. `npm run
  arch:graph` (opcional) emite el grafo en formato `dot` para documentación.
- **Alternatives considered**: un paso separado `depcruise --validate` en CI. Descartado: no
  cubre FR-005, FR-019 ni FR-021, y obliga a tocar el workflow.

## 3. Definición de "archivo puro" (FR-015)

- **Decision**: es puro todo archivo `.ts` de `src/modules/<dominio>/` (no de `dto/`) que no sea
  `<x>.module.ts`, `<x>.controller.ts`, `<x>.service.ts`, `<x>.repository.ts` ni `*.spec.ts`. No
  hay lista de archivos: un archivo nuevo queda bajo la regla automáticamente.
- **Prohibido en tiempo de ejecución** (las importaciones `import type` no cuentan):
  - paquetes `@nestjs/*`, `@mikro-orm/*`, `cache-manager`, `keyv`, `@keyv/*`, `redis`;
  - archivos del proyecto `*.module.ts`, `*.controller.ts`, `*.service.ts`, `*.repository.ts` y
    `dto/` (los DTO cargan decoradores de Swagger y class-validator);
  - `src/adapters/**` y `src/infrastructure/**`, salvo los archivos de entidad (FR-021);
  - `src/shared/**`, salvo `src/shared/matching/` (la única carpeta compartida pura hoy).
- **Rationale**: relevamiento del código actual: los ocho `.model.ts` y las cuatro utilidades
  (`nationality-code`, `pack-stock-planner`, `player-image-matcher`, `score-calculator`) cumplen,
  salvo `valuation-strategy.model.ts`, que importa constantes de una entidad (cubierto por
  FR-021). `quotes.model.ts` importa `cron` (validador puro): no es del framework, se permite.

## 4. Excepción "valores de entidad" (FR-021)

- **Decision**: la regla de dependency-cruiser deja pasar controllers y archivos puros hacia
  `src/infrastructure/database/entities/`. El test de Jest completa la comprobación con la API del
  compilador de TypeScript (ya instalado): para cada importación de valor desde un archivo de
  entidad en un controller o archivo puro, cada nombre importado debe ser un `export enum` o un
  `export const` de ese archivo. Importar la clase (`export class`), un `import *` o un default
  hace fallar la regla `entity-values-only`.
- **Rationale**: la spec exige comprobar qué se importa, no solo de dónde. Hoy: `PlayerPosition`
  y `QuoteRunTrigger` (enums, en controllers) y `METRICS`/`STRATEGY_POSITIONS` (consts, en
  `valuation-strategy.model.ts`).
- **Alternatives considered**: mover enums y constantes a archivos propios. Descartado en la spec
  (Assumptions): toca migraciones, DTOs y front sin ganancia.

## 5. Entidades fuera de su carpeta (FR-010)

- **Decision**: dos comprobaciones:
  1. Regla de dependency-cruiser `entities-only-in-infrastructure`: ningún archivo fuera de
     `src/infrastructure/database/entities/` importa en tiempo de ejecución
     `@mikro-orm/decorators` (con lo que se declaran las entidades) ni `EntitySchema`/
     `defineEntity` desde `@mikro-orm/core` — esto último se detecta en el test con el AST, ya
     que dependency-cruiser no ve nombres importados.
  2. En el test: ningún archivo `*.entity.ts` fuera de esa carpeta.
- **Rationale**: hoy solo las entidades importan `@mikro-orm/decorators` (verificado con grep).

## 6. Reglas en vacío (FR-005)

- **Decision**: el test lee las reglas de `back/.dependency-cruiser.cjs` y, para cada una,
  verifica que al menos un módulo del resultado coincida con su `from.path` (y no con su
  `from.pathNot`). Si no, falla con `regla sin alcance: <nombre>`.
- **Rationale**: un renombre de carpeta (p. ej. `modules/` → `domain/`) dejaría todas las reglas
  pasando sin mirar nada.

## 7. Corrección de desvíos existentes (FR-020)

| Desvío | Regla | Corrección |
|--------|-------|-----------|
| `player-stats.service.ts` y `team-whoscored-matching.service.ts` importan `WhoScoredBlockedException` de `who-scored.client.ts` | FR-017 | `who-scored.adapter.ts` reexporta la excepción; los services la importan del adapter. |
| `infrastructure/database/seeds/admin.seed.ts` importa `normalizeEmail` de `modules/auth/auth.repository.ts` | FR-018 | `normalizeEmail` pasa a `src/shared/auth/normalize-email.ts`; `auth.repository.ts`, `auth.service.ts`, su spec y el seed la importan de ahí. |

Ninguna cambia comportamiento: son movimientos de importación.

## 8. Sin enmienda de la constitución

- **Decision**: `dependency-cruiser` entra por la cláusula de librerías utilitarias del §2
  (no compite con ningún pilar, resuelve un problema acotado) y se justifica en el Complexity
  Tracking del plan.
