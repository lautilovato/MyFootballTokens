---

description: "Tasks de la spec 21: métricas avanzadas del perfil del usuario"
---

# Tasks: Métricas avanzadas del perfil del usuario

**Input**: Design documents from `.specify/specs/21-metricas-avanzadas/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/profile-stats.openapi.yaml, quickstart.md

**Tests**: incluidos. El plan los define (Technical Context, research #12): `profile.model.spec.ts`
puro, `back/test/profile.e2e-spec.ts` contra PostgreSQL real y tests de Vitest en `/front`. El
proyecto exige e2e por spec en `back/test/*.e2e-spec.ts`.

**Organization**: por historia de usuario. Cada historia agrega su bloque a la respuesta de
`GET /profile/stats` (DTO, consulta, regla del modelo, e2e) y a la sección del perfil (componente
y test). Todas las rutas son relativas a la raíz del repo.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: puede correr en paralelo (otro archivo, sin depender de tareas incompletas)
- **[Story]**: historia a la que pertenece (US1–US4)

---

## Phase 1: Setup

**Purpose**: el módulo vacío registrado, para que las fases siguientes solo agreguen contenido.

- [X] T001 Crear `back/src/modules/profile/profile.module.ts` (`@Module({ imports: [AuthSharedModule, PlayerModule], controllers: [ProfileController], providers: [ProfileService, ProfileRepository] })`, con un comentario como el de `history.module.ts`: estadísticas del usuario de la sesión, spec 21, SQL propio de solo lectura) y los archivos mínimos que compilan: `profile.controller.ts` (`@ApiTags('Profile')`, `@Controller('profile')`, `@UseFilters(ApiErrorFilter)`, sin rutas todavía), `profile.service.ts` (`@Injectable()` con `ProfileRepository`, `PlayerService` y `PinoLoggerService` inyectados; `const LOG_CONTEXT = 'ProfileService'`), `profile.repository.ts` (`@Injectable()` con `EntityManager` de `@mikro-orm/postgresql`) y la carpeta `dto/`. Registrar `ProfileModule` en `back/src/app.module.ts` después de `HistoryModule`, con el comentario `// 21-metricas-avanzadas: estadísticas del perfil.`

---

## Phase 2: Foundational (bloquea todas las historias)

**Purpose**: la regla del precio compartida con el mercado (research #4), la foto consistente
con las cartas actuales y su valor de adquisición (research #2, #5), el endpoint con su
seguridad (FR-001, FR-002) y el servicio y la sección del front con sus estados (FR-020).

- [X] T002 [P] En `back/src/modules/player/player.model.ts`, agregar `export function currentPriceSql(alias = 'p'): string` que devuelve `round(${alias}."base_value")::int`, con el comentario que hoy está sobre `PRICE_SQL` en `market.repository.ts` (precio del token = cotización vigente, espejo de `player.base_value`, 0 = sin cotización; 09 research #2; spec 21 research #4). Agregar en `back/src/modules/player/player.model.spec.ts` un caso con el alias por defecto y uno con otro alias.
- [X] T003 En `back/src/modules/market/market.repository.ts`, reemplazar `const PRICE_SQL = 'round(p."base_value")::int';` por `const PRICE_SQL = currentPriceSql('p');` importado de `../player/player.model` (mismo import que `raritySqlCase`), sin otro cambio. Correr `npm run test:e2e -- market history` en `back/`: pasan sin cambiar expectativas (depende de T002).
- [X] T004 [P] Crear `back/src/modules/profile/profile.model.ts` (puro, §7: sin Nest, sin base, sin caché) con los tipos `Position = 'GK' | 'DF' | 'MF' | 'FW' | 'UNKNOWN'`, `HoldingRow` y `ProfileSnapshot` exactamente como `data-model.md` §2 (por ahora `ProfileSnapshot` solo con `computedAt`, `balance` y `holdings`; las historias agregan sus campos) y `percentOf(result: number, base: number): number | null` (`null` si `base === 0`; si no, `100 × result / base` redondeado a 1 decimal, half away from zero: `Math.sign(x) * Math.round(Math.abs(x) * 10) / 10`). `Rarity` se importa con `import type` de `../player/player.model`.
- [X] T005 [P] Crear `back/src/modules/profile/profile.model.spec.ts` con los casos de `percentOf`: base 0 → `null`; 60/200 → 30; −60/300 → −20; 1/3 → 33.3; −1/3 → −33.3; 1/16 (6,25) → 6.3; −1/16 → −6.3.
- [X] T006 Implementar `loadSnapshot(userId: string): Promise<ProfileSnapshot>` en `back/src/modules/profile/profile.repository.ts`: `this.em.transactional(async (tx) => …, { isolationLevel: IsolationLevel.REPEATABLE_READ, readOnly: true })` (`IsolationLevel` de `@mikro-orm/core`, como `AdminRepository.loadSnapshot`), con dos consultas: (a) `select u."credits", now() as "computed_at" from "user" u where u."id" = ?`; (b) cartas actuales: `select t."id", t."serial", t."player_id", p."full_name", p."position", ${raritySqlCase('p."world_reputation"', 'common').sql} as "rarity", ${currentPriceSql('p')} as "current_price", acq."quote_price" as "acquisition_value", (l."id" is not null) as "listed" from "token" t join "player" p on p."id" = t."player_id" left join "listing" l on l."token_id" = t."id" and l."status" = 'activa' left join lateral (select e."quote_price" from "token_event" e where e."token_id" = t."id" and e."to_owner_id" = ? and e."type" in ('entrega_en_sobre', 'venta') order by e."created_at" desc, e."id" desc limit 1) acq on true where t."owner_id" = ? and t."status" = 'de_usuario'`, con los parámetros de la rareza en su posición. Comentar en el código por qué el `type` es obligatorio (research #2: `puesta_en_venta` y `retiro_de_venta` también tienen `to_owner_id` = vendedor). Mapear a `HoldingRow` con `Number(...)` y `acquisitionValue: null` cuando la columna es nula (depende de T002, T004).
- [X] T007 [P] Crear `back/src/modules/profile/dto/profile-stats-response.dto.ts` con `ProfileStatsDto` (por ahora solo `computedAt: string`, `@ApiProperty({ format: 'date-time', description: 'Momento de la lectura (FR-016)' })`); las historias agregan sus bloques. Mismo estilo de `@ApiProperty` que `history/dto/operations-response.dto.ts`.
- [X] T008 Agregar `getStats(userId: string): Promise<ProfileStatsDto>` en `back/src/modules/profile/profile.service.ts`: mide con `performance.now()`, llama a `loadSnapshot`, arma el DTO con `computedAt = snapshot.computedAt.toISOString()` y loguea `this.logger.event(LOG_CONTEXT, 'profile stats computed', { userId, cards: snapshot.holdings.length, durationMs })` (research #11). Sin caché (research #7) (depende de T006, T007).
- [X] T009 Agregar la ruta en `back/src/modules/profile/profile.controller.ts`: `@Get('stats')`, `@UseGuards(JwtAuthGuard)`, `@ApiBearerAuth(SWAGGER_BEARER_SCHEME)`, `@ApiOperation` con el `summary` y la `description` del contrato, `@ApiResponse` 200 (`type: ProfileStatsDto`), 401 `UNAUTHENTICATED` y 500 `INTERNAL_ERROR`; el usuario sale de `@CurrentUser() user: AuthenticatedUser` y se llama `profileService.getStats(user.id)`. Sin `@Query` ni `@Param` (FR-002). Mismos imports que `history.controller.ts` (depende de T008).
- [X] T010 Crear `back/test/profile.e2e-spec.ts` con el arranque de `back/test/history.e2e-spec.ts` (`AppModule`, `ValidationPipe`, `cleanAll`, `seedPlayers`, `TokensService.emitMissing()`, `resetCaches`, `registerUser`, `setCredits`) y un helper `stats(app, jwt)` = `GET /profile/stats` con `Authorization: Bearer`. Casos: sin header → 401 con `code: 'UNAUTHENTICATED'` y `correlationId`; con sesión → 200 con `computedAt` ISO (depende de T009).
- [X] T011 [P] Crear `front/src/services/profile.service.ts`: los tipos de la respuesta tal cual `contracts/profile-stats.openapi.yaml` (`ProfileStats`, `ProfileSummary`, `ProfileResults`, `ProfileCollection`, `HighlightCard` con `player: ApiPlayerCard` de `./players.service`, `ProfileActivity`, `CountAndCredits`), `getProfileStats(): Promise<ProfileStats>` con `httpClient.get('/profile/stats')` de `./http-client`, y `profileStatsErrorMessage(code: string | null): string` («No pudimos cargar tus estadísticas.» por defecto; para `UNAUTHENTICATED`, «Tu sesión venció. Volvé a iniciar sesión.»). Comentario de cabecera con el enlace al contrato, como `history.service.ts`.
- [X] T012 [P] Crear `front/src/components/SignedCredits.tsx` (presentacional, sin red): props `value: number | null`, `percent?: number | null`, `unit?: string` (por defecto `'créditos'`). `value > 0` → `+` y ▲ en `text-neon-green`; `< 0` → `−` (signo menos U+2212) y ▼ en `text-error-red`; `0` → `±0` en `text-slate-400`; `null` → «—». Créditos con `toLocaleString('es-AR')` y porcentaje con un decimal y coma (`+30,0 %`). La flecha va con `aria-hidden` y el contenedor con `aria-label` «ganancia de 60 créditos (30,0 %)», «pérdida de 60 créditos (20,0 %)» o «sin cambios» (FR-018).
- [X] T013 [P] Crear `front/src/components/__tests__/signed-credits.test.tsx` con el patrón de render de `operation-history.test.tsx` (`createRoot` + `act`): positivo, negativo, cero, nulo, porcentaje nulo; verifica texto, signo, flecha y `aria-label`, y que la diferencia entre ganancia y pérdida existe sin mirar clases de color.
- [X] T014 Crear `front/src/components/ProfileStats.tsx` (presentacional, sin red y sin imports de `services/`, constitución §7): declara y exporta `ProfileStatsView` y sus tipos anidados (`SummaryView`, `ResultsView`, `CollectionView`, `HighlightCardView`, `ActivityView`), que las historias completan; props `stats: ProfileStatsView | null`, `loading: boolean`, `error: string | null`, `onRetry: () => void`. Envuelve todo en `<section aria-labelledby>` con título «Mis estadísticas» y la fecha de cálculo. Estados (FR-020): `loading` → bloque esqueleto con `aria-busy`; `error` → mensaje con `role="alert"` y botón «Reintentar» (`Button` existente); con datos → los bloques que agregan las historias. Estilo de tarjetas como `AdminStatCard` (`bevel bg-navy-card`), solo Tailwind.
- [X] T015 Crear `front/src/services/profile-stats.mapper.ts` con `toProfileStatsView(stats: ProfileStats): ProfileStatsView` (tipos de `./profile.service` y, con `import type`, de `../components/ProfileStats`), con un comentario como el de `player-card.mapper.ts`: la traducción vive en `services/` porque es la única capa que conoce la forma de las respuestas del backend (§7). Convierte rareza y posición a etiquetas en español, reduce `player` de cada carta destacada a `{ name }` y deja nulos y números intactos. Crear `front/src/services/__tests__/profile-stats.mapper.test.ts` con el ejemplo del contrato; las historias agregan sus casos (depende de T011, T014).
- [X] T016 En `front/src/pages/ProfilePage.tsx`, pedir `getProfileStats()` al montar y guardar `toProfileStatsView(respuesta)`, en paralelo con el historial y con su propio estado (`stats`, `statsLoading`, `statsError`) y su propio `requestId`, de modo que el error de uno no afecta al otro; dibujar `<ProfileStats …/>` entre el `<header>` y `<OperationHistory>` (SC-004), con `onRetry` que vuelve a pedir solo las estadísticas. Actualizar el comentario de la página (spec 21 FR-017) (depende de T014, T015).
- [X] T017 En `front/src/pages/__tests__/profile-page.test.tsx`, mockear `../../services/profile.service` (`getProfileStats: vi.fn()`, como el mock de `history.service`) para que los casos existentes no cambien, y agregar: cargando; error de estadísticas con «Reintentar» que vuelve a pedirlas mientras el historial sigue dibujado; error del historial con las estadísticas dibujadas (FR-020) (depende de T016).

**Checkpoint**: `GET /profile/stats` responde con sesión y 401 sin ella; el perfil muestra la
sección con sus estados. Ningún número todavía.

---

## Phase 3: User Story 1 - Ver cuánto vale lo que tengo (Priority: P1) 🎯 MVP

**Goal**: saldo, portfolio a la cotización vigente, patrimonio, cartas, jugadores distintos,
publicadas y sin cotización (FR-004, FR-005).

**Independent Test**: un usuario con cartas y saldo conocidos ve los totales calculados a mano
con sus cartas y la cotización vigente de cada jugador (quickstart §1, casos US1).

### Tests for User Story 1

- [X] T018 [P] [US1] En `back/src/modules/profile/profile.model.spec.ts`, casos de `summarize`: 3 cartas a 100, 250 y 400 con saldo 500 → portfolio 750, patrimonio 1.250, 3 cartas, 3 jugadores (US1-1); dos cartas del mismo jugador → `distinctPlayers` 1; una publicada cuenta en el portfolio y en `listedCards` (US1-2); una con `currentPrice` 0 cuenta en `cards` y `unquotedCards` y no suma (US1-3); sin cartas → portfolio 0, patrimonio = saldo (US1-4).
- [X] T019 [P] [US1] En `back/test/profile.e2e-spec.ts`, `describe('US1 resumen')`: jugadores sembrados con precios 100, 250 y 400 (`seedPlayers` con `reputation: null` para que no entren en sobres) y uno con precio 0; `grantTokens` de `support/market-fixtures` le da una carta de cada uno; `setCredits` 500 → `summary` = `{ balance: 500, portfolioValue: 750, netWorth: 1250, cards: 4, distinctPlayers: 4, listedCards: 0, unquotedCards: 1 }`. Publicar una carta con `publish` → `listedCards` 1 y `portfolioValue` igual; retirarla con `withdraw` → igual que antes. Usuario recién registrado → `balance` = créditos iniciales del entorno, `portfolioValue` 0, `netWorth` = `balance`. Dos usuarios: cada uno ve solo sus cartas (FR-002, SC-005). `summary.cards` = suma de `count` de `GET /inventory` y `summary.balance` = `GET /credits` (SC-002).

### Implementation for User Story 1

- [X] T020 [US1] En `back/src/modules/profile/profile.model.ts`, agregar `summarize(snapshot)` según `data-model.md` §3, el tipo de su resultado `ProfileSummary` y `buildProfileStats(snapshot)`, que por ahora devuelve `{ summary }` y al que cada historia le agrega su bloque (depende de T004).
- [X] T021 [US1] En `back/src/modules/profile/dto/profile-stats-response.dto.ts`, agregar `ProfileSummaryDto` (los siete enteros de `contracts/profile-stats.openapi.yaml` `Summary`, cada uno con `@ApiProperty({ type: 'integer', minimum: 0, description })`) y el campo `summary` en `ProfileStatsDto`.
- [X] T022 [US1] En `back/src/modules/profile/profile.service.ts`, armar el DTO desde `buildProfileStats(snapshot)` (por ahora `summary`); el service no llama a cada regla por separado (depende de T020, T021).
- [X] T023 [US1] En `front/src/components/ProfileStats.tsx`, bloque «Resumen»: tarjetas de patrimonio, portfolio y saldo primero (SC-004), luego cartas, jugadores distintos, publicadas y, si `unquotedCards > 0`, «N cartas sin cotización (no suman valor)». Créditos con `toLocaleString('es-AR')`. Completar su parte de la traducción en `front/src/services/profile-stats.mapper.ts`, con su caso en `front/src/services/__tests__/profile-stats.mapper.test.ts`.
- [X] T024 [P] [US1] Crear `front/src/components/__tests__/profile-stats.test.tsx`: con un `ProfileStats` de ejemplo (el del contrato) se ven patrimonio, portfolio, saldo y cartas con su formato; `unquotedCards: 0` no muestra la leyenda; estados `loading` y `error` con `onRetry` llamado al tocar «Reintentar».

**Checkpoint**: US1 completa y verificable sola: el perfil muestra cuánto vale lo que tengo.

---

## Phase 4: User Story 2 - Saber si gané o perdí (Priority: P1)

**Goal**: resultado no realizado, realizado y total, gasto en sobres y valor en momento cero de
lo obtenido (FR-006 a FR-010).

**Independent Test**: un usuario que abrió un sobre, compró una carta y vendió otra ve los tres
resultados, que coinciden con el cálculo a mano desde `GET /history/operations`.

### Tests for User Story 2

- [X] T025 [P] [US2] En `back/src/modules/profile/profile.model.spec.ts`, casos de `unrealized`, `realized` y `total`: adquisición 200 → vigente 260 = +60 (+30) (US2-1); 300 → 240 = −60 (−20) (US2-2); venta a 350 de una adquirida a 200 = +150 (US2-3); entrega 2.000, saldo 900, portfolio 1.400 → +300 (+15) (US2-4); carta con cotización y `acquisitionValue` nulo → fuera de la suma y en `excludedCards`; carta sin cotización → ni incluida ni excluida; venta sin adquisición → `excludedSales`; sin cartas incluidas o entrega 0 → `percent` nulo.
- [X] T026 [P] [US2] En `back/test/profile.e2e-spec.ts`, `describe('US2 resultados')`: (a) `grantTokens` de un jugador a 200 y luego `seedQuote` a 260 (con `mirror`) → `unrealized` `{ credits: 60, percent: 30, includedCards: 1, excludedCards: 0 }`; (b) compra en el mercado a 300 a otro usuario (`publish` + `purchase`) y `seedQuote` a 240 → esa carta aporta −60; (c) vendedor que obtuvo la carta a 200 y la vende a 350 → su `realized.credits` 150; (d) un `seedQuote` nuevo y la misma carta comprada de vuelta por el vendedor original a ese precio (el precio siempre es la cotización vigente, §5) → nueva adquisición (Edge Case «vendida y vuelta a comprar»); (e) publicar y retirar no cambia el valor de adquisición (research #2); (f) `total.credits = summary.netWorth − total.initialGrant`; (g) tras abrir un sobre con `openPack`, `packs.spent` = `price` de la apertura y `packs.zeroMomentValue` = suma de `quote_price` de sus cartas en `pack_opening_card` (US2-5).

### Implementation for User Story 2

- [X] T027 [US2] En `back/src/modules/profile/profile.repository.ts`, ampliar `loadSnapshot` y `ProfileSnapshot` (en `profile.model.ts`) con: `initialGrant` (`select coalesce(sum("amount"), 0)::int from "credit_movement" where "user_id" = ? and "type" = 'entrega_inicial'`); `sales: SaleRow[]` (`select tp."token_id", tp."price", acq."quote_price" as "acquisition_value" from "token_purchase" tp left join lateral (select e."quote_price" from "token_event" e where e."token_id" = tp."token_id" and e."to_owner_id" = ? and e."type" in ('entrega_en_sobre', 'venta') and e."created_at" < tp."created_at" order by e."created_at" desc, e."id" desc limit 1) acq on true where tp."seller_id" = ?`); y `packs: { count, spent, zeroMomentValue }` (`count(*)` y `sum("price")` de `pack_opening` del usuario; `sum(poc."quote_price")` de `pack_opening_card` unida a esas aperturas, nulos fuera). Todo dentro de la misma transacción (FR-014).
- [X] T028 [US2] En `back/src/modules/profile/profile.model.ts`, agregar `SaleRow`, `unrealized(holdings)`, `realized(sales)` y `total(netWorth, initialGrant)` según `data-model.md` §3, y sumar `results` a `buildProfileStats` (`packs.spent` y `packs.zeroMomentValue` desde `snapshot.packs`) (depende de T020, T027).
- [X] T029 [US2] En `back/src/modules/profile/dto/profile-stats-response.dto.ts`, agregar `UnrealizedResultDto`, `RealizedResultDto`, `TotalResultDto`, `PacksResultDto` y `ProfileResultsDto` según `Results` del contrato (`percent` con `@ApiProperty({ type: Number, nullable: true, description: 'Un decimal; nulo si la base es 0' })`), y el campo `results` en `ProfileStatsDto`.
- [X] T030 [US2] En `back/src/modules/profile/profile.service.ts`, copiar `results` de `buildProfileStats` al DTO y sumar `sales: snapshot.sales.length` al evento de log (depende de T028, T029).
- [X] T031 [US2] En `front/src/components/ProfileStats.tsx`, bloque «Resultados»: resultado total (con la entrega inicial como referencia: «sobre 2.000 créditos iniciales»), no realizado y realizado con `SignedCredits`, la leyenda «N cartas sin valor de compra no se cuentan» cuando `excludedCards` o `excludedSales` > 0, y «Gastaste X en sobres; sus cartas valían Y al abrirlos» (US2-5). El resultado total va en la primera fila, junto al patrimonio (SC-004). Completar su parte de la traducción en `front/src/services/profile-stats.mapper.ts`, con su caso en `front/src/services/__tests__/profile-stats.mapper.test.ts`.
- [X] T032 [P] [US2] En `front/src/components/__tests__/profile-stats.test.tsx`, casos de US2: total, no realizado y realizado con signo; percent nulo → «—»; leyenda de excluidas solo cuando corresponde; texto del gasto en sobres.

**Checkpoint**: US1 y US2 completas: el usuario sabe cuánto tiene y si ganó o perdió.

---

## Phase 5: User Story 3 - Entender mi colección (Priority: P2)

**Goal**: cartas y valor por rareza y por posición, top 5 valiosas, hasta 3 subas y 3 bajas,
con resumen de la colección en el perfil y enlace al inventario completo (FR-011, FR-012,
FR-017, FR-019).

**Independent Test**: un usuario con cartas de varias rarezas y posiciones ve la distribución y
los tops, que coinciden con su inventario.

### Tests for User Story 3

- [X] T033 [P] [US3] En `back/src/modules/profile/profile.model.spec.ts`, casos de `byRarity`, `byPosition`, `mostValuable`, `topGainers` y `topLosers`: las cuatro rarezas y las cinco posiciones siempre, en el orden de `data-model.md` §3, con ceros (US3-1, US3-2); con 7 cartas, 5 valiosas en orden y con desempate por nombre y número (US3-3); subas y bajas excluyen cambio 0, cartas sin cotización y sin adquisición, y desempatan por porcentaje y `tokenId` (US3-4); entrada en otro orden → misma salida (FR-012).
- [X] T034 [P] [US3] En `back/test/profile.e2e-spec.ts`, `describe('US3 colección')`: jugadores con reputaciones de las cuatro rarezas y posiciones distintas (actualizar `player.position` con `em.fork().execute` después de `seedPlayers`, que siembra todo como `MF`); `byRarity` y `byPosition` con las cantidades y valores esperados y `Σ value = summary.portfolioValue`; `mostValuable` con `player.name`, `rarity`, `serial` y `currentValue`; una suba y una baja con `seedQuote` en `topGainers` / `topLosers` con `change` y `changePercent`.

### Implementation for User Story 3

- [X] T035 [US3] En `back/src/modules/profile/profile.model.ts`, agregar `byRarity`, `byPosition`, `mostValuable(holdings, 5)`, `topGainers(holdings, 3)` y `topLosers(holdings, 3)` según `data-model.md` §3, y el tipo `HighlightRow` (`tokenId`, `serial`, `playerId`, `rarity`, `currentValue`, `acquisitionValue`, `change`, `changePercent`), y sumar `collection` a `buildProfileStats`. Reusar `RARITIES` de `player.model.ts` para el orden (depende de T028).
- [X] T036 [US3] En `back/src/modules/profile/dto/profile-stats-response.dto.ts`, agregar `RarityBucketDto`, `PositionBucketDto` (`position` con `enum: PlayerPosition`), `HighlightCardDto` (con `player: PlayerCardDto` de `../../player/dto/player-response.dto`) y `ProfileCollectionDto` según `Collection` del contrato, y el campo `collection` en `ProfileStatsDto`.
- [X] T037 [US3] En `back/src/modules/profile/profile.service.ts`, copiar `collection` de `buildProfileStats` al DTO: de los tres tops, juntar sus `playerId` distintos (≤ 11), una sola llamada a `playerService.findCardsByIds(ids)` y armar `HighlightCardDto` con `player` del mapa (depende de T035, T036).
- [X] T038 [US3] En `front/src/components/ProfileStats.tsx`, bloque «Mi colección»: `AdminBarChart` (de `./AdminBarChart`) con `collection.byRarity` (`label` en español: Legendaria, Épica, Rara, Común; colores de rareza de la paleta) y su tabla (FR-019); tabla por posición (Arquero, Defensor, Mediocampista, Delantero, Sin posición); lista «Mis cartas más valiosas» con jugador, rareza, `#serial` y valor; «Las que más subieron» y «Las que más bajaron» con `SignedCredits`; `Link` de `react-router-dom` «Ver inventario completo» a `/inventory` (FR-017). Con `summary.cards === 0`, en lugar de este bloque, «Todavía no tenés cartas» con `Link` «Abrir un sobre» a `/packs` (FR-020). Completar su parte de la traducción en `front/src/services/profile-stats.mapper.ts`, con su caso en `front/src/services/__tests__/profile-stats.mapper.test.ts`. Las etiquetas de rareza y posición salen del mapper, no del componente.
- [X] T039 [P] [US3] En `front/src/components/__tests__/profile-stats.test.tsx`, casos de US3: la tabla de rareza tiene las cuatro filas con sus números; el top muestra jugador, rareza y número; el enlace apunta a `/inventory`; sin cartas → invitación con enlace a `/packs` y sin gráfico. Envolver en `MemoryRouter` por los `Link`.

**Checkpoint**: US1 a US3 completas: el perfil resume la colección y lleva al inventario.

---

## Phase 6: User Story 4 - Ver mi actividad (Priority: P3)

**Goal**: sobres abiertos, cartas compradas y vendidas con sus créditos, y fecha de la primera
operación (FR-013).

**Independent Test**: los conteos coinciden con el historial de operaciones del usuario.

### Tests for User Story 4

- [X] T040 [P] [US4] En `back/test/profile.e2e-spec.ts`, `describe('US4 actividad')`: un usuario que abre sobres con `openPack`, compra 2 cartas y vende 1 → `activity` con esos conteos y créditos, y `firstOperationAt` = la primera de esas operaciones; los conteos coinciden con `GET /history/operations` filtrado (SC-001); usuario sin operaciones → todo 0 y `firstOperationAt` nulo (US4-2).

### Implementation for User Story 4

- [X] T041 [US4] En `back/src/modules/profile/profile.repository.ts`, ampliar `loadSnapshot` y `ProfileSnapshot` con `purchases: { count, spent }` (`token_purchase` con `buyer_id = ?`), `salesTotals: { count, earned }` (`seller_id = ?`) y `firstOperationAt` (`least` de los `min("created_at")` de `pack_opening`, compras y ventas; `null` si los tres son nulos), en la misma transacción (depende de T027).
- [X] T042 [US4] En `back/src/modules/profile/dto/profile-stats-response.dto.ts`, agregar `CountAndCreditsDto` y `ProfileActivityDto` (`firstOperationAt` con `@ApiProperty({ type: String, format: 'date-time', nullable: true })`), y el campo `activity` en `ProfileStatsDto`; sumar `activity` a `buildProfileStats` en `back/src/modules/profile/profile.model.ts` (`packs` desde `snapshot.packs`) y copiarlo al DTO en `back/src/modules/profile/profile.service.ts` (depende de T041).
- [X] T043 [US4] En `front/src/components/ProfileStats.tsx`, bloque «Actividad»: sobres abiertos y créditos gastados, cartas compradas y créditos gastados, cartas vendidas y créditos cobrados, y «Operás desde el …» con la fecha en `es-AR` (oculto si es nulo). Completar su parte de la traducción en `front/src/services/profile-stats.mapper.ts`, con su caso en `front/src/services/__tests__/profile-stats.mapper.test.ts`.
- [X] T044 [P] [US4] En `front/src/components/__tests__/profile-stats.test.tsx`, casos de US4: los tres conteos con sus créditos; con `firstOperationAt` nulo no aparece la fecha.

**Checkpoint**: las cuatro historias completas.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: consistencia (FR-014), frescura (FR-015), rendimiento (SC-003) y verificación final.

- [X] T045 [P] En `back/src/modules/profile/profile.model.spec.ts`, test de invariantes de `data-model.md` §3 sobre 200 snapshots generados con un generador pseudoaleatorio con semilla fija (sin librerías nuevas): patrimonio, sumas por rareza y posición, incluidas + excluidas + sin cotización = cartas, total y `packs.spent` (FR-014). Los genera y verifica a través de `buildProfileStats(snapshot)`.
- [X] T046 [P] En `back/test/profile.e2e-spec.ts`, `describe('FR-015 frescura')`: abrir un sobre, publicar, retirar, comprar y vender se ven en la consulta inmediatamente siguiente; un `seedQuote` nuevo (con `mirror`) cambia `portfolioValue` en la consulta siguiente.
- [X] T047 En `back/test/profile.e2e-spec.ts`, `describe('SC-003 rendimiento')`: 5 jugadores × 100 cartas con `grantTokens`, un pedido de calentamiento y 20 secuenciales; p95 (19.º tiempo ordenado) < 1000 ms; `summary.cards` 500.
- [X] T048 Correr en `back/`: `npm run lint`, `npm test` (incluye `profile.model.spec.ts` y `player.model.spec.ts`), `npm run test:arch` (spec 17: el módulo tiene los cinco elementos, el modelo es puro, el controller no usa el repositorio) y `npm run test:e2e` completo. Corregir lo que falle sin tocar expectativas de otras specs.
- [X] T049 Correr en `front/`: `npm run lint` y `npm test`.
- [X] T050 Verificar a mano según `.specify/specs/21-metricas-avanzadas/quickstart.md` §2 y §3: `curl` contra `GET /profile/stats`, Swagger en `/api` con el esquema completo (FR-003), la sección arriba del historial en escritorio sin desplazarse (SC-004), ganancias y pérdidas distinguibles en escala de grises (FR-018), estados vacío y de error. Anotar en este archivo lo que no se haya podido verificar.
  - Resultado (2026-11-29): suite completa en verde (back: 420 unitarios, 366 e2e en 18 suites, arquitectura y lint; front: 386 tests y lint). A mano, en el front local con un usuario nuevo y un sobre Raro: sección arriba del historial, patrimonio = saldo + portfolio, suma por rareza y por posición = portfolio, enlaces a `/inventory` y `/packs`, ▲/+ en verde para la ganancia, y Swagger (`/api-json`) con la ruta y sus 13 esquemas.
  - No verificado a mano: el ancho de 1280 px (se miró a 1024 y 800 px, donde la primera fila igual entra sin desplazarse), el modo escala de grises (FR-018 queda cubierto por `signed-credits.test.tsx`: signo y flecha sin depender del color) y el estado de error con el backend detenido (cubierto por `profile-page.test.tsx`).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: sin dependencias.
- **Foundational (Phase 2)**: depende de T001. Bloquea todas las historias.
- **US1 (Phase 3)**: depende de la Phase 2.
- **US2 (Phase 4)**: depende de la Phase 2 y de T020 (`summarize` y `buildProfileStats`, por el patrimonio del total).
- **US3 (Phase 5)**: depende de la Phase 2 y de T028 (`unrealized`, por las subas y bajas).
- **US4 (Phase 6)**: depende de la Phase 2 y de T027 (`packs` del snapshot).
- **Polish (Phase 7)**: depende de las historias que se entreguen.

### User Story Dependencies

- **US1 (P1)**: independiente después de la Phase 2.
- **US2 (P1)**: usa el patrimonio de US1; se prueba sola con sus propios casos.
- **US3 (P2)**: usa el criterio de inclusión de US2 para subas y bajas; la distribución y el top
  de valiosas solo necesitan la Phase 2.
- **US4 (P3)**: comparte la consulta de sobres con US2; se prueba sola.

### Within Each User Story

- Tests del modelo y e2e primero (fallan), después modelo → DTO → service → front.
- `profile.model.ts`, `profile.repository.ts`, `profile.service.ts`, el DTO,
  `ProfileStats.tsx`, `profile-stats.mapper.ts` y su test, `profile.model.spec.ts`, `profile.e2e-spec.ts` y `profile-stats.test.tsx`
  los tocan varias historias: dentro de una historia, las tareas sobre el mismo archivo van en
  orden; entre historias, no en paralelo.

### Parallel Opportunities

- Phase 2: T002, T004, T005, T007, T011, T012 y T013 juntos (archivos distintos).
- Cada historia: el caso del modelo y el caso e2e juntos (T018/T019, T025/T026, T033/T034).
- Front y back de una misma historia en paralelo una vez que el DTO de la historia está escrito
  (los tipos del front ya están completos desde T011).
- Polish: T045 y T046 juntos; T047 después de T046 (mismo archivo).

---

## Parallel Example: Foundational

```text
Task: "currentPriceSql en player/player.model.ts (T002)"
Task: "Tipos y percentOf en profile/profile.model.ts (T004)"
Task: "Tipos y getProfileStats en front/src/services/profile.service.ts (T011)"
Task: "SignedCredits en front/src/components/SignedCredits.tsx (T012)"
```

## Parallel Example: User Story 2

```text
Task: "Casos de unrealized, realized y total en profile.model.spec.ts (T025)"
Task: "describe('US2 resultados') en back/test/profile.e2e-spec.ts (T026)"
```

---

## Implementation Strategy

### MVP First (US1)

1. Phase 1 y Phase 2: endpoint con sesión, foto consistente con las cartas actuales y sección
   del perfil con sus estados.
2. Phase 3: el resumen.
3. **Validar**: casos US1 del e2e y la sección en `/profile` con saldo, portfolio y patrimonio.

### Incremental Delivery

1. US1 → cuánto tengo.
2. US2 → si gané o perdí (lo que el usuario pidió explícitamente).
3. US3 → composición de la colección y enlace al inventario.
4. US4 → actividad.
5. Polish → invariantes, frescura, rendimiento y verificación manual.

---

## Notes

- [P] = otro archivo y sin dependencias pendientes.
- Sin migraciones, sin caché y sin dependencias nuevas (plan, research #7).
- El endpoint nunca recibe un id de usuario (FR-002): no agregar `@Query` ni `@Param`.
- El valor de adquisición se lee de `token_event` filtrando por `type` (research #2): sin ese
  filtro, publicar y retirar una carta cambia su costo.
- Mover `PRICE_SQL` (T003) no puede cambiar ninguna respuesta del mercado.
- Commit por tarea o grupo lógico.
