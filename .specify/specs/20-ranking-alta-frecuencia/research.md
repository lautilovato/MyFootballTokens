# Research: Ranking de jugadores para alta frecuencia

**Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md) | **Fecha**: 2026-11-28

Relevamiento sobre el código en `310b1c5` (spec 19 ya integrada). Cada sección: decisión, por qué
y alternativas descartadas.

## Punto de partida (lo que hace hoy `GET /ranking/players`)

`RankingService.getTopPlayers` (`back/src/modules/ranking/ranking.service.ts`), por pedido:

| Paso | Consultas a PostgreSQL | Caché |
|------|------------------------|-------|
| `ValuationStrategyService.getActiveVersion()` | 2 (estrategia activa + su versión vigente) | — |
| `RankingRepository.findLatestCompletedRun()` | 1–2 (corrida + `populate strategyVersion`) | — |
| `AppCache.get('ranking', 'ranking:players:{runId}')` | — | 1 lectura |
| En un fallo: `findTopOfRun` (ordena **todas** las cotizaciones de la corrida con `join player`), `findCardsByIds` (temporada por caché `players` + jugadores), `countInCirculation` | 3–4 | 1 lectura `players` + 1 escritura |

Un acierto de caché igual cuesta 3–4 consultas. `player_quote` solo tiene índice por `run_id`
(`player_quote_run_id_index`), así que el top ordena todas las filas de la corrida. Las corridas
se cierran en `QuotesRepository.persistBatch` (una transacción) y `QuotesService` ya tiene un
paso posterior al commit que nunca falla (`afterRunCommitted`, `packsService.syncStockSafely`).
La activación de estrategias está en `ValuationStrategyService.activate`; `RankingModule` ya
importa `ValuationStrategyModule`.

## 1. Herramienta de carga: script propio, sin dependencias nuevas

**Decision**: un script TypeScript de desarrollo, `back/scripts/load/ranking-load.ts`, que corre
con `tsx` (ya está en `devDependencies`) y se invoca con `npm run load:ranking -- --scenario <id>`.
Hace:

1. Inicia sesión con un usuario de prueba (`LOAD_USER_EMAIL` / `LOAD_USER_PASSWORD`).
2. Calentamiento de 10 s y medición de 60 s con **50 clientes concurrentes** que mandan el
   siguiente pedido apenas reciben la respuesta (clarificación 3), usando `fetch` de Node.
3. Guarda cada latencia y calcula p50, p95 y p99 **exactos** ordenando las muestras; cuenta
   pedidos atendidos, pedidos por segundo y errores (status ≠ 200 o falla de red).
4. Lee `/metrics` (con `ADMIN_API_KEY`) antes y después de la medición: lecturas de caché del área
   `ranking` por resultado y el histograma `http_request_duration_seconds{route="/ranking/players"}`
   para contrastar (spec, Assumptions "Fuente de cada número").
5. Lee los contadores de transacciones de PostgreSQL antes y después (research #2).
6. Escribe el resultado en `.specify/specs/20-ranking-alta-frecuencia/measurements/<scenario>.json`
   con la fecha, `git rev-parse --short HEAD` (y si el árbol tenía cambios), la máquina (CPU, RAM,
   SO) y el volumen de datos (jugadores, cotizaciones de la corrida vigente, tokens de usuarios).

**Rationale**: la consigna pide p95 y la spec p50/p95/p99 exactos; un script de ~150 líneas los da
sin sumar herramientas al stack ni pasos de instalación, corre igual en Windows y en Linux, y
queda versionado junto al procedimiento. Al no ser código de producción no entra en `src/` ni en
el test de arquitectura.

**Alternatives considered**:
- **k6** (binario o imagen Docker): da `p(95)` nativo, pero suma una herramienta externa y un
  lenguaje de scripts aparte para una sola medición.
- **autocannon** (devDependency npm): no informa p95 (salta de p90 a p97.5) y es una dependencia
  más para justificar.
- **JMeter**: pesado e interactivo; difícil de reproducir desde una línea de comandos documentada.

Nota: generador y backend comparten máquina, así que compiten por CPU. Es igual en las cuatro
mediciones y los criterios de éxito son relativos (spec, Assumptions).

## 2. Consultas a la base por pedido: contadores de `pg_stat_database`

**Decision**: el script toma `xact_commit + xact_rollback` de `pg_stat_database` para la base
`player_market` antes y después de la medición (vía `docker compose exec -T postgres psql`),
espera 2 s para que PostgreSQL publique las estadísticas y divide la diferencia por los pedidos
atendidos. Las lecturas de MikroORM fuera de `transactional` son autocommit: una sentencia, una
transacción, así que el cociente aproxima las consultas por pedido. Durante la medición no corre
Prometheus ni otro cliente (quickstart).

**Rationale**: no requiere configurar nada en PostgreSQL ni tocar el backend, y la spec descarta
una métrica de producción nueva para esto. El ruido (las propias lecturas del script) es de unas
pocas transacciones contra decenas de miles de pedidos.

**Alternatives considered**:
- **`pg_stat_statements`**: más preciso y con desglose por consulta, pero exige
  `shared_preload_libraries` en el compose, reiniciar Postgres y crear la extensión.
- **Logger de consultas de MikroORM**: cambia la configuración del backend durante la medición y
  el volumen de logs distorsiona la latencia.
- **Métrica Prometheus de consultas**: descartada por la spec (Assumptions "Fuente de cada número").

## 3. Línea de base antes de tocar el código

**Decision**: las mediciones `antes-con-redis` y `antes-sin-redis` se toman sobre el commit de
partida (`310b1c5` o el tip de `dev` al empezar la implementación), con el script ya agregado
pero **sin ningún cambio en `src/`**. El script es la primera tarea; el orden lo fija `tasks.md`.

**Rationale**: FR-001. El script no toca el backend, así que agregarlo primero no altera lo que
se mide.

## 4. Ranking vigente en caché (FR-008)

**Decision**: una entrada `ranking:current` con lo que hoy se averigua en la base en cada pedido:

```ts
interface CurrentRanking {
  strategy: { key: string; name: string; version: number }; // versión de la corrida, como hoy
  runId: string | null;        // null: la estrategia activa no tiene corridas completadas
  calculatedAt: string | null; // finishedAt de la corrida
}
```

TTL 60 s: es la red de seguridad (clarificación 1). Un pedido con la entrada presente no consulta
la base. Si falta, se resuelve como hoy (`getActiveVersion` + `findLatestCompletedRun`) y se
guarda. El 409 `NO_ACTIVE_STRATEGY` no se guarda: sale de `getActiveVersion` igual que hoy.

**Rationale**: es la única forma de que un acierto no consulte la base: la clave de las entradas
depende de la corrida, y la corrida depende de la estrategia activa.

**Alternatives considered**:
- **Caché de la estrategia activa en `valuation-strategy`**: necesitaría un área de caché nueva
  (cambia el catálogo de métricas de la spec 19) y coordinar dos claves de dos módulos.
- **Contador de versión** (como `QUOTES_VERSION_KEY`): agrega una lectura más por pedido y no
  evita resolver la corrida vigente.

## 5. Actualización al cerrar una corrida y al activar una estrategia (FR-006, FR-010)

**Decision**:

- **Corrida completada**: `QuotesService.runRecalculation`, después de `afterRunCommitted`, llama
  a `RankingService.onRunCompleted(runId)`. `QuotesModule` importa `RankingModule` (que exporta su
  service); no hay ciclo porque `ranking` no depende de `quotes`.
- **Estrategia activada**: `ValuationStrategyService` expone `onActivated(listener)` y llama a los
  listeners después de confirmar la activación; `RankingService` se suscribe en `onModuleInit`.
  Un listener que falla se loguea y no cambia la respuesta de la activación.
- En los dos casos el ranking **re-resuelve** el ranking vigente desde la base y lo **escribe** en
  `ranking:current` (no solo lo borra), así el pedido siguiente ya es un acierto (US2-3).
- Nada de esto lanza: un Redis caído solo deja un warn (§3). Si la escritura se pierde, la entrada
  anterior vence a los 60 s (Edge Case "invalidación perdida", SC-006).

**Rationale**: reutiliza el punto posterior al commit que `QuotesService` ya tiene para cachés y
stock. Para la activación, una llamada directa de `valuation-strategy` a `ranking` formaría un
ciclo de módulos; el listener invierte la dependencia sin librerías nuevas.

**Alternatives considered**:
- **`@nestjs/event-emitter`**: librería nueva para un solo evento.
- **`forwardRef` entre `ValuationStrategyModule` y `RankingModule`**: ciclo explícito, frágil.
- **Que `valuation-strategy` borre la clave del ranking**: un módulo conociendo las claves de otro.

**Carrera aceptada**: un pedido que resolvió el ranking vigente justo antes del commit de la
corrida y escribe después de `onRunCompleted` puede dejar la corrida anterior hasta 60 s. La
ventana es de milisegundos y queda acotada por la red de seguridad.

## 6. Dos frescuras separadas (FR-007, FR-011)

**Decision**:

| Parte | Dónde vive | Cambia con | Refresco |
|-------|-----------|------------|----------|
| Ranking vigente (estrategia, corrida, fecha) | `ranking:current` | corrida nueva, activación | eventos (#5) + TTL 60 s |
| Posiciones y precios | tabla `quote_run_top` (#7) | nunca (inmutable por corrida) | — |
| Cartas y cartas en circulación | `ranking:entries:{runId}` | sobres, mercado, reputación | TTL 60 s |

Cuando vence `ranking:entries:{runId}`, se rearma leyendo el top preparado (10 filas), las cartas
y el conteo de circulación: **no** se reordenan las cotizaciones ni se vuelve a resolver la
corrida. La respuesta se compone con las dos entradas.

La clave cambia de `ranking:players:{runId}` a `ranking:entries:{runId}` porque cambia la forma de
lo guardado; las entradas viejas se ignoran y vencen solas en 60 s.

**Rationale**: las cartas en circulación siguen con a lo sumo 60 s de atraso (FR-007) y su refresco
ya no arrastra el cálculo de la corrida.

**Consecuencia para la spec 19**: un pedido del ranking pasa a hacer **dos** lecturas en el área
`ranking` (vigente + entradas), como hoy `players`, `packs` y `quotes`. La nota del catálogo de
métricas (`back/README.md`, sección Monitoreo) se actualiza.

## 7. Top preparado por corrida (FR-012, FR-013, FR-014, FR-017)

**Decision**: tabla nueva `quote_run_top` (entidad `QuoteRunTop` en
`infrastructure/database/entities/`, migración nueva). Se llena con **una sola sentencia**:

```sql
insert into "quote_run_top" ("run_id", "rank", "player_id", "price")
select q."run_id", row_number() over (order by q."price" desc, q."score" desc, p."full_name" asc, p."id" asc), q."player_id", q."price"
  from "player_quote" q join "player" p on p."id" = q."player_id"
 where q."run_id" = ?
 order by q."price" desc, q."score" desc, p."full_name" asc, p."id" asc
 limit ?
on conflict do nothing
```

Es el mismo orden y desempate que `findTopOfRun` hoy (Edge Case "desempates"), con
`limit = RANKING_SIZE` (10).

- **Al cerrar la corrida**: `onRunCompleted(runId)` la prepara **fuera** de la transacción de
  `persistBatch`, para toda corrida completada sea o no de la estrategia activa (clarificación 2).
  Si falla, se loguea y la corrida ya está COMPLETED (FR-014).
- **Al leer**: si la corrida no tiene filas en `quote_run_top` (anterior a la feature o cuya
  preparación falló), el pedido corre la misma sentencia y vuelve a leer (FR-017,
  clarificación 4). `on conflict do nothing` sobre la PK `(run_id, rank)` garantiza un único top
  por corrida aunque dos procesos lo intenten a la vez.
- **Sin Redis**: el pedido lee las 10 filas por PK (FR-013), nunca ordena la corrida.

**Rationale**: inmutable y por corrida, como `player_quote`; una corrida cerrada nunca cambia, así
que no hay nada que invalidar. Sentencia única: atómica y sin traer la corrida a memoria.

**Alternatives considered**:
- **Dentro de `persistBatch`**: una falla del top revertiría la corrida (contradice FR-014).
- **Vista materializada**: se refresca entera; no es inmutable por corrida.
- **Solo un índice `player_quote (run_id, price desc, score desc)`**: abarata el orden pero el
  pedido sigue uniendo con `player` y ordenando con el desempate por nombre, y cada corrida paga
  el mantenimiento del índice sobre miles de filas.
- **Guardar el top en Redis**: sin Redis volvería a ser caro, que es justo lo que pide resolver
  US3.

## 8. Cálculo compartido (FR-009)

**Decision**: utilidad pura `back/src/modules/ranking/single-flight.ts`: un `Map<string,
Promise<T>>` de pedidos **en curso**. El primero que llega con una clave ejecuta la función; los
que llegan mientras tanto reciben la misma promesa; al resolverse o fallar se borra la clave. Un
error llega a todos los que esperaban y no se recuerda. Se usa para resolver el ranking vigente
(clave `current`) y para armar las entradas (clave `entries:{runId}`), con o sin Redis.

**Rationale**: con 50 o 100 pedidos simultáneos en un vencimiento, se calcula una vez por
instancia (SC-004). No es una caché en memoria: no guarda resultados, solo agrupa los pedidos de un
mismo instante (spec, Assumptions). Sin Redis, agrupa también los pedidos simultáneos, lo que
reduce la carga sobre la base.

**Alternatives considered**:
- **Lock en Redis**: no sirve justo cuando Redis no está, y con una sola instancia no hace falta.
- **Servir el valor vencido mientras se recalcula**: exige guardar más allá del TTL y cambia la
  frescura acordada.

Es utilidad pura y no va en `ranking.model.ts` porque no es una regla del dominio (§7, excepción
de utilidades puras); tiene su propio spec.

## 9. Tope de 1 s por operación de caché (FR-018)

**Decision**: `AppCache` (`shared/cache/app-cache.service.ts`) envuelve `get`, `set` y `del` con un
tope de `REDIS_OPERATION_TIMEOUT_MS = 1000`, el mismo valor que `REDIS_CONNECT_TIMEOUT_MS`
(una constante en `app-cache.module.ts` que usan los dos). Si la operación no termina a tiempo:
la lectura devuelve `undefined` y se cuenta como `error` en el área; la escritura y el borrado
loguean un warn. El temporizador se limpia al terminar y usa `unref()`.

**Rationale**: con `disableOfflineQueue` (spec 19) un Redis **caído** ya falla enseguida, pero uno
**conectado y lento** deja la promesa colgada sin límite. `Promise.race` no depende del driver y
vale para todas las áreas (clarificación 5).

**Alternatives considered**:
- **Tope de comando del cliente Redis**: `KeyvRedis` no lo expone de forma estable en la versión
  usada.
- **Solo en el ranking**: los demás services quedarían colgados igual.

Nota: un pedido hace varias operaciones de caché en serie (vigente, entradas, temporada de
`players`, escrituras), así que con Redis colgado un pedido puede tardar algunos segundos en total.
Cada operación sí respeta el segundo (SC-005). Un corte por pedido queda fuera de alcance.

## 10. Lógica pura del ranking

**Decision**: `back/src/modules/ranking/ranking.model.ts` (con `ranking.model.spec.ts`) concentra
las claves (`CURRENT_RANKING_KEY`, `entriesCacheKey(runId)`), los TTL (`RANKING_TTL_MS = 60_000`
para las dos entradas) y el armado de `RankingEntryDto[]` a partir de top, cartas y conteos.
`RANKING_SIZE` sigue exportado desde `ranking.service.ts`, porque lo importa
`test/ranking.e2e-spec.ts` (FR-005: los e2e no cambian).

## 11. Pruebas

**Decision**:

- **Unitarios**: `single-flight.spec.ts` (una ejecución para N llamadas, el error llega a todos y
  no se recuerda, claves distintas en paralelo); `ranking.model.spec.ts`; `app-cache.service.spec.ts`
  (+ tope de 1 s con un `Keyv` que nunca responde y temporizadores falsos); `ranking.service.spec.ts`
  (rutas de acierto, fallo, top faltante, eventos que no lanzan); `quotes.service` llama a
  `onRunCompleted` después del commit y no falla si lanza; `valuation-strategy.service` avisa a los
  listeners solo si la activación existió.
- **e2e** (`test/ranking.e2e-spec.ts`, casos nuevos; los existentes sin cambios de expectativas):
  - acierto sin consultas: con el ranking ya pedido, `jest.spyOn` sobre `RankingRepository` y
    `ValuationStrategyService.getActiveVersion` no registra llamadas (US2-1, SC-003);
  - 100 pedidos simultáneos con la caché vacía: una sola resolución y un solo armado (US2-2, SC-004);
  - `onRunCompleted` prepara el top y el pedido siguiente muestra la corrida nueva (US2-3);
  - Redis caído (`APP_CACHE_KEYV` reemplazado, como en `monitoring.e2e-spec.ts`): 200 con el mismo
    contenido y sin la consulta que ordena la corrida (US3-1, US3-2);
  - Redis colgado: cada operación se abandona al segundo y el ranking responde 200 (FR-018);
  - corrida sin top preparado (sembrada con `seedQuote`): se prepara en el primer pedido y queda
    una sola vez (FR-017).
- **Soporte de e2e**: `resetCaches` (`test/support/packs-fixtures.ts`) también borra
  `ranking:current`, porque los e2e siembran corridas directo en la base y el ranking vigente
  quedaría en caché entre tests. `quote_run_top` se borra en cascada con `quote_run`, así
  `cleanAll` no cambia.
- **Arquitectura** (spec 17): sin reglas nuevas; las existentes deben seguir pasando con la
  entidad nueva, `quotes → ranking.service` y la suscripción en `valuation-strategy.service`.
