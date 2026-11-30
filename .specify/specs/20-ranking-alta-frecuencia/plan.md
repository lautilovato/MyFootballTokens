# Implementation Plan: Ranking de jugadores para alta frecuencia

**Branch**: `dev` | **Date**: 2026-11-28 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `.specify/specs/20-ranking-alta-frecuencia/spec.md`

## Summary

`GET /ranking/players` pasa a responder sin consultar la base cuando Redis tiene el dato, a
calcular una sola vez por instancia cuando no lo tiene, y a ser barato también sin Redis porque
el top de cada corrida queda guardado al cerrarla. El contrato del endpoint no cambia. Antes y
después se mide con y sin Redis, con un procedimiento repetible y los resultados en la carpeta de
la spec.

Enfoque técnico:

1. **Medición** (research #1–#3): script de desarrollo `back/scripts/load/ranking-load.ts` con
   `tsx` (ya presente): 50 clientes sin ritmo fijo, 10 s de calentamiento y 60 s de medición,
   percentiles exactos, `/metrics` de la spec 19 para la caché y `pg_stat_database` para las
   consultas por pedido. La línea de base se toma antes de tocar `src/`.
2. **Ranking vigente en caché** (research #4, #5): entrada `ranking:current` (estrategia, corrida,
   fecha; TTL 60 s), que se rescribe al completar una corrida (`QuotesService` →
   `RankingService.onRunCompleted`) y al activar una estrategia (listener
   `ValuationStrategyService.onActivated`, para no formar un ciclo de módulos).
3. **Frescuras separadas** (research #6): `ranking:entries:{runId}` (cartas y circulación, TTL
   60 s) se rearma desde el top preparado sin reordenar la corrida.
4. **Top preparado** (research #7): tabla inmutable `quote_run_top`, llenada con un
   `insert … select … on conflict do nothing` fuera de la transacción de la corrida, para toda
   corrida completada; las corridas viejas se completan en el primer pedido que las necesita.
5. **Cálculo compartido** (research #8): utilidad pura `single-flight.ts` que agrupa pedidos
   simultáneos por clave, con o sin Redis.
6. **Tope de caché** (research #9): `AppCache` abandona cada operación a los 1000 ms y la cuenta
   como error.

## Technical Context

**Language/Version**: TypeScript 6 (estricto), Node.js 24.

**Primary Dependencies**: NestJS 12 (Express), MikroORM 7, `AppCache` sobre cache-manager 7 +
keyv 5 + @keyv/redis 5, prom-client 15 (spec 19). **Ninguna dependencia nueva**; el script de
carga usa `fetch` de Node y `tsx`, ya en `devDependencies`.

**Storage**: PostgreSQL 15: tabla nueva `quote_run_top` con migración. Redis 7: dos claves nuevas
en el área `ranking` (`ranking:current`, `ranking:entries:{runId}`); `ranking:players:{runId}`
deja de usarse.

**Testing**: Jest. Unitarios puros (`single-flight`, `ranking.model`), unitarios de services
(`ranking`, `quotes`, `valuation-strategy`) y de `AppCache` con temporizadores falsos; e2e en
`test/ranking.e2e-spec.ts` con espías sobre repositorios y `APP_CACHE_KEYV` reemplazado para
simular Redis caído o colgado; test de arquitectura de la spec 17 sin reglas nuevas.

**Target Platform**: servidor Node (Docker/local), una sola instancia.

**Project Type**: web application (`/back` + `/front`); la feature toca solo `/back`.

**Performance Goals**: p95 del ranking −50 % respecto de su línea de base con Redis y sin Redis
(SC-001, SC-002); ≥ 99 % de pedidos sin consultas a la base con Redis (SC-003); un cálculo por
instancia ante 100 pedidos simultáneos (SC-004).

**Constraints**: contrato de `GET /ranking/players` intacto y e2e existentes sin cambios de
expectativas (FR-005); circulación con ≤ 60 s de atraso (FR-007); ranking anterior ≤ 60 s tras una
actualización perdida (clarificación 1); preparar el top nunca hace fallar la corrida (FR-014);
≤ 1 s por operación de caché (FR-018); sin caché en memoria del proceso como sustituto de Redis.

**Scale/Scope**: catálogo de la ingesta real (el script registra su tamaño); top de 10. Archivos:
1 entidad + 1 migración, 1 archivo de modelo y 1 utilidad pura nuevos en `ranking/`, 4 services
tocados (`ranking`, `quotes`, `valuation-strategy`, `AppCache`), 1 script de carga, 1 fixture de
e2e, README.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principio | Estado | Nota |
|-----------|--------|------|
| §2 Stack | ✅ | Sin dependencias nuevas. Redis sigue siendo la caché de consultas frecuentes ("obligatorio para optimizar consultas frecuentes"); PostgreSQL guarda el top; MikroORM para la entidad y la migración. |
| §3 Capas | ✅ | Controller sin cambios; lógica en `RankingService`; SQL en `RankingRepository`; `QuotesService` llama a `RankingService` (service → service, como ya hace con `PacksService`). |
| §3 Resiliencia | ✅ | Refuerza: sin Redis el ranking lee el top preparado; Redis lento corta al segundo; las actualizaciones después de una corrida o activación nunca lanzan. |
| §4 Observabilidad | ✅ | Eventos `ranking top prepared`, `ranking entries built`, `ranking current refreshed` con Correlation ID; lecturas de caché siguen contadas en el área `ranking` (FR-016). |
| §4 Seguridad | ✅ | Sin endpoints nuevos ni cambios de autenticación. El script lee credenciales y la clave administrativa del entorno, nunca de archivos versionados. |
| §5 Dominio | ✅ | Precios sin cambios: el top copia el `price` de la cotización de la corrida. |
| §6 Swagger | ✅ | Sin endpoints nuevos; el existente no cambia. |
| §7 Estructura | ✅ | Entidad en `infrastructure/database/entities/`; `ranking.model.ts` con su spec; `single-flight.ts` como utilidad pura con su spec; `shared/cache/` no importa `modules/`. |
| §8 Gobernanza | ✅ | Sin enmienda. Dos decisiones de diseño en Complexity Tracking (no son violaciones). |

**Post-design re-check**: ✅. El diseño suma una tabla, dos archivos puros y un aviso entre
services; no agrega librerías, capas ni endpoints. Las reglas de dependency-cruiser actuales
cubren los imports nuevos (`quotes.service` → `ranking.service`, `ranking.service` →
`valuation-strategy.service`).

## Project Structure

### Documentation (this feature)

```text
.specify/specs/20-ranking-alta-frecuencia/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── ranking-cache.md            # claves, TTL, eventos internos, tope de AppCache, logs
│   └── measurement-report.md       # invocación del script, JSON por escenario, tabla del informe
├── measurements/                   # NUEVO en implementación: un JSON por escenario
├── measurements.md                 # NUEVO en implementación: tabla comparativa (FR-004)
├── checklists/requirements.md
└── tasks.md                        # /speckit-tasks
```

### Source Code (repository root)

```text
back/
├── README.md                                        # Monitoreo: ranking hace 2 lecturas por pedido; sección "Medición del ranking"
├── package.json                                     # + script "load:ranking"
├── scripts/
│   └── load/
│       └── ranking-load.ts                          # NUEVO: carga, percentiles, /metrics, pg_stat_database, JSON
├── src/
│   ├── infrastructure/database/
│   │   ├── entities/quote-run-top.entity.ts         # NUEVO: QuoteRunTop
│   │   └── migrations/Migration2026112XXXXXX.ts     # NUEVO: quote_run_top + índices únicos + FK cascade
│   ├── shared/cache/
│   │   ├── app-cache.module.ts                      # REDIS_OPERATION_TIMEOUT_MS (= REDIS_CONNECT_TIMEOUT_MS)
│   │   ├── app-cache.service.ts                     # tope de 1 s en get/set/del
│   │   └── app-cache.service.spec.ts                # + casos de operación colgada
│   └── modules/
│       ├── ranking/
│       │   ├── ranking.module.ts                    # exports: [RankingService]
│       │   ├── ranking.service.ts                   # vigente + entradas + single-flight; onRunCompleted, invalidateCurrent; suscripción a activaciones
│       │   ├── ranking.service.spec.ts              # NUEVO
│       │   ├── ranking.repository.ts                # + prepareTop, findPreparedTop; findTopOfRun deja de usarse en la lectura
│       │   ├── ranking.model.ts                     # NUEVO, puro: claves, TTL, armado de entradas
│       │   ├── ranking.model.spec.ts                # NUEVO
│       │   ├── single-flight.ts                     # NUEVO, utilidad pura
│       │   └── single-flight.spec.ts                # NUEVO
│       ├── quotes/
│       │   ├── quotes.module.ts                     # + import RankingModule
│       │   └── quotes.service.ts                    # llama a rankingService.onRunCompleted(runId) tras el commit
│       └── valuation-strategy/
│           └── valuation-strategy.service.ts        # onActivated(listener); avisa tras activate
└── test/
    ├── ranking.e2e-spec.ts                          # + casos de US2, US3, FR-017, FR-018; los existentes intactos
    └── support/packs-fixtures.ts                    # resetCaches también llama a RankingService.invalidateCurrent()
```

**Structure Decision**: todo el cambio de dominio queda en `modules/ranking/`, que ya es dueño
del endpoint. La tabla nueva es una entidad de infraestructura que solo usa `RankingRepository`.
El tope de caché va en `shared/cache/` porque vale para todas las áreas. El script de carga va
fuera de `src/` porque no es código de producción ni entra en el test de arquitectura.
`findTopOfRun` se reutiliza dentro de `prepareTop` (misma consulta de orden) y deja de correr en
cada pedido.

## Implementation Notes

- **Orden de trabajo**: primero el script y las dos mediciones "antes" (FR-001), después el
  código, después las dos mediciones "después" y el informe. `tasks.md` lo respeta.
- **Composición de la respuesta**: `getTopPlayers` = `resolveCurrent()` (caché o
  single-flight → base) y, si hay `runId`, `resolveEntries(runId)` (caché o single-flight → top
  preparado → cartas + circulación). Cada una se guarda por separado.
- **Top faltante**: `findPreparedTop(runId)` vacío → `prepareTop(runId, RANKING_SIZE)` →
  `findPreparedTop` de nuevo, dentro del mismo single-flight de las entradas.
- **Suscripción**: `RankingService.onModuleInit` llama a
  `valuationStrategyService.onActivated(() => this.refreshCurrent('strategy-activated'))`.
  `ValuationStrategyService` guarda los listeners en un arreglo y los corre en orden con
  `try/catch` por listener.
- **`QuotesService`**: `onRunCompleted` va después de `afterRunCommitted()` y antes de
  `syncStockSafely`; solo en el camino exitoso. Los unitarios existentes de `QuotesService`
  reciben un `RankingService` falso.
- **Migración**: escrita a mano como las últimas (`Migration20261031120000`), sin las líneas que
  el generador propone borrar; `.snapshot.json` ajustado solo con la tabla nueva.
- **`resetCaches`**: los e2e siembran corridas con `seedQuote` directo en la base; sin borrar
  `ranking:current` entre tests, un test vería la corrida del anterior.
- **README**: la nota del catálogo de métricas pasa a decir que `ranking` hace dos lecturas por
  pedido; sección nueva con cómo correr la medición (remite a quickstart y contrato).

## Complexity Tracking

| Decisión | Por qué | Alternativa descartada |
|----------|---------|------------------------|
| Aviso `onActivated` en `ValuationStrategyService` | `RankingModule` ya importa `ValuationStrategyModule`; una llamada directa en sentido contrario formaría un ciclo de módulos. | `@nestjs/event-emitter` (librería nueva para un evento); `forwardRef` (ciclo explícito); que `valuation-strategy` borre claves del ranking (acoplamiento a claves ajenas). |
| Tabla `quote_run_top` además de la caché | La spec pide que el modo sin Redis sea barato (US3) y el §2 no admite otra caché: el top tiene que vivir en PostgreSQL. | Índice sobre `player_quote` (el pedido sigue uniendo y ordenando); vista materializada (no es inmutable por corrida); top en Redis (no ayuda sin Redis). |
| Script de carga propio | p95 exacto sin sumar herramientas al stack. | k6 (herramienta externa), autocannon (sin p95, dependencia nueva), JMeter. |
