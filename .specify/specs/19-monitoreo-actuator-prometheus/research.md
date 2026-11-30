# Research: Monitoreo — health checks y métricas Prometheus

**Feature**: 19-monitoreo-actuator-prometheus | **Date**: 2026-11-25

Hallazgos verificados contra el código y `node_modules` del backend (NestJS 12, cache-manager
7.2.9, keyv 5.6.0, @keyv/redis 5.1.6 sobre @redis/client 5, MikroORM 7).

---

## 1. Health checks: implementación propia, sin `@nestjs/terminus`

**Decision**: las sondas se implementan en un módulo `monitoring` propio. La agregación
(crítica / no crítica → `up` | `degraded` | `down`) es una función pura en `monitoring.model.ts`.
No se agrega `@nestjs/terminus`.

**Rationale**:
- El requisito central de la spec es que Redis sea **no crítico** (FR-004: caché caída → 200
  `degraded`). `HealthCheckService.check()` de terminus responde 503 en cuanto un indicador
  falla; no tiene noción de dependencia no crítica ni de estado `degraded`. Para cumplir FR-004
  con terminus habría que hacer que el indicador de caché informe `up` estando caído (mentir en el
  detalle) o no usar `HealthCheckService`, y entonces de terminus solo quedan los helpers
  `up()`/`down()`, que son triviales.
- El contrato de respuesta de la spec (estado global de tres valores, `durationMs` y `reason` por
  dependencia) no es el de terminus (`status: ok|error`, `info`, `error`, `details`): igual habría
  que transformarlo.
- El indicador de MikroORM de terminus requiere `@mikro-orm/nestjs`, que el proyecto no usa
  (`DatabaseModule` crea `MikroORM` a mano).
- Una dependencia menos que justificar por la cláusula de librerías utilitarias (§2).

**Alternatives considered**:
- *`@nestjs/terminus` 12.2.0* (compatible con Nest 12; el plan de la Entrega 3 lo nombra como
  "equivalente Nest de Actuator"): descartado por lo de arriba. Es un desvío del texto del plan de
  la entrega, no de la spec (la spec deja la librería al plan). Si el tribunal exige ver terminus,
  se puede envolver la agregación propia en un indicador de terminus sin cambiar el contrato.
- *Indicador de caché siempre `up` con un campo `degraded`*: descartado, el detalle mentiría.

---

## 2. Métricas: `prom-client` con un `Registry` propio inyectado

**Decision**: `prom-client` ^15 (15.1.3, Node ≥ 20). Un `Registry` **propio** (no el global
`register`), creado en un provider de `shared/metrics/` y compartido por inyección. Las métricas
por defecto se registran con `collectDefaultMetrics({ register, prefix })`.

**Rationale**:
- Es el cliente de referencia de Prometheus para Node y el que nombra el plan de la entrega.
- El registro global falla con "metric already registered" cuando los e2e crean más de una app
  en el mismo proceso de Jest; un registro por app lo evita y aísla los tests.
- Formato de exposición de texto estándar (`registry.metrics()`, `registry.contentType`).

**Alternatives considered**: OpenTelemetry SDK + exporter Prometheus (mucho más grande; trazas
fuera de alcance); NestJS Observe (servicio externo con credenciales, no expone `/metrics`;
sigue siendo opcional e independiente).

---

## 3. Captura de métricas HTTP: middleware que reutiliza el contexto de la auditoría

**Decision**: `HttpMetricsMiddleware` (Express, `forRoutes('*')`) en `shared/metrics/`. Arranca
el cronómetro al entrar y registra en `finish`/`close` (una sola vez). Lee la plantilla de ruta,
el código de error del dominio y las exclusiones del `AuditContext` de la spec 18
(`res.locals.audit`), que ya completan `AuditContextGuard` y `ApiErrorFilter`.

**Rationale**:
- El input pedía "vía interceptor", pero un interceptor no corre cuando un guard, la validación o
  el ruteo rechazan el pedido (mismo hallazgo que la spec 18, research #1). FR-009/FR-010 exigen
  contar todos los pedidos, incluidos 401, 429 y 404.
- La spec 18 ya resolvió cómo saber la plantilla (`/players/:id`) aun cuando un guard rechaza y
  cómo obtener el `code` del error. Reusarlo evita un segundo guard global y otra anotación en
  `ApiErrorFilter`.
- El contexto se lee en `finish`, no al entrar: el orden de los middlewares no importa.

**Reglas de etiquetado** (función pura `httpMetricLabels`, testeable sin Nest):
- `route`: `context.route`; si es `null` (404 de ruteo), `unmatched` (FR-011).
- `status_code`: el código numérico; si la conexión se cerró antes de terminar la respuesta
  (`res.writableFinished === false`), `aborted`, coherente con el `outcome: aborted` de la spec 18.
- `error_code`: `context.errorCode` o `none`. Los códigos salen de `ApiErrorFilter` (conjunto
  cerrado del dominio, p. ej. `INSUFFICIENT_CREDITS`, `RATE_LIMITED`). Ese filtro se aplica solo
  en los controllers que lo declaran con `@UseFilters` (los de 05–07 conservan el formato por
  defecto de Nest): en el resto el error se distingue por `status_code` y `error_code` es `none`,
  que es lo que pide FR-010 ("cuando la respuesta lo trae").
- Sin contexto de auditoría (rutas de Swagger `/api*`, ya excluidas de la auditoría): no se mide.
  Son documentación, no API.
- El histograma solo observa pedidos terminados (no `aborted`): el tiempo hasta un corte del
  cliente no es latencia del servidor.

**Alternatives considered**: interceptor global (no ve rechazos); middleware independiente que
resuelva la ruta con el router de Express (duplica lo que ya hace el guard de contexto de la
spec 18 y no ve el `code` del dominio).

---

## 4. Exclusión de las sondas y `/metrics`

**Decision**: el controller de monitoreo lleva `@SkipAudit(motivo)` (spec 18) y un decorador
nuevo `@SkipHttpMetrics(motivo)` en `shared/metrics/`. `AuditContextGuard` lee también esa
metadata y la anota en un campo nuevo `skipMetrics` del `AuditContext`.

**Rationale**: mismo patrón que la spec 18 (exclusión visible junto al endpoint, con motivo,
FR-016). Dos decoradores porque son dos decisiones distintas: excluir de la auditoría no implica
excluir de las métricas. El guard global corre antes que `ApiKeyGuard`, así que un 401 de
`/metrics` también queda excluido.

**Alternatives considered**: lista de rutas excluidas por prefijo (`/health`, `/metrics`) como
`AUDIT_EXCLUDED_PATH_PREFIXES`: menos visible y frágil ante rutas nuevas; un solo decorador
`@SkipTelemetry`: mezcla dos decisiones.

---

## 5. Redis caído hoy: los errores son invisibles y las lecturas pueden colgarse

**Hallazgos** (verificados en `node_modules`):
- `cache-manager` 7 atrapa cualquier error de `store.get` y devuelve `undefined`; solo emite un
  evento `get` con `error`. Para el service, un error de Redis es indistinguible de un fallo de
  caché. Los `try/catch` de `cacheGet` en ranking, packs, quotes y admin nunca se disparan.
- Antes de eso, `KeyvRedis` y `Keyv` tienen `throwOnErrors: false` por defecto: los dos atrapan el
  error del comando, emiten `error` y devuelven `undefined`, así que ni siquiera `cache-manager`
  lo ve. (Un fallo de conexión sale de `KeyvRedis.getClient()` fuera de su `try`, pero lo atrapa
  `Keyv`.)
- `cache-manager` no emite ningún evento en un fallo (miss): con eventos no se pueden contar fallos.
- `@redis/client` encola los comandos mientras reconecta (`disableOfflineQueue: false` por
  defecto): si Redis se cae con la app corriendo, una lectura puede quedar esperando la
  reconexión en lugar de fallar. Contradice el §3 Resiliencia y afecta la medición de la spec 20.
- `PlayerService` usa `cache.get`/`cache.set` sin `try/catch` (hoy no falla solo porque
  `cache-manager` traga los errores).

**Decision**: un servicio compartido `AppCache` en `shared/cache/` es el único acceso a la caché:
- `get(area, key)` lee **directamente del `Keyv`** (el mismo que usa `cache-manager`, misma
  serialización y namespace), con `throwOnErrors: true` en `Keyv` y en `KeyvRedis`, así distingue acierto, fallo
  y error; nunca lanza: ante error devuelve `undefined` y registra `warn` (el comportamiento de
  hoy).
- `set` y `del` siguen pasando por `cache-manager` (TTL), envueltos para no lanzar nunca.
- El cliente Redis se crea con `disableOfflineQueue: true` y `socket.connectTimeout`: con Redis
  caído las lecturas fallan enseguida y el pedido sigue desde la base (§3).
- `ping()` para la sonda de disponibilidad (cliente de `KeyvRedis`, `PING`).
- `CacheModule.registerAsync` sale de `app.module.ts` y pasa a `AppCacheModule` (global), que crea
  el `Keyv` explícito (Nest lo usa tal cual si ya es una instancia de `Keyv`).

**Rationale**: es la única forma de cumplir FR-012 (aciertos, fallos **y errores**) con datos
reales, y de hacer que "toda lectura" se cuente sin depender de que cada service se acuerde: una
regla de arquitectura (research #9) prohíbe importar `@nestjs/cache-manager`, `cache-manager`,
`keyv` y `@keyv/redis` fuera de `shared/cache/`. Los cinco services pierden su `cacheGet`/
`cacheSet` duplicados.

**Alternatives considered**:
- *Escuchar los eventos de `cache-manager`*: no hay evento de miss y los errores no llegan sin
  `throwOnErrors`; con concurrencia no se puede asociar un evento a una lectura.
- *Contar en cada `cacheGet` de cada service*: no ve errores (research de arriba) y no impide que
  una lectura nueva quede sin contar.
- *Timeout por lectura en `AppCache`*: no hace falta con `disableOfflineQueue`; se reevalúa en la
  spec 20 si las mediciones lo piden.

---

## 6. Áreas de caché

**Decision**: tipo cerrado `CacheArea = 'ranking' | 'players' | 'packs' | 'quotes' | 'admin'`
definido una vez en `shared/cache/cache-area.ts`. Cada service pasa su área en cada lectura.
Las lecturas de las claves de versión (`players`, `packs`, `quotes` invalidan por versión) se
cuentan en el área de su service: FR-012 pide contar toda lectura. La documentación aclara que en
esas áreas una consulta hace dos lecturas (versión + dato), así que su tasa de aciertos se lee
con eso en mente; ranking y admin no usan versión.

**Alternatives considered**: deducir el área del prefijo de la clave (una tabla de prefijos que se
desincroniza en silencio); una etiqueta extra `kind=version|value` (más series, sin pedido
explícito; se puede agregar en la spec 21).

---

## 7. Verificación de dependencias y tiempos máximos

**Decision**:
- **PostgreSQL**: `MonitoringRepository.pingDatabase()` ejecuta `select 1` por la conexión de
  MikroORM (`orm.checkConnection()` o `em.getConnection().execute('select 1')`; se elige el que
  no espere el `acquireConnectionTimeout` del pool, a verificar en la implementación).
- **Redis**: `AppCache.ping()`.
- Cada verificación corre con un tope (`HEALTH_CHECK_TIMEOUT_MS`, por defecto 1000 ms) vía una
  función pura `withTimeout`; las dos corren en paralelo, así la sonda responde en ~1 s aunque
  ambas cuelguen (FR-005, SC-002). Al vencer: `down` con `reason: timeout`. Un rechazo: `down` con
  `reason: unreachable` (error de conexión) o `error` (cualquier otro). Nunca se copia el mensaje
  del driver (FR-007).
- Sin reutilizar resultados (FR-006, clarificación 2). La promesa que colgó sigue en segundo plano
  hasta que el driver la resuelva; con un recolector cada 5 s y un pool que espera como mucho
  60 s, el peor caso es una docena de verificaciones pendientes: aceptable y documentado.
- Cada verificación actualiza el indicador `dependency_up` (FR-013).

---

## 8. Endpoints y forma de respuesta

**Decision**: un `MonitoringController` con `@Controller()` en la raíz (el backend no usa prefijo
global):

| Ruta | Acceso | Respuesta |
|------|--------|-----------|
| `GET /health/live` | público | 200 `{ status: 'up', timestamp }`, sin tocar dependencias |
| `GET /health/ready` | público | 200 `up`/`degraded` o 503 `down`, con `checks` por dependencia |
| `GET /health` | público | idéntico a `/health/ready` (clarificación 3) |
| `GET /metrics` | `ApiKeyGuard` + `ApiErrorFilter` | 200 `text/plain; version=0.0.4` o 401 con el formato de error de la API |

El código 503 se fija con `@Res({ passthrough: true })` y el mismo DTO de cuerpo: una
`ServiceUnavailableException` pasaría por el formato de error y perdería el detalle. `GET /` no
cambia (su comentario pasa a apuntar a las sondas nuevas).

Contratos en [contracts/monitoring.openapi.yaml](./contracts/monitoring.openapi.yaml).

---

## 9. Arquitectura (spec 17)

**Decision**:
- `src/modules/monitoring/` con sus cinco elementos (`module`, `controller`, `service`,
  `repository`, `dto/`) y `monitoring.model.ts` puro (agregación, `withTimeout`, motivo genérico).
  El repository hace el `select 1`: es la única pieza que toca el ORM.
- Lo transversal va a `shared/`: `shared/metrics/` (registro, métricas HTTP, middleware,
  decorador) y `shared/cache/` (`AppCache`, áreas, módulo). Ninguno importa `modules/`
  (regla `shared-no-modules`).
- Dos reglas nuevas en `.dependency-cruiser.cjs`:
  - `cache-only-through-app-cache`: fuera de `src/shared/cache/` no se importan
    `@nestjs/cache-manager`, `cache-manager`, `keyv` ni `@keyv/redis` (en tiempo de ejecución).
  - `prom-client-only-in-shared-metrics`: `prom-client` solo desde `src/shared/metrics/`.

**Alternatives considered**: todo en `shared/monitoring/` sin módulo de dominio: el §7 pide que
los controllers vivan en `modules/`.

---

## 10. Prometheus local

**Decision**: servicio `prometheus` (`prom/prometheus:v3`, puerto 9090) en `back/docker-compose.yml`
con `profiles: [monitoring]`, configuración versionada en `back/monitoring/prometheus.yml`:
- objetivo `host.docker.internal:3000` (con `extra_hosts: host.docker.internal:host-gateway` para
  Linux), `scrape_interval: 5s`, `metrics_path: /metrics`;
- la clave va en el encabezado `x-api-key` con `http_headers.x-api-key.files` (Prometheus 3),
  leída de un secreto de compose cuyo origen es la variable `ADMIN_API_KEY` del entorno
  (`secrets.admin_api_key.environment`). Ningún archivo versionado contiene la clave (FR-020).
  Si la versión de compose no resuelve la variable desde `back/.env`, el fallback es un archivo
  ignorado por git (`back/monitoring/admin-api-key`), documentado en el README.

Sin Grafana ni reglas de alerta (Assumptions).

---

## 11. Pruebas

**Decision**:
- **Unitarias puras**: agregación y motivos (`monitoring.model.spec.ts`), etiquetas HTTP
  (`http-metric-labels.spec.ts`), `AppCache` con un `Keyv` falso que acierta, falla y lanza.
- **e2e** `test/monitoring.e2e-spec.ts` con supertest:
  - US1: dependencias reales en pie; caché caída con `AppCache.ping` sobreescrito para rechazar;
    base caída y base colgada sobreescribiendo `MonitoringRepository.pingDatabase` (rechaza / nunca
    resuelve → 503 en < 2 s).
  - US2: N pedidos a `/players/:id` con ids distintos → una serie; 4xx y 5xx con `error_code`;
    rutas inexistentes → `unmatched`; `/metrics` sin clave → 401; las sondas no aparecen en las
    métricas ni en la auditoría (destino de logs en memoria de la spec 18).
  - US3: ranking miss → hit; con lecturas que fallan → `error` y el pedido responde 200.
  - SC-005: 10.000 pedidos a ids y caminos distintos → la cantidad de series HTTP no crece.
- **Arquitectura**: las reglas nuevas en el test de la spec 17.
- **SC-004** (< 1 ms en la mediana): el histograma mide el tiempo total, no el costo del
  middleware. Se verifica con un micro-benchmark del registro de un pedido (`finish` simulado,
  10.000 iteraciones) en el spec del middleware.
