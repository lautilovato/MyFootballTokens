# Data Model: Métricas avanzadas del perfil del usuario

**Feature**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md) | **Research**: [research.md](./research.md)

**Sin tablas, columnas, índices ni migraciones nuevas.** Las estadísticas se calculan en cada
pedido a partir de registros que ya existen (FR-010) y no se persisten. Este documento fija:
(1) qué se lee de cada tabla, (2) las filas que el repositorio entrega al modelo, (3) las reglas
de cálculo de `profile.model.ts` y (4) la forma de la respuesta. El contrato HTTP está en
[contracts/profile-stats.openapi.yaml](./contracts/profile-stats.openapi.yaml).

---

## 1. Fuentes (solo lectura)

| Tabla | Qué se usa | Para |
|-------|------------|------|
| `user` | `credits` | saldo (FR-004) |
| `token` | `owner_id = usuario` y `status = 'de_usuario'` | cartas actuales (mismo criterio que el inventario, 14) |
| `player` | `base_value` → `currentPriceSql`; `world_reputation` → `raritySqlCase(…, 'common')`; `position`; `full_name` | precio y rareza vigentes, posición, desempates |
| `listing` | `status = 'activa'` por `token_id` | cartas publicadas |
| `token_event` | `type in ('entrega_en_sobre','venta')`, `to_owner_id`, `quote_price`, `created_at`, `id` | valor de adquisición (research #2) |
| `token_purchase` | `buyer_id` / `seller_id`, `price`, `created_at`, `token_id` | compras, ventas, resultado realizado |
| `pack_opening` | `user_id`, `price`, `created_at` | sobres abiertos y gasto |
| `pack_opening_card` | `quote_price` de las aperturas del usuario | valor en momento cero de lo obtenido (FR-009) |
| `credit_movement` | `amount` de `type = 'entrega_inicial'` | base del resultado total (FR-008) |

Todas las consultas van en una transacción `REPEATABLE READ` de solo lectura (research #5).
Índices usados, todos existentes: `token_owned_index`, `token_event_token_id_created_at_index`,
`listing_token_active_unique`, `token_purchase_buyer_id_created_at_index`,
`token_purchase_seller_id_created_at_index`, `pack_opening_user_id_created_at_index`,
`credit_movement_user_initial_unique`.

## 2. Filas del repositorio (`ProfileSnapshot`)

Tipos de `profile.repository.ts`, que el service pasa al modelo sin transformar.

```text
ProfileSnapshot
├── computedAt: Date                 now() de la transacción (FR-016)
├── balance: number                  user.credits
├── initialGrant: number             entrega_inicial.amount; 0 si no existe
├── holdings: HoldingRow[]           una por carta actual
├── sales: SaleRow[]                 una por venta del usuario
├── packs: { count, spent, zeroMomentValue }
├── purchases: { count, spent }
├── salesTotals: { count, earned }
└── firstOperationAt: Date | null    mínimo created_at de aperturas, compras y ventas

HoldingRow
├── tokenId: string
├── serial: number                   1–100
├── playerId: string
├── playerName: string               solo para el desempate del top
├── position: 'GK'|'DF'|'MF'|'FW'|'UNKNOWN'
├── rarity: 'common'|'rare'|'epic'|'legendary'   vigente
├── currentPrice: number             0 = sin cotización
├── acquisitionValue: number | null  research #2; null = sin valor (research #3)
└── listed: boolean                  tiene listing activa

SaleRow
├── tokenId: string
├── price: number                    token_purchase.price (cobrado)
└── acquisitionValue: number | null  adquisición que precedió a la venta (research #2)
```

## 3. Reglas de `profile.model.ts` (puro)

Funciones sin framework ni base, con `profile.model.spec.ts` que reproduce los escenarios de
aceptación de la spec.

| Función | Regla |
|---------|-------|
| `percentOf(result, base)` | `null` si `base = 0`; si no, `100 × result / base` redondeado a 1 decimal, half away from zero (research #8). |
| `summarize(snapshot)` | `portfolioValue = Σ currentPrice`; `netWorth = balance + portfolioValue`; `cards = holdings.length`; `distinctPlayers` = playerIds distintos; `listedCards` = `listed`; `unquotedCards` = `currentPrice = 0`. |
| `unrealized(holdings)` | Incluidas: `currentPrice > 0` y `acquisitionValue !== null`. `credits = Σ (currentPrice − acquisitionValue)`; `percent = percentOf(credits, Σ acquisitionValue)`; `excludedCards` = con cotización y sin valor de adquisición. |
| `realized(sales)` | Incluidas: `acquisitionValue !== null`. `credits = Σ (price − acquisitionValue)`; `percent = percentOf(credits, Σ acquisitionValue)`; `excludedSales` = las demás. |
| `total(netWorth, initialGrant)` | `credits = netWorth − initialGrant`; `percent = percentOf(credits, initialGrant)`. |
| `byRarity(holdings)` | Las cuatro rarezas siempre, en orden `legendary, epic, rare, common`, con `cards` y `value = Σ currentPrice`. |
| `byPosition(holdings)` | Las cinco posiciones siempre, en orden `GK, DF, MF, FW, UNKNOWN`. |
| `mostValuable(holdings, 5)` | `currentPrice > 0`; orden `currentPrice desc, playerName asc, serial asc`. |
| `topGainers(holdings, 3)` | Incluidas de `unrealized` con `change > 0`; orden `change desc, changePercent desc, tokenId asc`. |
| `topLosers(holdings, 3)` | Incluidas de `unrealized` con `change < 0`; orden `change asc, changePercent asc, tokenId asc`. |

**Invariantes** (FR-014; el spec del modelo las verifica sobre datos generados):

- `netWorth = balance + portfolioValue`
- `Σ byRarity.value = Σ byPosition.value = portfolioValue`
- `Σ byRarity.cards = Σ byPosition.cards = cards`
- `unrealized.includedCards + unrealized.excludedCards + unquotedCards = cards`
- `realized.includedSales + realized.excludedSales = activity.sales.count`
- `total.credits = netWorth − initialGrant`
- `results.packs.spent = activity.packs.credits`

## 4. Respuesta (`ProfileStatsDto`)

DTOs en `profile/dto/profile-stats-response.dto.ts`, documentados con `@ApiProperty` (FR-003).
Las cartas de los tops llevan el `PlayerCardDto` que ya devuelve el historial (vía
`PlayerService.findCardsByIds`, solo para los ≤ 11 jugadores de los tops).

```text
ProfileStatsDto
├── computedAt: string (date-time)
├── summary
│   ├── balance, portfolioValue, netWorth: int
│   └── cards, distinctPlayers, listedCards, unquotedCards: int
├── results
│   ├── unrealized: { credits: int, percent: number|null, includedCards: int, excludedCards: int }
│   ├── realized:   { credits: int, percent: number|null, includedSales: int, excludedSales: int }
│   ├── total:      { credits: int, percent: number|null, initialGrant: int }
│   └── packs:      { spent: int, zeroMomentValue: int }
├── collection
│   ├── byRarity:   [{ rarity, cards: int, value: int }] × 4
│   ├── byPosition: [{ position, cards: int, value: int }] × 5
│   ├── mostValuable: HighlightCardDto[]  (≤ 5)
│   ├── topGainers:   HighlightCardDto[]  (≤ 3)
│   └── topLosers:    HighlightCardDto[]  (≤ 3)
└── activity
    ├── packs:     { count: int, credits: int }   créditos gastados
    ├── purchases: { count: int, credits: int }   créditos gastados
    ├── sales:     { count: int, credits: int }   créditos cobrados
    └── firstOperationAt: string (date-time) | null

HighlightCardDto
├── tokenId: uuid
├── serial: int (1–100)
├── rarity: 'common'|'rare'|'epic'|'legendary'   vigente
├── player: PlayerCardDto
├── currentValue: int
├── acquisitionValue: int | null
├── change: int | null              currentValue − acquisitionValue
└── changePercent: number | null
```

## 5. Estado y ciclo de vida

No hay estados nuevos. Las estadísticas son una vista calculada: cambian cuando cambia alguna
fuente (apertura, publicación, retiro, compra, venta, corrida de cotización) y la consulta
siguiente ya lo refleja, porque no hay caché (research #7, FR-015).
