---

description: "Tasks de la spec 20: ranking de jugadores para alta frecuencia"
---

# Tasks: Ranking de jugadores para alta frecuencia

**Input**: Design documents from `.specify/specs/20-ranking-alta-frecuencia/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: incluidos. El plan los define (research #11) y el proyecto exige e2e por spec en
`back/test/*.e2e-spec.ts`.

**Organization**: por historia de usuario. US1 (medir) se parte en dos fases porque la línea de
base MUST tomarse antes de tocar `back/src/` (FR-001) y la medición "después" al final. Todas las
rutas son relativas a la raíz del repo; el código vive en `back/`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: puede correr en paralelo (otro archivo, sin depender de tareas incompletas)
- **[Story]**: historia a la que pertenece (US1–US3)

---

## Phase 1: Setup

**Purpose**: lugar para el script y los resultados. No toca `back/src/`.

- [X] T001 Agregar el script `"load:ranking": "tsx scripts/load/ranking-load.ts"` a `back/package.json` (junto a `seed:admin`) y crear `.specify/specs/20-ranking-alta-frecuencia/measurements/.gitkeep`.

---

## Phase 2: User Story 1 (parte 1) - Script de carga y línea de base (Priority: P1) 🎯 MVP

**Goal**: el procedimiento de medición documentado y repetible, y las dos mediciones "antes"
tomadas sobre el código sin cambios (FR-001 a FR-003).

**Independent Test**: siguiendo quickstart §1, otra persona corre los dos escenarios y obtiene
dos JSON con la forma de `contracts/measurement-report.md` §2 y números del mismo orden.

**⚠️ CRITICAL**: ninguna tarea de las fases 3 a 5 empieza antes de terminar T005 (FR-001).

- [X] T002 [US1] Crear `back/scripts/load/ranking-load.ts` (TypeScript, ejecutado con `tsx`, sin dependencias nuevas, solo `node:` y `fetch`): lectura de opciones `--scenario` (obligatoria), `--url` (default `LOAD_BASE_URL` o `http://localhost:3000`), `--clients` (50), `--warmup` (10 s), `--duration` (60 s) según `contracts/measurement-report.md` §1; inicio de sesión con `POST /auth/login` y `{ email: LOAD_USER_EMAIL, password: LOAD_USER_PASSWORD }` (el token sale de `accessToken`); lectura de `GET /health/ready` para anotar `cacheStatus` (`up`/`degraded`); bucle de carga con `clients` trabajadores concurrentes, cada uno manda `GET /ranking/players` con `Authorization: Bearer <token>` apenas recibe la respuesta anterior (sin ritmo fijo, clarificación 3); latencia con `performance.now()`; solo se guardan muestras dentro de la ventana de medición (después del calentamiento); cuenta como error todo status ≠ 200 y toda falla de red. Percentiles p50/p95/p99 exactos por rango más cercano sobre las muestras ordenadas, más `max`, pedidos atendidos, pedidos por segundo, `errors.count` y `errors.rate` (contrato §2). Sale con código ≠ 0 si falla el login o si el calentamiento no obtiene ningún 200.
- [X] T003 [US1] En `back/scripts/load/ranking-load.ts`, leer `GET /metrics` con el header `x-api-key: ADMIN_API_KEY` justo antes y justo después de la ventana de medición, parsear el formato de texto de Prometheus y calcular las diferencias de `player_market_cache_reads_total{area="ranking",result=…}` (hit, miss, error, `hitRate` sobre lecturas) y de los buckets, `_count` de `player_market_http_request_duration_seconds` con `route="/ranking/players"` (campo `histogram`). Sale con código ≠ 0 si `/metrics` no responde 200.
- [X] T004 [US1] En `back/scripts/load/ranking-load.ts`: (a) leer `select xact_commit + xact_rollback from pg_stat_database where datname = 'player_market'` antes de la ventana y 2 s después de terminarla con `execFileSync('docker', ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', 'player_market', '-tAc', sql], { cwd: <carpeta back> })` y calcular `db.transactions` y `db.perRequest` (research #2); (b) con el mismo mecanismo, el volumen de datos: `count(*)` de `player`, cotizaciones de la última corrida completada de la estrategia activa y tokens con `status = 'de_usuario'`; (c) `machine` con `node:os` (modelo de CPU, núcleos, RAM en GB, `platform` + `release`, `process.version`); (d) `commit` con `git rev-parse --short HEAD` y `dirty` con `git status --porcelain` no vacío; (e) escribir `.specify/specs/20-ranking-alta-frecuencia/measurements/<scenario>.json` con la forma exacta del contrato §2 (resolver la ruta desde la ubicación del script) e imprimir un resumen de una línea. Sale con código ≠ 0 si `psql` falla.
- [X] T005 [US1] Tomar la línea de base sobre el código sin cambios en `back/src/` siguiendo `.specify/specs/20-ranking-alta-frecuencia/quickstart.md` §0 y §1 (`npm run build`, `npm run start:prod`, catálogo cotizado, sin Prometheus): `npm run load:ranking -- --scenario antes-con-redis`; `docker compose stop redis`; `npm run load:ranking -- --scenario antes-sin-redis`; `docker compose start redis`. Verificar que existen `measurements/antes-con-redis.json` y `measurements/antes-sin-redis.json`, que el segundo tiene `cacheStatus: "degraded"` y que los dos tienen `errors.count` 0. Si el entorno no tiene datos o Docker, detenerse y pedirle al usuario que la tome: sin línea de base no se sigue.

**Checkpoint**: línea de base registrada con el commit de partida. Recién ahora se toca `back/src/`.

---

## Phase 3: Foundational (bloquea US2 y US3)

**Purpose**: el top preparado y la lectura del ranking desde él (research #7, #10, #8). Con esta
fase el ranking ya no ordena la corrida en cada pedido, pero todavía no cachea el ranking vigente.

- [X] T006 [P] Crear `back/src/infrastructure/database/entities/quote-run-top.entity.ts` con la entidad `QuoteRunTop` (decoradores de `@mikro-orm/decorators/legacy`, como `player-quote.entity.ts`): `id` uuid PK (`randomUUID()` por defecto), `run` `@ManyToOne(() => QuoteRun, { deleteRule: 'cascade' })`, `rank` smallint, `player` `@ManyToOne(() => Player)`, `price` integer, con `@Unique({ properties: ['run', 'rank'] })` y `@Unique({ properties: ['run', 'player'] })` (data-model §1). Registrarla donde se registran las demás entidades si la configuración de MikroORM las enumera (revisar `back/src/infrastructure/database/` y `mikro-orm.config`).
- [X] T007 Crear la migración `back/src/infrastructure/database/migrations/Migration20261129120000.ts` escrita a mano como `Migration20261031120000.ts`: `create table "quote_run_top" ("id" uuid not null default gen_random_uuid(), "run_id" uuid not null, "rank" smallint not null, "player_id" uuid not null, "price" int not null, constraint "quote_run_top_pkey" primary key ("id"))`, `check ("rank" >= 1)`, índices únicos `quote_run_top_run_rank_unique` (`run_id`, `rank`) y `quote_run_top_run_player_unique` (`run_id`, `player_id`), FK `run_id` → `quote_run(id)` `on delete cascade` y `player_id` → `player(id)`; `down` que borra la tabla. Ajustar `.snapshot.json` solo con la tabla nueva y comentar en la migración por qué no incluye las líneas que el generador propone borrar. Correr `npm run migration:up` en `back/`.
- [X] T008 [P] Crear `back/src/modules/ranking/single-flight.ts`: clase `SingleFlight` sin Nest ni dependencias con `run<T>(key: string, fn: () => Promise<T>): Promise<T>` que guarda en un `Map` la promesa en curso por clave, devuelve la misma a las llamadas que llegan mientras no terminó y borra la clave en `finally` (no recuerda resultados ni errores, research #8).
- [X] T009 [P] Crear `back/src/modules/ranking/single-flight.spec.ts`: N llamadas simultáneas con la misma clave ejecutan `fn` una vez y reciben el mismo valor; un rechazo llega a todos los que esperaban y la llamada siguiente vuelve a ejecutar `fn`; claves distintas corren en paralelo; terminada la promesa, otra llamada vuelve a ejecutar.
- [X] T010 [P] Crear `back/src/modules/ranking/ranking.model.ts` (puro, §7): `CURRENT_RANKING_KEY = 'ranking:current'`, `entriesCacheKey(runId) = \`ranking:entries:${runId}\``, `RANKING_TTL_MS = 60_000`, el tipo `CurrentRanking` (data-model §2.1), el tipo `PreparedTopRow { playerId: string; price: number; rank: number }` y `buildEntries(top, cards, circulation): RankingEntryDto[]` que reproduce el mapeo actual de `loadEntries` (`rank`, `inCirculation` con 0 por defecto, `player: { ...card, marketValue: price }`). Puede importar tipos de `./dto/ranking-response.dto` solo con `import type` (regla `pure-domain-logic`).
- [X] T011 [P] Crear `back/src/modules/ranking/ranking.model.spec.ts`: forma de las claves, `buildEntries` respeta el orden del top, usa el `price` del top como `marketValue` y pone 0 cuando el jugador no está en el mapa de circulación.
- [X] T012 Agregar a `back/src/modules/ranking/ranking.repository.ts`: `prepareTop(runId: string, limit: number): Promise<number>` con la sentencia única de research #7 (`insert into "quote_run_top" ("run_id", "rank", "player_id", "price") select … row_number() over (order by q."price" desc, q."score" desc, p."full_name" asc, p."id" asc) … limit ? on conflict do nothing`, devuelve las filas insertadas) y `findPreparedTop(runId: string): Promise<PreparedTopRow[]>` (`select "player_id", "price", "rank" from "quote_run_top" where "run_id" = ? order by "rank"`). Dejar `findTopOfRun` sin uso desde el service; borrarlo si ningún test lo usa. Actualizar el comentario de la clase: el top preparado es la única tabla que escribe.
- [X] T013 Reescribir la lectura en `back/src/modules/ranking/ranking.service.ts` sin cambiar el contrato: `getTopPlayers` resuelve el ranking vigente como hoy (`getActiveVersion` + `findLatestCompletedRun`) y arma las entradas con un método privado `loadEntries(runId)` que lee `findPreparedTop`; si viene vacío, corre `prepareTop(runId, RANKING_SIZE)`, loguea `ranking top prepared` con `trigger: 'on-read'` si insertó filas, y vuelve a leer (FR-017); luego `findCardsByIds` + `countInCirculation` y `buildEntries` del modelo. Cachear las entradas en `entriesCacheKey(runId)` con `RANKING_TTL_MS` (deja de usarse `ranking:players:{runId}`) y loguear `ranking entries built` en lugar de `player ranking queried` (contracts/ranking-cache.md §5). `RANKING_SIZE` sigue exportado desde este archivo.
- [X] T014 Correr en `back/` `npm test` (incluye arquitectura) y `npm run test:e2e -- ranking quotes valuation-strategies`: los e2e existentes del ranking pasan sin cambiar expectativas (las corridas sembradas con `seedQuote` se preparan en el primer pedido).

**Checkpoint**: el ranking sale del top preparado; mismas respuestas que antes.

---

## Phase 4: User Story 2 - Ranking rápido con caché, sin estampidas (Priority: P1)

**Goal**: con Redis, un acierto no consulta la base; un vencimiento se calcula una vez por
instancia; una corrida nueva o una activación se ven en el pedido siguiente (FR-006, FR-008 a
FR-011).

**Independent Test**: `npm run test:e2e -- ranking` con los casos de T015–T018 en verde, y en
quickstart §5 pasos 1–3 el pedido siguiente a la corrida o a la activación ya muestra el cambio.

### Tests for User Story 2

> Escribirlos primero; deben fallar antes de T020–T025.

- [X] T015 [P] [US2] En `back/test/ranking.e2e-spec.ts`, caso nuevo "un acierto no consulta la base (US2-1, SC-003)": sembrar una corrida, pedir el ranking una vez, luego `jest.spyOn` sobre los métodos de `app.get(RankingRepository)` y sobre `app.get(ValuationStrategyService).getActiveVersion`; un segundo pedido responde 200 con el mismo cuerpo y ningún espía registra llamadas. Restaurar los espías al final. No tocar los casos existentes.
- [X] T016 [P] [US2] En `back/test/ranking.e2e-spec.ts`, caso nuevo "100 pedidos simultáneos calculan una vez (US2-2, SC-004)": con la caché del ranking vacía, espiar `RankingRepository.findLatestCompletedRun` y `findPreparedTop`, lanzar 100 `getRanking()` con `Promise.all`; todos 200 con el mismo cuerpo y cada espía con exactamente 1 llamada.
- [X] T017 [P] [US2] En `back/test/ranking.e2e-spec.ts`, caso nuevo "una corrida completada se ve en el pedido siguiente (US2-3)": sembrar una corrida vieja, pedir el ranking (queda en caché), sembrar una corrida nueva con `seedQuote`, llamar `app.get(RankingService).onRunCompleted(runIdNuevo)`; el pedido siguiente trae el `calculatedAt` y los precios de la corrida nueva, y `quote_run_top` ya tiene sus filas antes de ese pedido.
- [X] T018 [P] [US2] En `back/test/ranking.e2e-spec.ts`, caso nuevo "una corrida de otra estrategia prepara su top y no cambia el ranking (clarificación 2)": `onRunCompleted` con una corrida de `OTHER_STRATEGY` deja filas en `quote_run_top` para esa corrida y el ranking sigue mostrando `STRATEGY`. El caso existente "cambia apenas se activa otra estrategia" cubre US2-4 y debe seguir pasando.
- [X] T019 [P] [US2] Crear `back/src/modules/ranking/ranking.service.spec.ts` con repositorio, `ValuationStrategyService`, `PlayerService`, logger y `AppCache` falsos: con `ranking:current` y entradas en caché no se llama a nada más; sin `ranking:current` se resuelve y se guarda con `RANKING_TTL_MS`; `onRunCompleted` prepara el top, refresca `ranking:current` y no lanza aunque fallen el repositorio o la caché; el listener registrado en `onModuleInit` refresca `ranking:current`; `invalidateCurrent` borra la clave y no lanza.

### Implementation for User Story 2

- [X] T020 [US2] En `back/src/modules/valuation-strategy/valuation-strategy.service.ts`: tipo exportado `StrategyActivatedListener = (strategyKey: string) => Promise<void> | void`, arreglo privado de listeners, método `onActivated(listener)`, y en `activate` (solo si la estrategia existía, después de confirmar) correr cada listener en orden con `try/catch` por listener que loguea `warn` y no cambia la respuesta (contracts/ranking-cache.md §3).
- [X] T021 [P] [US2] Crear o ampliar `back/src/modules/valuation-strategy/valuation-strategy.service.spec.ts` (si no existe, crearlo con repositorio y logger falsos): `activate` llama a los listeners con la clave después de activar; no los llama si la estrategia no existe (404); un listener que lanza no hace fallar la activación ni impide los siguientes.
- [X] T022 [US2] En `back/src/modules/ranking/ranking.service.ts`: un `SingleFlight` por instancia del service; `resolveCurrent()` lee `CURRENT_RANKING_KEY` y, si falta, dentro de `singleFlight.run('current', …)` resuelve con `getActiveVersion` + `findLatestCompletedRun` (el 409 se propaga sin guardar), arma `CurrentRanking` (con `strategy.version` de la corrida si existe, de la vigente si no) y lo guarda con `RANKING_TTL_MS`; `resolveEntries(runId)` lee `entriesCacheKey(runId)` y, si falta, corre `loadEntries` dentro de `singleFlight.run(\`entries:${runId}\`, …)` y guarda; `getTopPlayers` compone `{ strategy, calculatedAt }` del vigente con `data` de las entradas (o `[]` sin corrida), data-model §2.
- [X] T023 [US2] En `back/src/modules/ranking/ranking.service.ts`: `refreshCurrent(reason)` privado que re-resuelve el vigente desde la base (sin leer la caché), lo escribe en `CURRENT_RANKING_KEY` y loguea `ranking current refreshed` con `reason`; `onRunCompleted(runId)` que corre `prepareTop(runId, RANKING_SIZE)` (log `ranking top prepared`, `trigger: 'run-completed'`) y después `refreshCurrent('run-completed')`, cada paso en su `try/catch` con los warns `ranking top preparation failed` / `ranking refresh after run-completed failed`; `invalidateCurrent()` que borra `CURRENT_RANKING_KEY`; implementar `OnModuleInit` y suscribirse con `valuationStrategyService.onActivated(() => this.refreshCurrent('strategy-activated'))`. Ningún método nuevo lanza.
- [X] T024 [US2] En `back/src/modules/ranking/ranking.module.ts` agregar `exports: [RankingService]`; en `back/src/modules/quotes/quotes.module.ts` importar `RankingModule` (comentario: cada corrida completada prepara el top y refresca el ranking vigente, spec 20); en `back/src/modules/quotes/quotes.service.ts` inyectar `RankingService` y llamar `await this.rankingService.onRunCompleted(runId)` en `runRecalculation` después de `afterRunCommitted()` y antes de `syncStockSafely`, solo en el camino exitoso.
- [X] T025 [US2] En `back/test/support/packs-fixtures.ts`, `resetCaches` también llama `await app.get(RankingService).invalidateCurrent()` (los e2e siembran corridas directo en la base; sin esto un test vería el ranking vigente del anterior).
- [X] T026 [US2] Correr en `back/` `npm test` y `npm run test:e2e -- ranking quotes valuation-strategies packs`: T015–T019 y T021 en verde y los casos existentes sin cambios de expectativas.

**Checkpoint**: con Redis, el ranking responde desde la caché y se actualiza por eventos.

---

## Phase 5: User Story 3 - Ranking barato también sin Redis (Priority: P2)

**Goal**: sin Redis, o con Redis lento, el ranking responde 200 con el mismo contenido leyendo el
top preparado, y ninguna operación de caché espera más de 1 s (FR-013, FR-015, FR-017, FR-018).

**Independent Test**: `npm run test:e2e -- ranking` con T027–T030 en verde y
`app-cache.service.spec.ts` con T031 en verde.

### Tests for User Story 3

- [X] T027 [P] [US3] En `back/test/ranking.e2e-spec.ts`, bloque nuevo con su propia app (`Test.createTestingModule({ imports: [AppModule] }).overrideProvider(APP_CACHE_KEYV)` con un `Keyv` cuyo `get`/`set`/`delete` rechazan, como en `back/test/monitoring.e2e-spec.ts` ~línea 318): "Redis caído: mismo contenido (US3-1)": el cuerpo de `/ranking/players` es igual al de la app con Redis para la misma corrida; `GET /health/ready` informa `degraded`.
- [X] T028 [P] [US3] En el mismo bloque de T027, "sin Redis no se ordena la corrida (US3-2)": con el top ya preparado, espiar `RankingRepository.prepareTop` y comprobar que dos pedidos seguidos no lo llaman y sí leen `findPreparedTop`.
- [X] T029 [P] [US3] En `back/test/ranking.e2e-spec.ts`, bloque con `APP_CACHE_KEYV` reemplazado por un `Keyv` cuyas operaciones nunca resuelven: "Redis colgado (FR-018)": el ranking responde 200 con el contenido correcto y el contador `player_market_cache_reads_total{area="ranking",result="error"}` sube (leer `MetricsService.render()`); `jest.setTimeout` acorde (cada operación tarda 1 s).
- [X] T030 [P] [US3] En `back/test/ranking.e2e-spec.ts`, caso "una corrida sin top preparado se completa una sola vez (FR-017)": sembrar una corrida con `seedQuote` (sin `onRunCompleted`), lanzar 20 pedidos simultáneos y uno posterior; `quote_run_top` tiene exactamente `min(cotizaciones, RANKING_SIZE)` filas para la corrida y todas las respuestas son iguales.
- [X] T031 [P] [US3] En `back/src/shared/cache/app-cache.service.spec.ts`, casos nuevos con `jest.useFakeTimers()` y un `Keyv` / `cache-manager` falsos que nunca resuelven: `get` devuelve `undefined` al avanzar 1000 ms y registra `error` en el área; `set` y `del` resuelven sin lanzar al avanzar 1000 ms y loguean `warn`; una operación que termina antes no deja temporizadores pendientes.

### Implementation for User Story 3

- [X] T032 [US3] En `back/src/shared/cache/app-cache.module.ts` exportar `REDIS_OPERATION_TIMEOUT_MS = REDIS_CONNECT_TIMEOUT_MS` (1000) con un comentario que cite FR-018 de la spec 20.
- [X] T033 [US3] En `back/src/shared/cache/app-cache.service.ts` agregar un helper privado `withTimeout<T>(operation: Promise<T>, label: string): Promise<T>` con `Promise.race` contra un temporizador de `REDIS_OPERATION_TIMEOUT_MS` que rechaza con un error `cache <label> timed out after 1000ms`, limpia el temporizador en `finally` y usa `unref()`; envolver `keyv.get` en `get` (el `catch` existente ya cuenta `error` y loguea), `cache.set` en `set` y `cache.del` en `del`. Mantener que ningún método lance. Actualizar el comentario de la clase (research #9 de la spec 20).
- [X] T034 [US3] Correr en `back/` `npm test` y `npm run test:e2e -- ranking monitoring`: T027–T031 en verde.

**Checkpoint**: las tres historias funcionan; queda medir.

---

## Phase 6: User Story 1 (parte 2) - Mediciones después y comparación (Priority: P1)

**Goal**: los cuatro escenarios comparados en una tabla, con la versión del código de cada
medición (FR-003, FR-004, US1-2, US1-3).

**Independent Test**: `measurements.md` tiene la tabla de cuatro columnas completa y el tribunal
entiende qué se midió y qué cambió sin leer el código (US1-3).

- [X] T035 [US1] Con el código de las fases 3–5 commiteado (para que `dirty` sea `false`), backend recompilado y reiniciado (`npm run build`, `npm run start:prod`), tomar `despues-con-redis` y `despues-sin-redis` con los mismos parámetros que T005 (quickstart §3), y la evidencia `despues-redis-intermitente --duration 90` deteniendo Redis a los ~20 s y arrancándolo a los ~50 s (quickstart §4). Verificar `errors.count` 0 en los tres.
- [X] T036 [US1] Crear `.specify/specs/20-ranking-alta-frecuencia/measurements.md` según `contracts/measurement-report.md` §3: tabla de cuatro columnas con p50/p95/p99, pedidos/s, tasa de error, aciertos de caché `ranking`, consultas por pedido, commit y fecha, copiados de los JSON; la máquina y el volumen de datos; un párrafo de cómo se midió (enlaces a quickstart y contrato), uno de qué cambió (ranking vigente en caché, top preparado, cálculo compartido) y uno con el cumplimiento de SC-001 a SC-005 con el porcentaje de mejora del p95. Si algún criterio no se cumple, decirlo con el número; no ajustar parámetros para que dé.

**Checkpoint**: US1 completa.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T037 [P] En `back/README.md`: en la sección Monitoreo, la nota del catálogo de métricas pasa a decir que `ranking` hace dos lecturas por pedido (`ranking:current` + entradas), como `players`, `packs` y `quotes`; sección nueva "Medición del ranking" con `npm run load:ranking`, las variables `LOAD_USER_EMAIL`, `LOAD_USER_PASSWORD`, `LOAD_BASE_URL`, `ADMIN_API_KEY` y enlaces a `quickstart.md` y `measurements.md` de la spec 20; en la sección de caché (si existe), el tope de 1 s por operación.
- [X] T038 [P] Revisar comentarios en `back/src/modules/ranking/ranking.service.ts`, `ranking.repository.ts` y `quotes.service.ts` para que citen la spec 20 donde cambió el comportamiento (vigente en caché, top preparado, aviso tras la corrida) y no queden menciones a `ranking:players:{runId}`.
- [X] T039 Correr en `back/` `npm run lint`, `npm test` (incluye `test:arch`) y `npm run test:e2e` completos; todo verde.
- [X] T040 Recorrer `.specify/specs/20-ranking-alta-frecuencia/quickstart.md` §5 a mano con el backend en pie (corrida nueva, activación, corrida con Redis detenido visible ≤ 60 s después de que vuelve) y confirmar en los logs `ranking top prepared` y `ranking current refreshed` con Correlation ID.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: sin dependencias.
- **US1 parte 1 (Phase 2)**: depende de Setup. **Bloquea todo cambio en `back/src/`** (FR-001).
- **Foundational (Phase 3)**: depende de T005. Bloquea US2 y US3.
- **US2 (Phase 4)** y **US3 (Phase 5)**: dependen de Foundational. US3 no depende de US2: el
  tope de caché (T032, T033) y sus tests son independientes; T027–T030 corren contra la lectura
  de la Phase 3 y también pasan con la de US2.
- **US1 parte 2 (Phase 6)**: depende de US2 y US3 (mide el código final).
- **Polish (Phase 7)**: T037 y T038 después de US2 y US3; T039 y T040 al final.

### Within Each Phase

- Phase 2: T002 → T003 → T004 (mismo archivo) → T005.
- Phase 3: T006 → T007; T008 → T009; T010 → T011; T012 después de T006 y T010; T013 después de
  T010 y T012 (`SingleFlight` recién se conecta en T022); T014 al final.
- US2: tests T015–T019 primero (fallan); T020 → T021; T022 → T023 (mismo archivo, T023 necesita
  T020); T024 después de T023; T025 después de T023; T026 al final.
- US3: tests T027–T031 primero; T032 → T033; T034 al final.

### Parallel Opportunities

- Phase 3: T006, T008, T010 juntos; después T009, T011 junto con T007.
- US2: T015–T019 juntos (T015–T018 son casos del mismo archivo e2e: escribirlos en una sola
  pasada si los hace una sola persona); T021 junto con T022.
- US3: T027–T031 juntos (misma salvedad para el archivo e2e).
- US2 y US3 pueden avanzar en paralelo después de la Phase 3: tocan archivos distintos salvo
  `back/test/ranking.e2e-spec.ts`, donde cada una agrega casos propios.
- Polish: T037 y T038 juntos.

---

## Parallel Example: Foundational

```text
Task: "Entidad QuoteRunTop en quote-run-top.entity.ts (T006)"
Task: "SingleFlight en ranking/single-flight.ts (T008)"
Task: "Claves, TTL y buildEntries en ranking/ranking.model.ts (T010)"
```

## Parallel Example: User Story 3

```text
Task: "Casos de Redis caído en ranking.e2e-spec.ts (T027, T028)"
Task: "Caso de Redis colgado en ranking.e2e-spec.ts (T029)"
Task: "Tope de 1 s en app-cache.service.spec.ts (T031)"
```

---

## Implementation Strategy

### MVP First (US1 parte 1)

1. T001–T005: script y línea de base. Es lo único que no se puede recuperar después: sin la
   medición "antes" sobre el código original, la optimización no se puede mostrar.
2. **Validar**: los dos JSON de la línea de base existen y tienen la forma del contrato.

### Incremental Delivery

1. Phase 3 → el ranking sale del top preparado; mismas respuestas (T014).
2. US2 → aciertos sin base, sin estampidas, eventos de corrida y activación.
3. US3 → resiliencia: Redis caído y Redis colgado.
4. US1 parte 2 → mediciones "después" y `measurements.md`.
5. Polish → README, lint, suite completa y quickstart a mano.

---

## Notes

- [P] = otro archivo y sin dependencias pendientes.
- El contrato de `GET /ranking/players` no cambia; los casos existentes de
  `back/test/ranking.e2e-spec.ts` no se editan (FR-005, SC-007).
- Nada de lo que se agrega después de una corrida o activación puede hacer fallar esa operación
  (FR-014, §3): siempre en `try/catch` con warn.
- No agregar caché en memoria del proceso: `SingleFlight` solo agrupa pedidos en curso.
- Commit por tarea o grupo lógico; el de la línea de base (T005) va antes de cualquier cambio en
  `back/src/`.
