---

description: "Tasks de la spec 19: monitoreo con health checks y métricas Prometheus"
---

# Tasks: Monitoreo — health checks y métricas Prometheus

**Input**: Design documents from `.specify/specs/19-monitoreo-actuator-prometheus/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: incluidos. El plan los define (research #11) y el proyecto exige e2e por spec en
`back/test/*.e2e-spec.ts`.

**Organization**: por historia de usuario. Todas las rutas son relativas a la raíz del repo; el
código vive en `back/`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: puede correr en paralelo (otro archivo, sin depender de tareas incompletas)
- **[Story]**: historia a la que pertenece (US1–US4)

---

## Phase 1: Setup

**Purpose**: dependencia nueva

- [X] T001 Agregar `prom-client` ^15 a `dependencies` en `back/package.json` (`npm install prom-client@^15` en `back/`) y verificar que `npm run build` compila.

---

## Phase 2: Foundational (bloquea todas las historias)

**Purpose**: el registro de métricas y `AppCache` como único acceso a Redis (research #2, #5, #6, #9). US1 necesita `AppCache.ping`; US2 y US3, el registro; US3, la clasificación de lecturas.

**⚠️ CRITICAL**: ninguna historia empieza antes de terminar esta fase.

- [X] T002 [P] Crear `back/src/shared/cache/cache-area.ts` con el tipo cerrado `CacheArea = 'ranking' | 'players' | 'packs' | 'quotes' | 'admin'`, la constante `CACHE_AREAS` (lista de los cinco valores) y el tipo `CacheReadResult = 'hit' | 'miss' | 'error'` (data-model §5).
- [X] T003 [P] Crear `back/src/shared/metrics/metrics.service.ts`: `@Injectable` que crea un `Registry` propio de `prom-client` (no el `register` global, research #2), llama `collectDefaultMetrics({ register, prefix: 'player_market_' })` (FR-014) y expone `contentType` y `render(): Promise<string>` (`registry.metrics()`). Exportar la constante `METRICS_PREFIX = 'player_market_'`.
- [X] T004 Crear `back/src/shared/metrics/metrics.module.ts`: `@Global()` que provee y exporta `MetricsService` (el middleware se agrega en T033).
- [X] T005 Crear `back/src/shared/cache/app-cache.service.ts` (`AppCache`, `@Injectable`): inyecta `CACHE_MANAGER`, el `Keyv` del token `APP_CACHE_KEYV` y `PinoLoggerService`. Métodos: `get<T>(area: CacheArea, key: string): Promise<T | undefined>` lee con `keyv.get(key)` y clasifica `hit` (valor ≠ `undefined`), `miss` o `error` (lanzó: `warn` con el área y el mensaje, devuelve `undefined`), y llama a un método privado `record(area, result)` vacío por ahora (se conecta en T038); `set(key, value, ttlMs?)` y `del(key)` por `cache-manager`, envueltos en `try/catch` con `warn` (nunca lanzan); `ping(): Promise<void>` que hace `PING` con el cliente del `KeyvRedis` (`keyv.store.client`) y rechaza si falla. Ningún método de lectura/escritura lanza (§3).
- [X] T006 Crear `back/src/shared/cache/app-cache.module.ts`: `@Global()`; provider `APP_CACHE_KEYV` = `new Keyv({ store: new KeyvRedis({ url: redis://REDIS_HOST:REDIS_PORT, disableOfflineQueue: true, socket: { connectTimeout: 1000 } }, { throwOnErrors: true }), throwOnErrors: true, ttl: PLAYERS_CACHE_TTL_SECONDS*1000 })` (default 60 s, igual que hoy en `app.module.ts`); `CacheModule.registerAsync({ isGlobal: true, inject: [APP_CACHE_KEYV], useFactory: (keyv) => ({ stores: [keyv] }) })` (Nest usa la instancia de `Keyv` tal cual); provee y exporta `AppCache` y `APP_CACHE_KEYV` (para sobreescribirlo en los e2e). Verificar la firma exacta del constructor de `KeyvRedis` 5.1.6 en `node_modules/@keyv/redis/dist/index.d.ts`.
- [X] T007 Editar `back/src/app.module.ts`: quitar `CacheModule.registerAsync` y los imports de `@nestjs/cache-manager` y `@keyv/redis`; importar `MetricsModule` y `AppCacheModule` después de `LoggingModule` y antes de los módulos de dominio.
- [X] T008 [P] Migrar `back/src/modules/ranking/ranking.service.ts` a `AppCache` (en la misma posición del constructor que `CACHE_MANAGER`): `get('ranking', key)`, `set(key, value, RANKING_TTL_MS)`; borrar `cacheGet`, `cacheSet` y `describe` si quedan sin uso. Sin cambios de comportamiento.
- [X] T009 [P] Migrar `back/src/modules/player/player.service.ts` a `AppCache` con área `'players'` en todas las lecturas (página del listado, `PLAYERS_LIST_VERSION_KEY`, `CURRENT_SEASON_KEY`); `set`/`del` por `AppCache`. Conservar el campo `cacheHit` del log.
- [X] T010 [P] Migrar `back/src/modules/packs/packs.service.ts` a `AppCache` con área `'packs'` (incluida la lectura de `PACKS_STOCK_VERSION_KEY` en la invalidación de la línea ~128); borrar `cacheGet`/`cacheSet`. `back/src/modules/packs/packs.service.spec.ts` sigue construyendo el service con `{} as never` en esa posición.
- [X] T011 [P] Migrar `back/src/modules/quotes/quotes.service.ts` a `AppCache` con área `'quotes'` (incluida la lectura de `QUOTES_VERSION_KEY` en la invalidación de la línea ~335); borrar `cacheGet`/`cacheSet`.
- [X] T012 [P] Migrar `back/src/modules/admin/admin.service.ts` a `AppCache` con área `'admin'`; `set(key, value, METRICS_TTL_MS)`; borrar `cacheGet`/`cacheSet`/`describe` sin uso.
- [X] T013 [P] Crear `back/src/shared/cache/app-cache.service.spec.ts` con un `Keyv` falso y un `cache-manager` falso: `get` devuelve el valor en un acierto, `undefined` en un fallo, `undefined` sin lanzar cuando `keyv.get` rechaza (y loguea `warn`); `set`/`del` no lanzan cuando fallan; `ping` rechaza si el cliente falla. Un test con `Keyv` real en memoria (sin Redis) comprueba que lo escrito por `cache-manager` (`set`) se lee por `AppCache.get` (mismo namespace y serialización, plan "Implementation Notes").
- [X] T014 Agregar a `back/.dependency-cruiser.cjs` las reglas `cache-only-through-app-cache` (desde `^src/` salvo `^src/shared/cache/` hacia `node_modules/(@nestjs/cache-manager|cache-manager|keyv|@keyv)/`, solo tiempo de ejecución) y `prom-client-only-in-shared-metrics` (desde `^src/` salvo `^src/shared/metrics/` hacia `node_modules/prom-client/`), con su comentario citando el §7 y research #9 de la spec 19.
- [X] T015 Correr `npm test` (incluye arquitectura) y `npm run test:e2e -- players ranking packs quotes admin` en `back/` con Redis y PostgreSQL en pie: todo verde, sin cambios de comportamiento.

**Checkpoint**: la caché pasa por `AppCache`, el registro existe y la arquitectura lo impone.

---

## Phase 3: User Story 1 - Saber si el servicio vive y si puede atender (Priority: P1) 🎯 MVP

**Goal**: `/health/live`, `/health/ready` y `/health` con base crítica y caché no crítica (FR-001 a FR-007).

**Independent Test**: todo en pie → 200 `up`; caché caída → 200 `degraded`; base caída o colgada → 503 `down` en < 2 s; `/health/live` siempre 200.

### Tests for User Story 1

- [X] T016 [P] [US1] Crear `back/src/modules/monitoring/monitoring.model.spec.ts`: `aggregate` (database down → `down`; solo cache down → `degraded`; ambas up → `up`; ambas down → `down`), `withTimeout` (resuelve, rechaza, vence con `timeout` usando timers falsos), `reasonOf` (vencimiento → `timeout`; `ECONNREFUSED`, `ENOTFOUND`, `ETIMEDOUT`, cliente cerrado → `unreachable`; otro → `error`) y que el `DependencyCheck` de un fallo no incluye el mensaje original.
- [X] T017 [P] [US1] Crear `back/test/monitoring.e2e-spec.ts` (mismo arranque que `back/test/audit.e2e-spec.ts`, con `createLogCapture` de `back/test/support/log-capture.ts`), bloque `describe('salud')`: escenarios 1–5 de US1 sobreescribiendo `MonitoringRepository.pingDatabase` (rechaza / nunca resuelve) y `AppCache.ping` (rechaza); `/health` devuelve el mismo cuerpo y código que `/health/ready`; la respuesta valida contra `HealthReport` de `contracts/monitoring.openapi.yaml` (sin campos extra, sin hosts ni mensajes); con base colgada responde en < 2000 ms (SC-002); ninguna línea `audit` para `/health*` (FR-016).

### Implementation for User Story 1

- [X] T018 [P] [US1] Crear `back/src/modules/monitoring/monitoring.model.ts` (puro, sin Nest): tipos `DependencyName`, `DependencyStatus`, `HealthStatus`, `DependencyCheck`; `aggregate(checks)` (data-model §3); `withTimeout(promise, ms)` que resuelve `{ ok: true, durationMs }` o `{ ok: false, reason, durationMs }` sin lanzar; `reasonOf(error)`; constante `DEFAULT_HEALTH_CHECK_TIMEOUT_MS = 1000` y `DEPENDENCIES = [{ name: 'database', critical: true }, { name: 'cache', critical: false }]`.
- [X] T019 [P] [US1] Crear `back/src/modules/monitoring/dto/health-response.dto.ts` con `HealthReportDto`, `DependencyCheckDto` y `LivenessReportDto` decorados con `@ApiProperty` (enums `up|degraded|down`, `up|down`, `timeout|unreachable|error`, `reason` opcional) según `contracts/monitoring.openapi.yaml`.
- [X] T020 [US1] Crear `back/src/modules/monitoring/monitoring.repository.ts` con `pingDatabase(): Promise<void>` que ejecuta `select 1` por MikroORM (`MikroORM` o `EntityManager` inyectado; preferir `orm.checkConnection()` y lanzar si `ok` es `false`). Comprobar a mano con PostgreSQL detenido que rechaza o que el tope de `withTimeout` lo corta (research #7).
- [X] T021 [US1] Crear `back/src/modules/monitoring/monitoring.service.ts`: `liveness()` → `{ status: 'up', timestamp }` sin tocar dependencias; `readiness()` corre `pingDatabase` y `AppCache.ping` en paralelo con `withTimeout(HEALTH_CHECK_TIMEOUT_MS ?? 1000)`, arma los `DependencyCheck` (`durationMs` con 1 decimal) y el `HealthReport` con `aggregate`; sin reutilizar resultados (FR-006).
- [X] T022 [US1] Crear `back/src/modules/monitoring/monitoring.controller.ts` con `@Controller()` en la raíz, `@ApiTags('Health')` y `@SkipAudit('sonda consultada cada pocos segundos por orquestadores (spec 19 FR-016)')` en la clase: `GET health/live`, `GET health/ready` y `GET health` (los dos últimos con `@Res({ passthrough: true })` → `res.status(report.status === 'down' ? 503 : 200)`); `@ApiOperation` y `@ApiResponse` 200/503 con los DTOs (FR-018). Sin `ApiErrorFilter` ni guards de límite en la clase.
- [X] T023 [US1] Crear `back/src/modules/monitoring/monitoring.module.ts` (controller, service, repository) y registrarlo en `back/src/app.module.ts`.
- [X] T024 [US1] En `back/src/app.controller.ts` actualizar el comentario de `GET /` para remitir a `/health/live` y `/health/ready` como sondas de monitoreo, sin cambiar el contrato.

**Checkpoint**: US1 se prueba sola con `npm run test:e2e -- monitoring` y la sección 2 de `quickstart.md`.

---

## Phase 4: User Story 2 - Medir latencia y tasa de error de la API (Priority: P1)

**Goal**: `/metrics` con clave administrativa y métricas HTTP por ruta plantilla (FR-008 a FR-011, FR-015 a FR-017, FR-019).

**Independent Test**: tráfico a `/players/:id`, a una ruta inexistente y a endpoints que fallan con 4xx y 5xx → una serie por ruta plantilla, `unmatched`, `error_code`; `/metrics` sin clave → 401.

### Tests for User Story 2

- [X] T025 [P] [US2] Crear `back/src/shared/metrics/http-metric-labels.spec.ts`: ruta `null` → `unmatched`; `finished: false` → `status_code: 'aborted'` y sin observación de duración; `errorCode` ausente → `none`; status < 400 no cuenta como error; método en mayúsculas.
- [X] T026 [P] [US2] Crear `back/src/shared/metrics/http-metrics.middleware.spec.ts` con `req`/`res` falsos (EventEmitter): `finish` y `close` juntos observan una sola vez; sin `AuditContext` o con `skipMetrics` no observa; si `MetricsService` lanza, el middleware no lanza; micro-benchmark de 10.000 observaciones con mediana < 0,05 ms por pedido (SC-004).
- [X] T027 [US2] Agregar a `back/test/monitoring.e2e-spec.ts` el bloque `describe('métricas HTTP')`: escenarios 1–6 de US2 (N ids distintos → una serie `/players/:id`; 4xx y 5xx con `error_code` de un controller con `ApiErrorFilter`; caminos inexistentes → una serie `unmatched`; las sondas y `/metrics` no aparecen en las métricas ni en la auditoría; `/metrics` sin clave o con clave incorrecta → 401 con `{ code, message, correlationId }` y sin métricas; con clave → 200 y `content-type` de Prometheus); SC-005: 10.000 pedidos a ids y caminos distintos y la cantidad de series `player_market_http_requests_total` no supera rutas × métodos × códigos observados.

### Implementation for User Story 2

- [X] T028 [P] [US2] Crear `back/src/shared/metrics/skip-http-metrics.decorator.ts` con `SKIP_HTTP_METRICS_KEY` y `SkipHttpMetrics(reason)` (motivo obligatorio, igual que `SkipAudit` en `back/src/shared/logging/skip-audit.decorator.ts`).
- [X] T029 [US2] Agregar `skipMetrics: boolean` (default `false`) a `AuditContext` en `back/src/shared/logging/audit-context.ts` y anotarlo en `back/src/shared/logging/audit-context.guard.ts` con `reflector.getAllAndOverride(SKIP_HTTP_METRICS_KEY, [handler, class])`; ajustar los tests existentes de la auditoría si construyen el contexto a mano (data-model §7).
- [X] T030 [P] [US2] Crear `back/src/shared/metrics/http-metric-labels.ts` (puro): `httpMetricLabels({ method, route, status, finished, errorCode })` → `{ method, route, status_code, error_code, observeDuration, isError }` (data-model §6, research #3).
- [X] T031 [US2] En `back/src/shared/metrics/metrics.service.ts` definir `player_market_http_requests_total` (counter: `method`, `route`, `status_code`), `player_market_http_request_duration_seconds` (histogram: `method`, `route`; buckets `0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10`) y `player_market_http_errors_total` (counter: `method`, `route`, `status_code`, `error_code`) en el registro propio, y un método `observeHttpRequest(labels, durationSeconds)` (contracts/metrics-catalog.md).
- [X] T032 [US2] Crear `back/src/shared/metrics/http-metrics.middleware.ts`: guarda `process.hrtime.bigint()` al entrar; en `finish`/`close` (una sola vez, marca local) lee `getAuditContext(res)`; si no hay contexto o `skipMetrics`, no mide; si no, calcula etiquetas con `httpMetricLabels` (`finished = res.writableFinished`) y llama a `observeHttpRequest`; todo en `try/catch` silencioso (FR-019).
- [X] T033 [US2] Hacer que `back/src/shared/metrics/metrics.module.ts` implemente `NestModule` y aplique `HttpMetricsMiddleware` con `forRoutes('*')`.
- [X] T034 [US2] En `back/src/modules/monitoring/monitoring.controller.ts` agregar `@SkipHttpMetrics('sondas y recolector de Prometheus (spec 19 FR-016)')` a la clase y el handler `GET metrics` con `@UseGuards(ApiKeyGuard)`, `@UseFilters(ApiErrorFilter)`, `@ApiTags('Metrics')`, `@ApiSecurity(SWAGGER_API_KEY_SCHEME)`, `@ApiProduces('text/plain')`, `@ApiResponse` 200/401 y descripción que lo distingue de `GET /admin/metrics`; responde `res.type(contentType)` con el texto de `MonitoringService.renderMetrics()`, que delega en `MetricsService.render()`. Si US1 no está hecha, crear antes el controller, el service y el módulo de T021–T023 vacíos de sondas.

**Checkpoint**: US1 y US2 funcionan solas; Prometheus ya puede leer `/metrics` con la clave.

---

## Phase 5: User Story 3 - Ver la efectividad de la caché y el estado de las dependencias (Priority: P2)

**Goal**: lecturas de caché por área y resultado, e indicador de dependencias (FR-012, FR-013).

**Independent Test**: ranking dos veces (miss, hit), luego lecturas que fallan (error, el pedido responde 200); tras una verificación con la caché caída, `dependency_up{dependency="cache"} 0` y `database 1`.

### Tests for User Story 3

- [X] T035 [P] [US3] Ampliar `back/src/shared/cache/app-cache.service.spec.ts`: cada `get` incrementa `player_market_cache_reads_total{area, result}` una sola vez con el resultado correcto (leer el registro de un `MetricsService` real).
- [X] T036 [US3] Agregar a `back/test/monitoring.e2e-spec.ts` el bloque `describe('caché y dependencias')`: limpiar la clave del ranking, dos `GET /ranking/players` → `miss` 1 y `hit` 1 en `area="ranking"`; sobreescribir `APP_CACHE_KEYV` con un `Keyv` cuyo `get` rechaza → `GET /ranking/players` responde 200 y suma `result="error"`; con `AppCache.ping` rechazando, tras `GET /health/ready` → `player_market_dependency_up{dependency="cache"} 0` y `{dependency="database"} 1`.

### Implementation for User Story 3

- [X] T037 [US3] En `back/src/shared/metrics/metrics.service.ts` definir `player_market_cache_reads_total` (counter: `area`, `result`) y `player_market_dependency_up` (gauge: `dependency`), con métodos `recordCacheRead(area, result)` y `setDependencyUp(name, up)`.
- [X] T038 [US3] En `back/src/shared/cache/app-cache.service.ts` inyectar `MetricsService` y hacer que `record(area, result)` llame a `recordCacheRead` (dentro de `try/catch`: medir no hace fallar la lectura).
- [X] T039 [US3] En `back/src/modules/monitoring/monitoring.service.ts` llamar a `MetricsService.setDependencyUp` por cada verificación de `readiness()` (FR-013).

**Checkpoint**: US1–US3 completas; la spec 20 ya puede medir latencia y efectividad de la caché del ranking.

---

## Phase 6: User Story 4 - Prometheus local listo para la demo (Priority: P3)

**Goal**: Prometheus a pedido en el entorno de contenedores, leyendo `/metrics` con la clave (FR-020, SC-006).

**Independent Test**: `docker compose --profile monitoring up -d` y el backend corriendo → objetivo `back` en UP en `http://localhost:9090/targets` y la consulta de p95 por ruta devuelve datos.

### Implementation for User Story 4

- [X] T040 [P] [US4] Crear `back/monitoring/prometheus.yml`: `global.scrape_interval: 5s`; job `back` con `metrics_path: /metrics`, objetivo `host.docker.internal:3000` y `http_headers: { x-api-key: { files: [/run/secrets/admin_api_key] } }` (Prometheus 3). Sin la clave escrita.
- [X] T041 [US4] Agregar a `back/docker-compose.yml` el servicio `prometheus` (`prom/prometheus:v3`, `profiles: [monitoring]`, puerto `9090:9090`, volumen de `./monitoring/prometheus.yml` en `/etc/prometheus/prometheus.yml:ro`, `extra_hosts: ["host.docker.internal:host-gateway"]`, `secrets: [admin_api_key]`) y el secreto de nivel superior `admin_api_key` con `environment: ADMIN_API_KEY`. Comprobar que `docker compose up -d` sin perfil sigue levantando solo PostgreSQL y Redis.
- [X] T042 [US4] Verificar que compose resuelve `ADMIN_API_KEY` desde `back/.env` para el secreto; si no, cambiar el secreto a `file: ./monitoring/admin-api-key` y agregar `monitoring/admin-api-key` a `back/.gitignore` (research #10). Dejar escrita la variante elegida para el README (T044).
- [X] T043 [US4] Validar a mano la sección 4 de `.specify/specs/19-monitoreo-actuator-prometheus/quickstart.md`: objetivo UP y consulta de p95 con datos.

**Checkpoint**: todas las historias funcionan; la demo arranca con un comando.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T044 [P] En `back/README.md` agregar la sección "Monitoreo" (FR-021): sondas y sus estados (`up`/`degraded`/`down`, 200/503), `HEALTH_CHECK_TIMEOUT_MS`, `/metrics` con `x-api-key`, el catálogo de `contracts/metrics-catalog.md` (nombre, tipo, etiquetas, qué mide), las consultas PromQL de p95 y tasa de error, la nota de dos lecturas por consulta en `players`/`packs`/`quotes`, y cómo levantar Prometheus con el perfil `monitoring`. En la sección "Observability" aclarar que NestJS Observe es opcional e independiente; en "Auditoría de web-services" mencionar `@SkipHttpMetrics` junto a `@SkipAudit`; aclarar la diferencia entre `/metrics` y `/admin/metrics`.
- [X] T045 [P] Revisar en `http://localhost:3000/api` que los cuatro endpoints aparecen bajo *Health* y *Metrics*, `/metrics` con el esquema `adminApiKey` y las respuestas 200/503 de salud con su esquema (FR-018).
- [X] T046 Correr en `back/` `npm run lint`, `npm test` y `npm run test:e2e`: todo verde (incluye la auditoría de la spec 18 y el test de arquitectura).
- [X] T047 Recorrer `.specify/specs/19-monitoreo-actuator-prometheus/quickstart.md` completo (secciones 2 a 5) y anotar cualquier diferencia.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (T001)** → **Foundational (T002–T015)** → historias.
- **US1 (Phase 3)**: depende de Foundational (`AppCache.ping`).
- **US2 (Phase 4)**: depende de Foundational (registro). Comparte `monitoring.controller.ts` con US1: si se hace antes, crea el esqueleto (T034).
- **US3 (Phase 5)**: depende de Foundational; T039 toca `monitoring.service.ts` de US1; T036 lee `/metrics` de US2.
- **US4 (Phase 6)**: necesita `/metrics` (US2) para el objetivo UP; los archivos de config se pueden escribir antes.
- **Polish (Phase 7)**: al final.

### Within Each Phase

- T005 antes que T006 y T008–T012; T007 después de T004 y T006; T014 después de T007–T012 (si no, la regla nueva falla).
- US1: T018–T019 → T020 → T021 → T022 → T023.
- US2: T028 → T029; T030 → T031 → T032 → T033; T034 al final.
- US3: T037 → T038, T039.
- Los tests de cada historia se escriben primero y fallan antes de implementar.

### Parallel Opportunities

- Foundational: T002 y T003 juntos; T008–T012 (cinco services, archivos distintos) y T013 juntos.
- US1: T016, T017, T018 y T019 juntos.
- US2: T025, T026, T028 y T030 juntos.
- US4: T040 en cualquier momento.
- Polish: T044 y T045 juntos.

---

## Parallel Example: Foundational

```text
Task: "Migrar ranking.service.ts a AppCache (T008)"
Task: "Migrar player.service.ts a AppCache (T009)"
Task: "Migrar packs.service.ts a AppCache (T010)"
Task: "Migrar quotes.service.ts a AppCache (T011)"
Task: "Migrar admin.service.ts a AppCache (T012)"
Task: "Crear app-cache.service.spec.ts (T013)"
```

## Parallel Example: User Story 1

```text
Task: "monitoring.model.spec.ts (T016)"
Task: "monitoring.e2e-spec.ts, bloque salud (T017)"
Task: "monitoring.model.ts (T018)"
Task: "dto/health-response.dto.ts (T019)"
```

---

## Implementation Strategy

### MVP First (User Story 1)

1. T001 y Phase 2 (incluye la migración a `AppCache`, que ya corrige lecturas colgadas con Redis caído).
2. Phase 3: sondas de salud.
3. **Validar**: `npm run test:e2e -- monitoring` y quickstart §2.

### Incremental Delivery

1. Foundational → sin cambios visibles, todo verde (T015).
2. US1 → sondas (Actuator).
3. US2 → `/metrics` con latencia y errores (Prometheus): habilita la spec 20.
4. US3 → caché y dependencias.
5. US4 → Prometheus local para la demo.

---

## Notes

- [P] = otro archivo y sin dependencias pendientes.
- Medir nunca cambia respuestas ni hace fallar un pedido (FR-019): todo lo que mide va en `try/catch`.
- Ninguna etiqueta con ids, emails ni caminos crudos (FR-015).
- Commit por tarea o grupo lógico.
