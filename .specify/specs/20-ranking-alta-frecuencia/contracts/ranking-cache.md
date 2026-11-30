# Contrato: ranking, caché y eventos internos

**Spec**: [../spec.md](../spec.md) | **Data model**: [../data-model.md](../data-model.md)

## 1. `GET /ranking/players` — sin cambios

Autenticación, forma de la respuesta (`PlayerRankingDto`), códigos (200, 401, 409
`NO_ACTIVE_STRATEGY`), orden, desempates y tamaño del top quedan exactamente como hoy
(`ranking.controller.ts`, `dto/ranking-response.dto.ts`, Swagger). Los e2e existentes de
`test/ranking.e2e-spec.ts` pasan sin cambiar expectativas (FR-005, SC-007). No hay endpoints nuevos.

## 2. Claves de caché (área `ranking`)

| Clave | Contenido | TTL | La escribe | La borra |
|-------|-----------|-----|------------|----------|
| `ranking:current` | `CurrentRanking` | 60 s | pedido sin entrada, `onRunCompleted`, listener de activación | `RankingService.invalidateCurrent()` (soporte de e2e) |
| `ranking:entries:{runId}` | `RankingEntryDto[]` | 60 s | pedido sin entrada | — (vence) |

`ranking:players:{runId}` deja de usarse; las entradas que queden vencen solas.

**Lecturas por pedido** (métrica `player_market_cache_reads_total{area="ranking"}`):

| Caso | Lecturas `ranking` | Consultas a PostgreSQL |
|------|--------------------|------------------------|
| Las dos entradas presentes | 2 hits | 0 |
| Falta `ranking:entries:{runId}` | 1 hit + 1 miss | top preparado (1) + cartas (1–2) + circulación (1) |
| Falta `ranking:current` | 1 miss (+ entradas) | estrategia activa (2) + última corrida (1–2) + lo anterior si faltan las entradas |
| Redis caído | errores | ranking vigente + top preparado + cartas + circulación, agrupados por el cálculo compartido |
| Top no preparado (FR-017) | — | + 1 `insert … select` + 1 relectura, una sola vez por corrida |

## 3. Interfaces internas nuevas

```ts
// back/src/modules/ranking/ranking.service.ts (exportado por RankingModule)
class RankingService {
  getTopPlayers(): Promise<PlayerRankingDto>;          // mismo contrato que hoy
  /** Prepara el top de la corrida y refresca ranking:current. Nunca lanza. */
  onRunCompleted(runId: string): Promise<void>;
  /** Borra ranking:current. Nunca lanza. */
  invalidateCurrent(): Promise<void>;
}

// back/src/modules/valuation-strategy/valuation-strategy.service.ts
type StrategyActivatedListener = (strategyKey: string) => Promise<void> | void;
class ValuationStrategyService {
  /** Registra un aviso que corre después de confirmar cada activación. */
  onActivated(listener: StrategyActivatedListener): void;
}
```

**Garantías**:

- `QuotesService.runRecalculation` llama a `onRunCompleted(runId)` solo cuando la corrida quedó
  COMPLETED, después de confirmar la transacción y de invalidar las cachés de precio. Una falla
  ahí no cambia el resultado de la corrida (FR-014).
- `ValuationStrategyService.activate` avisa a los listeners después de confirmar la activación y
  solo si la estrategia existía. Un listener que lanza se loguea como warn; la activación responde
  igual.
- `onRunCompleted` prepara el top para cualquier corrida completada (clarificación 2) y re-resuelve
  el ranking vigente desde la base y lo escribe siempre: si la corrida era de otra estrategia, el
  valor escrito es el mismo que había.

## 4. `AppCache`: tope por operación (FR-018)

`get`, `set` y `del` se abandonan a los `REDIS_OPERATION_TIMEOUT_MS = 1000` ms:

| Operación | Al vencer el tope |
|-----------|-------------------|
| `get(area, key)` | devuelve `undefined`, cuenta `result="error"` en el área, warn |
| `set(key, …)` / `del(key)` | warn; no lanza |

Vale para todas las áreas (`ranking`, `players`, `packs`, `quotes`, `admin`).

## 5. Logs (§4 Observabilidad)

Eventos estructurados con `logger.event('RankingService', …)`; heredan el Correlation ID del
pedido o de la corrida.

| Evento | Campos | Cuándo |
|--------|--------|--------|
| `ranking top prepared` | `runId`, `players`, `trigger` (`run-completed` / `on-read`) | se insertó el top |
| `ranking entries built` | `strategy`, `runId`, `players` | se armaron las entradas (reemplaza a `player ranking queried`) |
| `ranking current refreshed` | `strategy`, `runId`, `reason` (`run-completed` / `strategy-activated` / `miss`) | se escribió `ranking:current` |

Warns: `ranking top preparation failed`, `ranking refresh after <reason> failed`.
