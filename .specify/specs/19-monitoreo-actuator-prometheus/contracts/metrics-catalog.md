# Catálogo de métricas (`GET /metrics`)

**Feature**: 19-monitoreo-actuator-prometheus

Prefijo de todas las métricas: `player_market_`. Duraciones en segundos (convención de
Prometheus). Todas las etiquetas toman valores de conjuntos acotados: nunca ids, emails, caminos
crudos ni parámetros de consulta (FR-015).

## Métricas propias

| Nombre | Tipo | Etiquetas | Qué mide | FR |
|--------|------|-----------|----------|----|
| `player_market_http_requests_total` | counter | `method`, `route`, `status_code` | Pedidos HTTP atendidos. | FR-009, FR-011 |
| `player_market_http_request_duration_seconds` | histogram | `method`, `route` | Duración de los pedidos terminados (sin `aborted`). | FR-009 |
| `player_market_http_errors_total` | counter | `method`, `route`, `status_code`, `error_code` | Pedidos con status ≥ 400. | FR-010 |
| `player_market_cache_reads_total` | counter | `area`, `result` | Lecturas de caché por área y resultado. | FR-012 |
| `player_market_dependency_up` | gauge | `dependency` | 1 si la última verificación de salud la vio arriba, 0 si no. | FR-013 |

Buckets del histograma (s): `0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10`.

### Valores de las etiquetas

| Etiqueta | Valores |
|----------|---------|
| `method` | `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, … (método HTTP) |
| `route` | plantilla de ruta de Nest (`/players/:id`, `/ranking/players`, …) o `unmatched` |
| `status_code` | código HTTP (`200`, `401`, `422`, `500`, …) o `aborted` (el cliente cortó) |
| `error_code` | código de error del dominio (`INSUFFICIENT_CREDITS`, `RATE_LIMITED`, `VALIDATION_ERROR`, …) o `none` |
| `area` | `ranking`, `players`, `packs`, `quotes`, `admin` |
| `result` | `hit`, `miss`, `error` |
| `dependency` | `database`, `cache` |

`error_code` solo trae un código en los controllers que usan el formato de error `ApiError`; en el
resto vale `none` y el error se distingue por `status_code`.

En `players`, `packs` y `quotes` una consulta hace dos lecturas (clave de versión + dato), así que
su tasa de aciertos incluye las lecturas de versión. `ranking` y `admin` hacen una sola.

## Métricas estándar del proceso

`collectDefaultMetrics` de `prom-client` con el mismo prefijo: CPU
(`player_market_process_cpu_seconds_total`), memoria (`player_market_process_resident_memory_bytes`,
`player_market_nodejs_heap_size_used_bytes`), event loop (`player_market_nodejs_eventloop_lag_seconds`
y percentiles), recolección de basura (`player_market_nodejs_gc_duration_seconds`), handles y
versión de Node (FR-014).

## Excluido

- `/health`, `/health/live`, `/health/ready` y `/metrics` (`@SkipHttpMetrics`, FR-016).
- La documentación de Swagger (`/api`, `/api-json`, `/api-yaml`): no es API.

## Consultas de ejemplo (PromQL)

```promql
# p95 de latencia por ruta, últimos 5 minutos
histogram_quantile(0.95, sum by (le, route) (rate(player_market_http_request_duration_seconds_bucket[5m])))

# p50 por ruta
histogram_quantile(0.50, sum by (le, route) (rate(player_market_http_request_duration_seconds_bucket[5m])))

# Tasa de error por ruta (fracción de pedidos con status >= 400)
sum by (route) (rate(player_market_http_errors_total[5m]))
  / sum by (route) (rate(player_market_http_requests_total[5m]))

# Tasa de aciertos de la caché del ranking
sum(rate(player_market_cache_reads_total{area="ranking",result="hit"}[5m]))
  / sum(rate(player_market_cache_reads_total{area="ranking"}[5m]))

# Estado de las dependencias
player_market_dependency_up
```
