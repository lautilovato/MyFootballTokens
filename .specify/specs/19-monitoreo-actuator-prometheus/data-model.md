# Data Model: Monitoreo — health checks y métricas Prometheus

**Feature**: 19-monitoreo-actuator-prometheus | **Date**: 2026-11-25

Sin tablas ni migraciones: todo vive en memoria del proceso y se reinicia con él (spec, Edge
Cases "Reinicio"). Estas son las estructuras que cruzan capas o salen por HTTP.

---

## 1. HealthReport (respuesta de `/health` y `/health/ready`)

| Campo | Tipo | Regla |
|-------|------|-------|
| `status` | `'up' \| 'degraded' \| 'down'` | Derivado de `checks` (§3). |
| `timestamp` | string ISO 8601 UTC | Momento en que terminó la verificación. |
| `checks` | `DependencyCheck[]` | Siempre las dos dependencias, en orden `database`, `cache`. |

Código HTTP: 200 si `status` es `up` o `degraded`; 503 si es `down` (FR-003, FR-004).

## 2. DependencyCheck

| Campo | Tipo | Regla |
|-------|------|-------|
| `name` | `'database' \| 'cache'` | Conjunto cerrado. |
| `critical` | boolean | `database` → `true`; `cache` → `false`. |
| `status` | `'up' \| 'down'` | |
| `durationMs` | number ≥ 0 | Tiempo de la verificación, 1 decimal; tope ≈ `HEALTH_CHECK_TIMEOUT_MS`. |
| `reason` | `'timeout' \| 'unreachable' \| 'error'` | Solo si `status = 'down'`. Nunca mensajes del driver, hosts ni puertos (FR-007). |

**Reglas del motivo** (`monitoring.model.ts`): venció el tope → `timeout`; error de conexión
(rechazo de conexión, host inalcanzable, cliente cerrado o sin conexión) → `unreachable`;
cualquier otro → `error`.

## 3. Agregación (función pura)

```text
si alguna dependencia crítica está down      → down      (503)
si no, si alguna no crítica está down        → degraded  (200)
si no                                        → up        (200)
```

## 4. LivenessReport (respuesta de `/health/live`)

| Campo | Tipo | Regla |
|-------|------|-------|
| `status` | `'up'` | Siempre; si el proceso no atiende, no hay respuesta. |
| `timestamp` | string ISO 8601 UTC | |

## 5. CacheArea

Tipo cerrado definido una vez en `shared/cache/cache-area.ts`:
`'ranking' | 'players' | 'packs' | 'quotes' | 'admin'`. Agregar un área es cambiar ese tipo
(y la documentación de métricas). Resultado de una lectura: `'hit' | 'miss' | 'error'`.

| Área | Service | Claves leídas |
|------|---------|---------------|
| `ranking` | `RankingService` | `ranking:players:{runId}` |
| `players` | `PlayerService` | versión del listado, página del listado, temporada actual |
| `packs` | `PacksService` | versión del stock, catálogo |
| `quotes` | `QuotesService` | versión de cotizaciones, cotización vigente |
| `admin` | `AdminService` | métricas del panel por período |

## 6. HttpRequestObservation (entrada de la función pura de etiquetas)

| Campo | Origen |
|-------|--------|
| `method` | `req.method` |
| `route` | `AuditContext.route` (plantilla) o `null` |
| `status` | `res.statusCode` |
| `finished` | `res.writableFinished` |
| `errorCode` | `AuditContext.errorCode` |
| `durationSeconds` | `process.hrtime.bigint()` desde que entró al middleware |

Etiquetas resultantes: `route` = plantilla o `unmatched`; `status_code` = código o `aborted`;
`error_code` = código del dominio o `none`. Se observa en el histograma solo si `finished`.

## 7. Cambio en `AuditContext` (spec 18)

Campo nuevo `skipMetrics: boolean` (por defecto `false`), anotado por `AuditContextGuard` desde la
metadata de `@SkipHttpMetrics(motivo)`. Nada más cambia en la auditoría.

## 8. Catálogo de métricas

Nombres, tipos y etiquetas en [contracts/metrics-catalog.md](./contracts/metrics-catalog.md).
Todas las etiquetas toman valores de conjuntos acotados (FR-015).

## 9. Configuración

| Variable | Default | Uso |
|----------|---------|-----|
| `HEALTH_CHECK_TIMEOUT_MS` | `1000` | Tope de cada verificación de dependencia (FR-005). |
| `ADMIN_API_KEY` | (existente, obligatoria) | Protege `/metrics`; Prometheus local la envía. |
