# Contrato: medición de carga del ranking

**Spec**: US1, FR-001 a FR-004 | **Research**: #1, #2, #3

## 1. Invocación

```text
cd back
npm run load:ranking -- --scenario <antes-con-redis|antes-sin-redis|despues-con-redis|despues-sin-redis>
```

| Variable / opción | Default | Uso |
|-------------------|---------|-----|
| `--scenario` | (obligatoria) | Nombre del archivo de salida y del escenario |
| `--url` / `LOAD_BASE_URL` | `http://localhost:3000` | Backend a medir |
| `--clients` | `50` | Clientes concurrentes, sin ritmo fijo (clarificación 3) |
| `--warmup` | `10` | Segundos de calentamiento (no se miden) |
| `--duration` | `60` | Segundos de medición |
| `LOAD_USER_EMAIL`, `LOAD_USER_PASSWORD` | — | Usuario de prueba con el que inicia sesión |
| `ADMIN_API_KEY` | — | Para leer `/metrics` (spec 19) |

Los parámetros por defecto son la carga de referencia; para comparar se usan los mismos en los
cuatro escenarios. El script **no** detiene ni arranca Redis: eso lo hace el operador
(quickstart), y el script anota si `/health/ready` informaba `degraded` al empezar.

Sale con código ≠ 0 si no pudo iniciar sesión, si `/ranking/players` no respondió 200 en el
calentamiento o si no pudo leer `/metrics` o `pg_stat_database`.

## 2. Salida: `measurements/<scenario>.json`

```json
{
  "scenario": "antes-con-redis",
  "takenAt": "2026-11-29T15:04:05.000Z",
  "commit": "310b1c5",
  "dirty": false,
  "cacheStatus": "up",
  "machine": { "cpu": "…", "cores": 8, "memoryGb": 16, "os": "win32 10.0.26300", "node": "v24.x" },
  "load": { "url": "http://localhost:3000/ranking/players", "clients": 50, "warmupS": 10, "durationS": 60 },
  "data": { "players": 0, "quotesInCurrentRun": 0, "ownedTokens": 0 },
  "latencyMs": { "p50": 0, "p95": 0, "p99": 0, "max": 0 },
  "throughput": { "requests": 0, "perSecond": 0 },
  "errors": { "count": 0, "rate": 0 },
  "cache": { "hit": 0, "miss": 0, "error": 0, "hitRate": 0 },
  "db": { "transactions": 0, "perRequest": 0 },
  "histogram": { "le": { "0.005": 0, "0.01": 0, "…": 0 }, "count": 0 }
}
```

Reglas:

- Percentiles exactos sobre todas las muestras de la ventana de medición (sin calentamiento).
- `errors.rate = errors.count / (requests + errors.count)`.
- `cache.*` y `histogram` son diferencias de los contadores de `/metrics` entre el inicio y el fin
  de la ventana. Con `ranking` en dos lecturas por pedido (contracts/ranking-cache.md), `hitRate`
  después de la mejora se calcula sobre lecturas, no sobre pedidos.
- `db.perRequest = (Δxact_commit + Δxact_rollback) / requests`, medido tras esperar 2 s.

## 3. Informe: `measurements.md`

Una tabla con una columna por escenario y una fila por número, la fecha, el commit y la máquina de
cada medición, más tres párrafos: cómo se midió (con enlace a este contrato y al quickstart), qué
cambió entre antes y después, y si se cumplen SC-001 a SC-005. Los números se copian de los JSON,
no se redondean más allá de 1 decimal en milisegundos.

| | antes con Redis | antes sin Redis | después con Redis | después sin Redis |
|---|---|---|---|---|
| p50 / p95 / p99 (ms) | | | | |
| pedidos/s | | | | |
| tasa de error | | | | |
| aciertos de caché `ranking` | | | | |
| consultas a la base por pedido | | | | |
| commit · fecha | | | | |
