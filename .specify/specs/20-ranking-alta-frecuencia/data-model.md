# Data Model: Ranking de jugadores para alta frecuencia

**Spec**: [spec.md](./spec.md) | **Research**: [research.md](./research.md)

Tres cosas nuevas: una tabla en PostgreSQL (el top preparado), dos entradas de caché con forma
nueva y el registro de cada medición (archivos en la carpeta de la spec, no en la base).

## 1. `QuoteRunTop` — top preparado de una corrida (tabla `quote_run_top`)

Entidad de MikroORM en `back/src/infrastructure/database/entities/quote-run-top.entity.ts`, con
su migración. La escribe y la lee solo `RankingRepository`.

| Columna | Tipo | Reglas |
|---------|------|--------|
| `id` | `uuid` PK | `gen_random_uuid()` en la inserción (la sentencia es un `insert … select`). |
| `run_id` | `uuid` FK → `quote_run.id` | `on delete cascade`: el top es parte de la corrida. |
| `rank` | `smallint` | 1..`RANKING_SIZE` (10). `check ("rank" >= 1)`. |
| `player_id` | `uuid` FK → `player.id` | Jugador en esa posición. |
| `price` | `integer` | Copia de `player_quote.price` de esa corrida: el `marketValue` de la respuesta. |

**Índices y restricciones**:

- `quote_run_top_run_rank_unique` único `(run_id, rank)`: a lo sumo un top por corrida; es el
  objetivo de `on conflict do nothing` (research #7) y sirve a la lectura por corrida en orden.
- `quote_run_top_run_player_unique` único `(run_id, player_id)`: un jugador aparece una vez.

**Reglas** (spec FR-012, FR-017, Key Entities):

- Solo existe para corridas `COMPLETED`. Las `FAILED`, `SKIPPED` y `RUNNING` nunca tienen filas.
- Inmutable: se inserta una vez y nunca se actualiza ni se borra (salvo en cascada con la corrida).
- Orden de creación idéntico a `findTopOfRun` hoy: `price desc, score desc, full_name asc, id asc`.
- Una corrida con menos de 10 cotizaciones tiene tantas filas como cotizaciones; una sin
  cotizaciones no tiene filas (se intenta prepararla en cada lectura, es una consulta trivial).

**Ciclo de vida**:

```text
corrida COMPLETED ──onRunCompleted──▶ top preparado (10 filas)
        │                                   ▲
        └── preparación falló / corrida ────┘ primer pedido que la necesita (FR-017)
            anterior a la feature
```

Se elige un `id` propio en lugar de PK compuesta para seguir la convención de las demás entidades
(todas con `uuid` como PK); la unicidad del top la dan los dos índices únicos.

## 2. Entradas de caché del área `ranking`

Las dos pasan por `AppCache` y se cuentan en el área `ranking` (FR-016). Claves y TTL viven en
`ranking.model.ts`.

### 2.1 `ranking:current` — ranking vigente (TTL 60 s)

```ts
interface CurrentRanking {
  strategy: { key: string; name: string; version: number };
  runId: string | null;
  calculatedAt: string | null; // ISO 8601, finishedAt de la corrida
}
```

- `strategy.version` es la versión **de la corrida** cuando hay corrida, y la vigente de la
  estrategia cuando no la hay: exactamente lo que responde hoy el endpoint.
- La escriben: el primer pedido que no la encuentra, `onRunCompleted` y el listener de activación
  (research #5). Nunca se guarda el caso sin estrategia activa (409).
- Vence a los 60 s: red de seguridad ante una actualización perdida (clarificación 1).

### 2.2 `ranking:entries:{runId}` — entradas armadas (TTL 60 s)

`RankingEntryDto[]` tal como sale en `data` de la respuesta: `rank`, `inCirculation` y `player`
(la carta con `marketValue`). Se arma con el top preparado, `PlayerService.findCardsByIds` y
`RankingRepository.countInCirculation`. Reemplaza a `ranking:players:{runId}` (que guardaba la
respuesta entera).

### Respuesta compuesta

```text
PlayerRankingDto = { strategy, calculatedAt } de ranking:current
                 + data de ranking:entries:{runId}   (o [] si runId es null)
```

El contrato de `GET /ranking/players` no cambia (FR-005).

## 3. `Measurement` — registro de una medición (archivos)

Un JSON por escenario en `.specify/specs/20-ranking-alta-frecuencia/measurements/` y una tabla
comparativa en `measurements.md` de la misma carpeta (FR-004). Formato en
[contracts/measurement-report.md](./contracts/measurement-report.md).

| Campo | Contenido |
|-------|-----------|
| `scenario` | `antes-con-redis`, `antes-sin-redis`, `despues-con-redis`, `despues-sin-redis` |
| `takenAt`, `commit`, `dirty` | Fecha ISO, `git rev-parse --short HEAD`, si había cambios sin commitear |
| `machine` | CPU, núcleos, RAM, SO, versión de Node |
| `load` | clientes (50), calentamiento (10 s), duración (60 s), URL |
| `data` | jugadores, cotizaciones de la corrida vigente, tokens de usuarios |
| `latencyMs` | `p50`, `p95`, `p99`, `max` |
| `throughput` | pedidos atendidos, pedidos por segundo |
| `errors` | cantidad y tasa |
| `cache` | lecturas del área `ranking` por resultado y tasa de aciertos (de `/metrics`) |
| `db` | transacciones durante la medición y transacciones por pedido (`pg_stat_database`) |
| `histogram` | buckets de `http_request_duration_seconds` de la ruta, para contrastar |
