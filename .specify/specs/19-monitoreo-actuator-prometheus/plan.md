# Implementation Plan: Monitoreo — health checks y métricas Prometheus

**Branch**: `dev` | **Date**: 2026-11-25 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `.specify/specs/19-monitoreo-actuator-prometheus/spec.md`

## Summary

El backend expone sondas de salud (`/health/live`, `/health/ready` y `/health` igual a ready) que
distinguen base de datos crítica de caché no crítica (`up` / `degraded` / `down`), y un
`/metrics` protegido con la clave administrativa en formato Prometheus: latencia y errores HTTP
por ruta, lecturas de caché por área, estado de dependencias y métricas del proceso. Un
Prometheus local opcional lo lee para la demo y para medir el antes/después de la spec 20.

Enfoque técnico:

1. **Salud** (research #1, #7, #8): módulo de dominio `monitoring`; agregación y topes en
   `monitoring.model.ts` puro; `select 1` en el repository y `PING` por `AppCache`, en paralelo y
   con tope de 1 s. Sin `@nestjs/terminus`: no admite dependencias no críticas.
2. **Métricas HTTP** (research #2, #3, #4): `prom-client` con un `Registry` propio inyectado;
   `HttpMetricsMiddleware` que lee plantilla de ruta y código de error del `AuditContext` de la
   spec 18 en `finish`/`close`; `@SkipHttpMetrics(motivo)` para las sondas y `/metrics`.
3. **Caché** (research #5, #6): `AppCache` en `shared/cache/` pasa a ser el único acceso a Redis.
   Lee del `Keyv` con `throwOnErrors` para distinguir acierto/fallo/error (hoy los errores se
   tragan en tres capas) y el cliente usa `disableOfflineQueue` para no colgar lecturas con Redis
   caído. Los cinco services migran a él.
4. **Arquitectura** (research #9): dos reglas nuevas de dependency-cruiser que obligan a pasar por
   `AppCache` y a usar `prom-client` solo desde `shared/metrics/`.
5. **Prometheus local** (research #10): servicio con perfil `monitoring` en compose, clave por
   secreto desde el entorno.

## Technical Context

**Language/Version**: TypeScript 6 (estricto), Node.js 24.

**Primary Dependencies**: NestJS 12 (Express), MikroORM 7, cache-manager 7 + keyv 5 + @keyv/redis
5 (ya presentes). **Nueva**: `prom-client` ^15.

**Storage**: N/A. Métricas en memoria del proceso; sin tablas ni migraciones.

**Testing**: Jest. Unitarios puros (modelo de salud, etiquetas HTTP, `AppCache` con `Keyv` falso);
e2e con supertest sobreescribiendo los pings para simular caídas; test de arquitectura de la
spec 17 con dos reglas nuevas.

**Target Platform**: servidor Node (Docker/local), una sola instancia. Prometheus 3 en compose.

**Project Type**: web application (`/back` + `/front`); la feature toca solo `/back`.

**Performance Goals**: < 1 ms agregado a la mediana de un endpoint de lectura (SC-004); sondas
de disponibilidad < 2 s con dependencias colgadas (SC-002).

**Constraints**: sin cambios en respuestas, códigos ni encabezados de endpoints existentes
(FR-019); medir nunca hace fallar un pedido; etiquetas solo de conjuntos acotados (FR-015);
la clave administrativa nunca en archivos versionados (FR-020).

**Scale/Scope**: 4 endpoints nuevos; 5 services migran a `AppCache` (ranking, player, packs,
quotes, admin); 2 archivos de logging de la spec 18 se tocan (`audit-context.ts`,
`audit-context.guard.ts`); 1 servicio nuevo en compose.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principio | Estado | Nota |
|-----------|--------|------|
| §2 Stack | ✅ | `prom-client` entra por la cláusula de librerías utilitarias: no compite con ningún pilar, resuelve un problema que ningún pilar cubre (exposición de métricas) y se justifica en Complexity Tracking. Redis, MikroORM y PostgreSQL siguen siendo los pilares. |
| §3 Capas | ✅ | Controller → service → repository en `modules/monitoring/`; el ORM solo en el repository; lo transversal en `shared/`. |
| §3 Resiliencia | ✅ | Refuerza: con Redis caído la sonda informa `degraded`, no saca la instancia; `disableOfflineQueue` evita que una lectura de caché quede colgada esperando la reconexión. |
| §4 Observabilidad | ✅ | Cumple lo que pedía y no estaba: health checks y métricas de latencia y tasa de error. |
| §4 Seguridad | ✅ | `/metrics` detrás de la clave administrativa (clarificación 1); las sondas no exponen hosts, puertos ni mensajes de drivers (FR-007). |
| §6 Swagger | ✅ | Los cuatro endpoints con `@nestjs/swagger` (FR-018), `/metrics` con `@ApiSecurity`. |
| §7 Estructura | ✅ | `modules/monitoring/` con los cinco elementos + `monitoring.model.ts` puro con su spec; `shared/cache/` y `shared/metrics/` no importan `modules/`. |
| §8 Gobernanza | ✅ | Sin enmienda: una librería utilitaria justificada abajo. |

**Post-design re-check**: ✅. El diseño agrega una dependencia (justificada), un módulo de dominio
y dos carpetas en `shared/`; las reglas nuevas de arquitectura endurecen el §7, no lo relajan.

## Project Structure

### Documentation (this feature)

```text
.specify/specs/19-monitoreo-actuator-prometheus/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── monitoring.openapi.yaml    # sondas y /metrics
│   └── metrics-catalog.md         # nombres, tipos, etiquetas y PromQL de ejemplo
├── checklists/requirements.md
└── tasks.md                       # /speckit-tasks
```

### Source Code (repository root)

```text
back/
├── README.md                                   # sección "Monitoreo" (FR-021): sondas, catálogo, PromQL, Prometheus local
├── package.json                                # + prom-client
├── .dependency-cruiser.cjs                     # + cache-only-through-app-cache, prom-client-only-in-shared-metrics
├── docker-compose.yml                          # + prometheus (profiles: [monitoring], secreto admin_api_key)
├── monitoring/
│   └── prometheus.yml                          # NUEVO: scrape de host.docker.internal:3000/metrics con x-api-key
├── src/
│   ├── app.module.ts                           # CacheModule sale a AppCacheModule; + MetricsModule, MonitoringModule
│   ├── app.controller.ts                       # sin cambios de contrato; el comentario remite a /health
│   ├── shared/
│   │   ├── cache/
│   │   │   ├── app-cache.module.ts             # NUEVO, global: Keyv(KeyvRedis) con throwOnErrors y disableOfflineQueue; CacheModule
│   │   │   ├── app-cache.service.ts            # NUEVO: get(area, key), set, del, ping; cuenta hit/miss/error
│   │   │   ├── app-cache.service.spec.ts       # NUEVO
│   │   │   └── cache-area.ts                   # NUEVO: tipo cerrado CacheArea
│   │   ├── metrics/
│   │   │   ├── metrics.module.ts               # NUEVO, global: Registry propio, métricas, collectDefaultMetrics; aplica el middleware
│   │   │   ├── metrics.service.ts              # NUEVO: métricas nombradas + render() para /metrics
│   │   │   ├── http-metrics.middleware.ts      # NUEVO: cronómetro, finish/close, una sola vez, nunca lanza
│   │   │   ├── http-metrics.middleware.spec.ts # NUEVO: una sola observación, fallo al medir, micro-benchmark SC-004
│   │   │   ├── http-metric-labels.ts           # NUEVO, puro: route/unmatched, status/aborted, error_code/none
│   │   │   ├── http-metric-labels.spec.ts      # NUEVO
│   │   │   └── skip-http-metrics.decorator.ts  # NUEVO: @SkipHttpMetrics(motivo)
│   │   └── logging/
│   │       ├── audit-context.ts                # + skipMetrics
│   │       └── audit-context.guard.ts          # anota skipMetrics desde la metadata
│   └── modules/
│       ├── monitoring/
│       │   ├── monitoring.module.ts            # NUEVO
│       │   ├── monitoring.controller.ts        # NUEVO: /health, /health/live, /health/ready, /metrics
│       │   ├── monitoring.service.ts           # NUEVO: corre las verificaciones, actualiza dependency_up, arma el reporte
│       │   ├── monitoring.repository.ts        # NUEVO: pingDatabase (select 1)
│       │   ├── monitoring.model.ts             # NUEVO, puro: aggregate, withTimeout, reasonOf
│       │   ├── monitoring.model.spec.ts        # NUEVO
│       │   └── dto/health-response.dto.ts      # NUEVO: HealthReport, DependencyCheck, LivenessReport
│       ├── ranking/ranking.service.ts          # usa AppCache ('ranking'); sin cacheGet/cacheSet propios
│       ├── player/player.service.ts            # usa AppCache ('players')
│       ├── packs/packs.service.ts              # usa AppCache ('packs')
│       ├── quotes/quotes.service.ts            # usa AppCache ('quotes')
│       └── admin/admin.service.ts              # usa AppCache ('admin')
└── test/
    ├── monitoring.e2e-spec.ts                  # NUEVO: US1–US3, 401 de /metrics, exclusiones, SC-005
    └── architecture/architecture.spec.ts       # sin cambios: lee las reglas del config
```

**Structure Decision**: los endpoints son un módulo de dominio (`modules/monitoring/`) porque el
§7 ubica los controllers ahí y el `select 1` es persistencia (repository). La medición HTTP y la
caché son transversales y no pertenecen a ningún dominio: van a `shared/metrics/` y
`shared/cache/`, junto al logging de la spec 18 que reutilizan. Los unitarios existentes de los
cinco services que hoy mockean `CACHE_MANAGER` pasan a mockear `AppCache`.

## Implementation Notes

- **Orden de los imports en `AppModule`**: `MetricsModule` y `AppCacheModule` antes que los
  módulos de dominio (los services inyectan `AppCache`, `AppCache` inyecta `MetricsService`).
- **`Keyv` explícito**: `@nestjs/cache-manager` usa tal cual una instancia de `Keyv` (no la
  envuelve), así `AppCache.get` y `cache-manager` comparten namespace, TTL y serialización.
  Verificar con un test que lo escrito por `set` se lee por `get`.
- **`cache-manager` con `throwOnErrors`**: sus `set`/`del` siguen atrapando el error; igual
  `AppCache` los envuelve para que nunca lancen.
- **Registro del middleware**: `MetricsModule.configure` aplica `HttpMetricsMiddleware` con
  `forRoutes('*')`. Lee el `AuditContext` en `finish`, así el orden con `AuditMiddleware` no
  importa; si no hay contexto (Swagger) no mide.
- **503 sin filtro**: `@Res({ passthrough: true })` para fijar 503 con el `HealthReport` como
  cuerpo. El controller de monitoreo no lleva `ApiErrorFilter` a nivel de clase: solo el handler de
  `/metrics`, para que el 401 tenga el formato `ApiError`.
- **Sin throttler**: ningún guard de límite en el controller (FR-017); no hay límite global.
- **e2e**: `Test.createTestingModule(...).overrideProvider(MonitoringRepository)` y
  `overrideProvider(AppCache)` (solo `ping`) para simular base caída/colgada y caché caída sin
  detener contenedores. Un registro propio por app evita colisiones entre suites.
- **README**: además de la sección nueva, la de Auditoría menciona `@SkipHttpMetrics` junto a
  `@SkipAudit`, y la de `/admin/metrics` aclara la diferencia con `/metrics`.

## Complexity Tracking

| Decisión | Por qué | Alternativa descartada |
|----------|---------|------------------------|
| `prom-client` (librería utilitaria, §2) | Formato de exposición, tipos de métrica e histogramas estándar de Prometheus; métricas del proceso. Ningún pilar lo cubre. | Escribir el formato a mano (histogramas y escapes propensos a errores); OpenTelemetry (mucho más grande, trazas fuera de alcance); NestJS Observe (servicio externo, no expone `/metrics`). |
| Sin `@nestjs/terminus` | Su `HealthCheckService` responde 503 ante cualquier indicador caído: no puede expresar Redis no crítico (FR-004). | Adoptarlo y hacer que el indicador de caché informe `up` caído (mentiría), o usarlo solo por `up()`/`down()` (no aporta). Es un desvío del texto del plan de la Entrega 3, no de la spec. |
| `AppCache` como único acceso a Redis + regla de arquitectura | Única forma de contar errores (hoy se tragan en `KeyvRedis`, `Keyv` y `cache-manager`) y de garantizar que toda lectura se cuenta (FR-012). | Contar en cada `cacheGet` (no ve errores; una lectura nueva puede quedar sin contar); eventos de `cache-manager` (sin evento de miss). |
| Reusar `AuditContext` de la spec 18 en las métricas | Ya resuelve plantilla de ruta aun con guards que rechazan, código de error y 404. | Segundo guard global y otra anotación en `ApiErrorFilter`. |
