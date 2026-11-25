# Quickstart: Monitoreo — health checks y métricas Prometheus

**Feature**: 19-monitoreo-actuator-prometheus

Guía para comprobar la feature de punta a punta. Contratos en
[contracts/monitoring.openapi.yaml](./contracts/monitoring.openapi.yaml) y
[contracts/metrics-catalog.md](./contracts/metrics-catalog.md).

## Requisitos

- Docker con compose v2 y `back/.env` con `ADMIN_API_KEY` (como hoy).
- Backend corriendo en el puerto 3000 (`npm run start:dev` en `back/`).

## 1. Pruebas automáticas

En `back/`:

```powershell
npm run lint
```

```powershell
npm test
```

```powershell
npm run test:e2e -- monitoring
```

Esperado: verdes. `npm test` incluye el test de arquitectura con las reglas nuevas
(`cache-only-through-app-cache`, `prom-client-only-in-shared-metrics`) y los unitarios del modelo
de salud, las etiquetas HTTP y `AppCache`. El e2e cubre US1–US3, el 401 de `/metrics` y SC-005.

## 2. Sondas (US1)

Con PostgreSQL y Redis en pie (`docker compose up -d` en `back/`):

```powershell
curl.exe -s -i http://localhost:3000/health/ready
```

Esperado: `200`, `status: up`, las dos dependencias `up` con `durationMs`. `/health` responde lo
mismo y `/health/live` responde `200 { status: up }`.

Caché caída:

```powershell
docker compose stop redis
```

```powershell
curl.exe -s -i http://localhost:3000/health/ready
```

Esperado: `200`, `status: degraded`, `cache` en `down` con `reason`, `database` en `up`. Un
`GET /ranking/players` sigue respondiendo 200 (desde la base). Volver a levantar Redis con
`docker compose start redis`.

Base caída:

```powershell
docker compose stop postgres
```

```powershell
curl.exe -s -i http://localhost:3000/health/ready
```

Esperado: `503`, `status: down`, `database` en `down`, en menos de 2 s. `/health/live` sigue en
`200`. Levantar la base con `docker compose start postgres`.

## 3. Métricas (US2, US3)

Sin clave:

```powershell
curl.exe -s -i http://localhost:3000/metrics
```

Esperado: `401` con `{ code, message, correlationId }` y ninguna métrica.

Con clave (la de `back/.env`):

```powershell
curl.exe -s -H "x-api-key: $env:ADMIN_API_KEY" http://localhost:3000/metrics
```

Generar tráfico antes (dos veces el ranking, un jugador inexistente, una ruta inexistente) y
buscar en la salida:

- `player_market_http_requests_total{method="GET",route="/ranking/players",status_code="200"} 2`
- `player_market_http_request_duration_seconds_bucket{...,route="/ranking/players",le="0.005"}`
- `route="unmatched"` para la ruta inexistente, una sola serie aunque cambie el camino.
- `player_market_cache_reads_total{area="ranking",result="miss"} 1` y `result="hit"} 1`.
- `player_market_dependency_up{dependency="database"} 1`.
- Ninguna serie con `route="/health..."` o `route="/metrics"`.
- Ninguna línea `audit` en los logs del backend para `/health*` ni `/metrics`.

## 4. Prometheus local (US4)

```powershell
docker compose --profile monitoring up -d
```

Abrir `http://localhost:9090/targets`: el objetivo `back` figura **UP**. En
`http://localhost:9090/graph`, con tráfico hacia el backend:

```promql
histogram_quantile(0.95, sum by (le, route) (rate(player_market_http_request_duration_seconds_bucket[5m])))
```

Esperado: una serie por ruta con datos. Sin el perfil (`docker compose up -d`) solo se levantan
PostgreSQL y Redis.

Si el objetivo figura **DOWN** con 401: la clave no llegó a Prometheus; revisar la sección
"Monitoreo" del README del backend (origen del secreto).

## 5. Swagger

`http://localhost:3000/api`: los cuatro endpoints bajo las etiquetas *Health* y *Metrics*,
`/metrics` con el candado de la clave administrativa y las respuestas 200/503 de salud
documentadas.
