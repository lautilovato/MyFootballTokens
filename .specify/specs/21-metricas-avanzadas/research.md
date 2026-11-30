# Research: Métricas avanzadas del perfil del usuario

**Feature**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md) | **Fecha**: 2026-11-29

Relevamiento del código actual (`back/src`, `front/src`) y decisiones que cierran los puntos que la
spec deja al plan. No quedan `NEEDS CLARIFICATION`.

---

## 1. Dónde vive el cálculo

**Decision**: módulo de dominio nuevo `back/src/modules/profile/` con sus cinco elementos
(`profile.module.ts`, `profile.controller.ts`, `profile.service.ts`, `profile.repository.ts`,
`dto/`) más `profile.model.ts` y su `profile.model.spec.ts`. `@Controller('profile')` expone
`GET /profile/stats`.

**Rationale**: las estadísticas cruzan sobres, mercado, créditos y tokens, y no son de ninguno de
ellos. `HistoryModule` (spec 10) ya resolvió lo mismo con SQL propio de solo lectura sobre esas
tablas y `PlayerService` para las cartas; se sigue ese patrón. La ruta `/profile` coincide con la
pantalla del front (`/profile`) y con lo que pide FR-001.

**Alternatives considered**:
- Agregarlo a `history`: mezcla una lista paginada con un agregado; el controller quedaría con
  dos responsabilidades y la ruta sería `/history/stats`, que no es lo que pide FR-001.
- Agregarlo a `tokens` (inventario): solo cubre US1; US2 y US4 leen compras, ventas y sobres.
- Componer desde los services de `packs`, `market`, `credits` y `tokens`: cuatro lecturas en
  momentos distintos, sin una foto única (rompe FR-014) y con métodos nuevos en cuatro módulos.

## 2. Valor de adquisición

**Decision**: se lee de `token_event`. El valor de adquisición de una carta, para un usuario y un
instante de referencia, es el `quote_price` del **último** evento del token con
`to_owner_id = usuario`, `type in ('entrega_en_sobre', 'venta')` y `created_at <=` el instante de
referencia (desempate por `id`).

- Cartas actuales: el instante de referencia es "ahora" → la adquisición vigente.
- Ventas (resultado realizado): el instante de referencia es el `created_at` de la compra
  (`token_purchase`) en la que el usuario fue vendedor → la adquisición que precedió a esa venta
  (Edge Case "vendida y vuelta a comprar").

**Rationale**: `token_event` es inmutable (trigger, 08 FR-040) y ya registra en cada entrega de
sobre la cotización del momento cero (§5) y en cada venta el precio pagado (09: el evento `venta`
lleva `quote_price = price`). Un solo origen para los dos casos de FR-010. Los índices
`token_event_token_id_created_at_index` y `token_event_to_owner_id_index` ya existen.

**Cuidado**: los eventos `puesta_en_venta` y `retiro_de_venta` también tienen
`to_owner_id = vendedor` (el token no cambia de dueño). Por eso el filtro por `type` es
obligatorio: sin él, publicar y retirar una carta "reiniciaría" su valor de adquisición a la
cotización del día.

**Alternatives considered**:
- `pack_opening_card.quote_price` + `token_purchase.price`: dos fuentes con un `union` y la misma
  lógica de "última antes de"; no agrega información y duplica la regla.
- Repartir el precio del sobre entre sus cartas: descartado por la spec (Assumptions).

## 3. Cartas sin valor de adquisición

**Decision**: si el `quote_price` de la adquisición es nulo (el jugador no tenía cotización al
salir del sobre), la carta cuenta en la cantidad y, si hoy cotiza, en el portfolio, pero **queda
fuera** del resultado no realizado y de los tops de subas y bajas. Lo mismo para una venta cuya
adquisición no tiene valor: queda fuera del resultado realizado. La respuesta informa cuántas
quedaron fuera (`excludedCards` en cada resultado).

**Rationale**: §5 prohíbe un precio por defecto; tomarlo como 0 inflaría la ganancia. Informar la
cantidad mantiene los totales verificables a mano (SC-001).

**Alternatives considered**: valor 0 (inventa una ganancia); usar la primera cotización posterior
(inventa un costo que nadie pagó).

## 4. Cotización vigente y rareza

**Decision**: precio vigente = `round(player.base_value)::int`, con 0 = sin cotización; rareza
vigente = `raritySqlCase('p."world_reputation"', 'common')`. Son exactamente las expresiones de
`MarketRepository` (`PRICE_SQL`, `RARITY`). `PRICE_SQL` hoy es una constante privada del
repositorio del mercado: se mueve a `player.model.ts` como `currentPriceSql(alias)`, junto a
`raritySqlCase`, y el mercado pasa a importarla.

**Rationale**: FR-005 exige la misma cotización que usa el mercado. El §7 dice que una regla
compartida va en el modelo del dominio y se importa, no se copia. `player.base_value` es el espejo
de la cotización vigente que actualiza cada corrida (07/09), así que una corrida nueva se refleja
en la consulta siguiente.

**Alternatives considered**: copiar el SQL en `profile.repository.ts` (dos copias de la regla del
precio); leer `player_quote` del último cálculo (otra fuente distinta de la del mercado).

## 5. Una sola lectura consistente

**Decision**: `ProfileRepository.loadSnapshot(userId)` corre todas sus consultas dentro de
`em.transactional(…, { isolationLevel: IsolationLevel.REPEATABLE_READ, readOnly: true })`, como
`AdminRepository.loadSnapshot`. El saldo se lee de `user.credits` dentro de esa misma transacción
(no de `CreditsService`). `computedAt` es `now()` de la transacción.

**Rationale**: FR-014 pide que todo cuadre (suma por rareza = portfolio, patrimonio = saldo +
portfolio). Con lecturas en momentos distintos, una compra en el medio desarmaría la cuenta. Es el
mismo problema que resolvió el panel (11 FR-026).

## 6. Dónde se agrega: SQL o modelo

**Decision**: el repositorio devuelve **filas por carta** (cartas actuales: token, jugador,
número, rareza vigente, posición, precio vigente, valor de adquisición, si está publicada) y
**filas por venta** (precio cobrado, valor de adquisición), más los agregados de actividad y de
sobres calculados en SQL (conteos y sumas). Todo lo demás —portfolio, patrimonio, resultados,
porcentajes, distribución por rareza y posición, tops— lo calcula `profile.model.ts`, puro.

**Rationale**: los totales y las distribuciones salen de las mismas filas, así que cuadran por
construcción (FR-014). El modelo es testeable sin base (§7) con los escenarios de la spec tal
cual. El volumen es chico: SC-003 habla de 500 cartas, es decir 500 filas de pocas columnas.

**Alternatives considered**: todo en SQL con `grouping sets` (reglas de negocio repartidas entre
SQL y TS, difícil de testear sin base); todo en TS leyendo eventos crudos (más filas y más
lógica para lo mismo).

## 7. Caché

**Decision**: **sin caché Redis** para `GET /profile/stats`. Se calcula en cada pedido. No se
agrega área en `CACHE_AREAS`.

**Rationale**: FR-015 pide que la operación propia se vea en la consulta siguiente. Una clave por
usuario obligaría a invalidarla desde `packs` (apertura), `market` (publicar, retirar, comprar,
vender, también para la contraparte) y `quotes` (cada corrida cambia el valor de todos los
usuarios), con acoplamiento a claves ajenas. La consulta no es compartida entre usuarios ni de
alta frecuencia: se pide al entrar al perfil. Con los índices existentes cumple SC-003 sin caché
(se verifica en quickstart). La spec lo permite ("Si se usa la caché…"). Queda en Complexity
Tracking porque el §2 pide Redis para consultas frecuentes.

**Alternatives considered**: clave `profile:stats:{userId}` con TTL corto (viola FR-015 durante
el TTL); clave versionada por usuario incrementada desde packs y market (acoplamiento y la corrida
de cotización igual invalida a todos).

## 8. Porcentajes, redondeo y desempates

**Decision**:
- Créditos: enteros (§5), tal cual.
- Porcentaje: `100 × resultado / base`, redondeado a **1 decimal** (half away from zero), como
  número; `null` si la base es 0 o no hay cartas incluidas.
- Resultado no realizado: base = suma de valores de adquisición de las cartas incluidas.
  Resultado realizado: base = suma de valores de adquisición de las ventas incluidas. Resultado
  total: base = monto de la `entrega_inicial`.
- Top valiosas (5): precio vigente desc → nombre del jugador asc → número de carta asc. Solo
  cartas con cotización.
- Top subas (hasta 3): diferencia en créditos desc → porcentaje desc → `tokenId` asc; solo
  diferencias > 0. Top bajas (hasta 3): diferencia asc → porcentaje asc → `tokenId` asc; solo
  diferencias < 0. Solo cartas con cotización y con valor de adquisición.

**Rationale**: FR-012 pide desempates estables. Excluir el 0 de subas y bajas evita mostrar como
"suba" una carta que no se movió.

## 9. Actividad y fecha de la primera operación

**Decision**: actividad (US4) en SQL dentro del snapshot:
- sobres: `count(*)` y `sum(price)` de `pack_opening` del usuario;
- compras: `count(*)` y `sum(price)` de `token_purchase` con `buyer_id = usuario`;
- ventas: `count(*)` y `sum(price)` de `token_purchase` con `seller_id = usuario`;
- `firstOperationAt`: el mínimo `created_at` entre esas tres; `null` si no hay ninguna.
- entrega inicial: `amount` del `credit_movement` `entrega_inicial` (0 si no existe todavía).
- valor en momento cero de lo obtenido en sobres (FR-009): `sum(pack_opening_card.quote_price)`
  de las aperturas del usuario (nulos fuera).

Publicadas: cartas actuales con `listing` `activa` (`listing_token_active_unique` garantiza a lo
sumo una), igual que el inventario (09 FR-025).

**Rationale**: la entrega inicial es la única emisión hacia el usuario (§5) y los tipos de
`credit_movement` son cuatro (`entrega_inicial`, `compra_sobre`, `compra_token`, `venta_token`),
sin comisiones ni ajustes: patrimonio − entrega inicial = ganancias de mercado − gasto en sobres,
y cierra.

## 10. Frontend

**Decision**:
- `services/profile.service.ts`: `getProfileStats()` sobre el `httpClient` existente, tipos de la
  respuesta y `profileStatsErrorMessage(code)`.
- `services/profile-stats.mapper.ts`: `toProfileStatsView(stats: ProfileStats): ProfileStatsView`.
  Traduce la respuesta a los tipos que declara `ProfileStats.tsx` (etiquetas en español de rareza
  y posición; de cada carta destacada, solo nombre, rareza, número y valores). Es la única pieza
  del front que conoce la forma de `GET /profile/stats` (constitución §7: los componentes no
  conocen la forma de las respuestas del backend), igual que `player-card.mapper.ts`.
- `components/ProfileStats.tsx`: presentacional; declara y exporta `ProfileStatsView`, recibe
  `stats`, `loading`, `error`, `onRetry` y dibuja los cuatro bloques (resumen, resultados,
  colección, actividad) con sus estados (FR-020). No importa nada de `services/`.
- `components/SignedCredits.tsx`: un valor con signo (`+`/`−`), flecha (▲/▼) y color
  (`neon-green` / `error-red`); "sin cambios" en gris para 0 (FR-018: el signo y la flecha no
  dependen del color).
- Distribución por rareza: se reusa `AdminBarChart` (Recharts + tabla equivalente, ya cumple §2
  "datos también como texto"). La posición va como tabla (cinco filas; un segundo gráfico no
  agrega información).
- `pages/ProfilePage.tsx`: pide las estadísticas en paralelo con el historial y guarda
  `toProfileStatsView(respuesta)`; la sección va
  **arriba** del historial (SC-004); el top de valiosas termina con un `Link` a `/inventory`
  («Ver inventario completo»). El error de las estadísticas no afecta al historial ni al revés.
- Recarga: al volver a montar la página (navegar al perfil). No hay polling.

**Rationale**: respeta §7 (páginas orquestan, componentes sin red) y §2 (Recharts solo en
componentes, con texto). Reusar `AdminBarChart` evita un segundo componente de barras; el prefijo
"Admin" es histórico y renombrarlo queda fuera de alcance.

**Alternatives considered**: un `ProfileBarChart` nuevo (duplica `AdminBarChart`); poner las
estadísticas en una página aparte (contradice la clarificación: van en el perfil).

## 11. Observabilidad y auditoría

**Decision**: un evento `profile stats computed` (`PinoLoggerService.event`) con `userId`,
`cards`, `sales` y `durationMs`, con el Correlation ID del pedido. La auditoría de web services
(spec 18, `AuditMiddleware` en `forRoutes('*')`) y las métricas HTTP (spec 19,
`HttpMetricsMiddleware` en `forRoutes('*')`) cubren la ruta nueva sin cambios.

## 12. Verificación de SC-003

**Decision**: un caso e2e en `test/profile.e2e-spec.ts` que da 500 cartas a un usuario con
`grantTokens` (5 jugadores × 100), hace 20 pedidos secuenciales tras uno de calentamiento y
verifica p95 < 1000 ms. Además, `quickstart.md` describe la misma medición a mano.

**Rationale**: SC-003 es un número; sin medirlo no se puede marcar cumplido. 500 cartas en local
es un caso chico, así que el margen para CI es amplio.
