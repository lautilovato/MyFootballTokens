# Implementation Plan: Métricas avanzadas del perfil del usuario

**Branch**: `dev` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `.specify/specs/21-metricas-avanzadas/spec.md`

## Summary

Cada usuario ve en `/profile`, arriba de su historial, cuánto tiene (saldo, portfolio a la
cotización vigente, patrimonio, cartas), si ganó o perdió (resultado no realizado, realizado y
total contra la entrega inicial, gasto en sobres), cómo se compone su colección (por rareza y
posición, top de valiosas, subas y bajas) y su actividad. El backend expone
`GET /profile/stats`, de solo lectura, sin cambios de base de datos.

Enfoque técnico:

1. **Módulo nuevo `profile`** (research #1), con los cinco elementos más `profile.model.ts`, como
   `history`: SQL propio de solo lectura sobre tablas de otros dominios y `PlayerService` para las
   cartas de los tops.
2. **Valor de adquisición desde `token_event`** (research #2, #3): último evento
   `entrega_en_sobre` o `venta` hacia el usuario antes del instante de referencia. Filtrar por
   `type` es obligatorio: publicar y retirar también tienen `to_owner_id = usuario`.
3. **Precio y rareza del mercado** (research #4): `PRICE_SQL` del mercado se mueve a
   `player.model.ts` como `currentPriceSql(alias)` y la usan mercado y perfil.
4. **Una foto** (research #5): una transacción `REPEATABLE READ` de solo lectura, como
   `AdminRepository.loadSnapshot`.
5. **Filas al modelo, cuentas en el modelo** (research #6): el repositorio entrega una fila por
   carta y por venta más los agregados de actividad; `profile.model.ts` calcula todo lo demás, así
   las sumas cuadran por construcción (FR-014).
6. **Sin caché** (research #7): se calcula en cada pedido; cumple FR-015 sin invalidaciones
   cruzadas y SC-003 con los índices existentes.
7. **Front** (research #10): `profile.service.ts`, `profile-stats.mapper.ts` (respuesta → tipos
   del componente, §7), `ProfileStats` y `SignedCredits` presentacionales, `AdminBarChart` reusado para la rareza; `ProfilePage` pide estadísticas e
   historial en paralelo, cada uno con sus estados.

## Technical Context

**Language/Version**: TypeScript 6 estricto en `/back` (Node.js 24); TypeScript 7 en `/front`.

**Primary Dependencies**: NestJS 12, MikroORM 7 (`EntityManager.execute`, `IsolationLevel`),
`@nestjs/swagger`; React 19, React Router 7, Recharts 3, Axios, Tailwind. **Ninguna dependencia
nueva.**

**Storage**: PostgreSQL 15, solo lectura de `user`, `token`, `player`, `listing`, `token_event`,
`token_purchase`, `pack_opening`, `pack_opening_card`, `credit_movement`. Sin tablas, columnas,
índices ni migraciones nuevas (data-model §1). Redis: sin uso en esta feature (research #7).

**Testing**: Jest en `/back`: `profile.model.spec.ts` (puro: escenarios de la spec e
invariantes), `test/profile.e2e-spec.ts` (PostgreSQL real, fixtures de `packs-fixtures`,
`market-fixtures` y `quote-fixtures`), test de arquitectura de la spec 17 sin reglas nuevas, e2e
del mercado sin cambios de expectativas tras mover `PRICE_SQL`. Vitest + jsdom en `/front`:
`profile-stats.mapper.test.ts`, `profile-stats.test.tsx`, `signed-credits.test.tsx`, `profile-page.test.tsx` ampliado.

**Target Platform**: servidor Node (Docker/local) y navegador de escritorio y móvil.

**Project Type**: web application (`/back` + `/front`).

**Performance Goals**: p95 < 1 s para un usuario con 500 cartas (SC-003), medido en un e2e.

**Constraints**: una sola lectura consistente (FR-014); la consulta siguiente refleja operaciones
propias y corridas de cotización (FR-015); el endpoint no recibe id de usuario (FR-002); la
sección del perfil no rompe el resto de la página (FR-020); ganancia y pérdida distinguibles sin
color (FR-018); gráficos con su texto (FR-019, §2).

**Scale/Scope**: 1 módulo nuevo (6 archivos + `dto/` + spec del modelo), 1 constante movida
(`player.model.ts` ← `market.repository.ts`), `app.module.ts`; en el front 1 servicio, 1
mapper, 2 componentes, 1 página tocada; 1 e2e nuevo, 4 tests de front. README sin cambios: no hay tabla de endpoints (Swagger es la referencia) ni área de caché nueva.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principio | Estado | Nota |
|-----------|--------|------|
| §2 Stack | ✅ | Sin dependencias nuevas. Recharts solo en `components/` (`AdminBarChart`, reusado), con tabla de texto. Sin Redis para este endpoint: decisión justificada en Complexity Tracking. |
| §3 Capas | ✅ | Controller solo HTTP; `ProfileService` orquesta repositorio, modelo, `PlayerService` y logs; SQL en `ProfileRepository`; reglas en `profile.model.ts`. |
| §3 Resiliencia | ✅ | No depende de proveedores externos ni de Redis: con Redis caído responde igual. |
| §4 Observabilidad | ✅ | Evento `profile stats computed` (usuario, cartas, ventas, `durationMs`) con Correlation ID. Auditoría (18) y métricas HTTP (19) cubren la ruta por `forRoutes('*')`. |
| §4 Auditoría financiera | ✅ | No crea ni modifica operaciones: no hay transacción financiera que auditar. Lee el registro inmutable (`token_event`, `credit_movement`). |
| §4 Seguridad | ✅ | `JwtAuthGuard` por ruta; el usuario sale de `@CurrentUser()`, nunca de la URL (FR-002). Sin entradas: no hay query ni body que validar. Sin datos de terceros en la respuesta (la contraparte de una venta no se expone). |
| §5 Dominio | ✅ | Momento cero = cotización al salir del sobre; precio vigente = el del mercado; jugador sin cotización no recibe precio (research #3, #4); créditos enteros. El administrador ve su cuenta como cualquier usuario. |
| §6 Swagger | ✅ | `@ApiTags('Profile')`, `@ApiOperation`, `@ApiResponse` 200/401/500 y DTOs con `@ApiProperty` completos (FR-003). |
| §7 Estructura | ✅ | `modules/profile/` con los cinco elementos + modelo con su spec; sin entidades nuevas. `currentPriceSql` en `player.model.ts`, como `raritySqlCase`. Front: página orquesta, componentes sin red, HTTP solo en `services/`. `ProfileStats` y `SignedCredits` no importan nada de `services/`: reciben `ProfileStatsView`, que declara el propio componente, y `profile-stats.mapper.ts` traduce la respuesta (como `player-card.mapper.ts`). |
| §8 Gobernanza | ✅ | Sin enmienda. Dos decisiones en Complexity Tracking. |

**Post-design re-check**: ✅. El diseño suma un módulo de lectura y mueve una constante; no agrega
tablas, librerías, capas ni áreas de caché. Imports nuevos: `profile.service` →
`player.service` (como `history`), `profile.repository` y `market.repository` →
`player.model` (ya permitido por `module-public-surface`).

## Project Structure

### Documentation (this feature)

```text
.specify/specs/21-metricas-avanzadas/
├── spec.md
├── plan.md                              # este archivo
├── research.md                          # decisiones #1–#12
├── data-model.md                        # fuentes, filas, reglas del modelo, forma de la respuesta
├── quickstart.md                        # pruebas automáticas y manuales
├── contracts/
│   └── profile-stats.openapi.yaml       # GET /profile/stats
├── checklists/requirements.md
└── tasks.md                             # /speckit-tasks
```

### Source Code (repository root)

```text
back/
├── src/
│   ├── app.module.ts                                # + ProfileModule
│   └── modules/
│       ├── player/
│       │   ├── player.model.ts                      # + currentPriceSql(alias)
│       │   └── player.model.spec.ts                 # + caso de currentPriceSql
│       ├── market/
│       │   └── market.repository.ts                 # PRICE_SQL → currentPriceSql('p')
│       └── profile/                                 # NUEVO
│           ├── profile.module.ts                    # imports: AuthSharedModule, PlayerModule
│           ├── profile.controller.ts                # GET /profile/stats, JwtAuthGuard, Swagger
│           ├── profile.service.ts                   # snapshot → modelo → tops con PlayerService → DTO; log
│           ├── profile.repository.ts                # loadSnapshot(userId): REPEATABLE READ readOnly
│           ├── profile.model.ts                     # puro: percentOf, summarize, unrealized, realized, total, byRarity, byPosition, tops
│           ├── profile.model.spec.ts                # escenarios de la spec + invariantes
│           └── dto/
│               └── profile-stats-response.dto.ts    # ProfileStatsDto y anidados, HighlightCardDto
└── test/
    └── profile.e2e-spec.ts                          # NUEVO: casos de quickstart §1, SC-003

front/src/
├── services/
│   ├── profile.service.ts                           # NUEVO: getProfileStats, tipos, profileStatsErrorMessage
│   ├── profile-stats.mapper.ts                      # NUEVO: respuesta → ProfileStatsView (§7)
│   └── __tests__/profile-stats.mapper.test.ts       # NUEVO
├── components/
│   ├── ProfileStats.tsx                             # NUEVO: resumen, resultados, colección, actividad + estados
│   ├── SignedCredits.tsx                            # NUEVO: signo, flecha y color (FR-018)
│   └── __tests__/
│       ├── profile-stats.test.tsx                   # NUEVO
│       └── signed-credits.test.tsx                  # NUEVO
└── pages/
    ├── ProfilePage.tsx                              # pide stats e historial en paralelo; sección arriba del historial
    └── __tests__/profile-page.test.tsx              # + estados de la sección; el historial no se rompe
```

**Structure Decision**: el cálculo vive en un dominio propio (`profile`) porque cruza sobres,
mercado, créditos y tokens sin ser de ninguno, igual que `history`. La regla del precio vigente
se comparte por el modelo del jugador (§7) en lugar de copiarse. En el front, `ProfileStats` es
un componente presentacional que recibe la respuesta ya tipada; `ProfilePage` solo orquesta.

## Implementation Notes

- **Consultas de `loadSnapshot`** (todas con el mismo `userId`, dentro de la transacción):
  1. `select credits from "user"` + `amount` de la `entrega_inicial` + `now()`.
  2. Cartas actuales: `token` (`owner_id`, `status = 'de_usuario'`) ⨝ `player` (precio, rareza,
     posición, nombre), `left join listing` activa, y `left join lateral` al último
     `token_event` de adquisición (`to_owner_id = ?`, `type in ('entrega_en_sobre','venta')`,
     `order by created_at desc, id desc limit 1`).
  3. Ventas: `token_purchase` con `seller_id = ?` y `left join lateral` al último evento de
     adquisición del token hacia el vendedor con `created_at < tp.created_at`.
  4. Agregados: `pack_opening` (conteo, `sum(price)`), `pack_opening_card` de esas aperturas
     (`sum(quote_price)`), `token_purchase` como comprador (conteo, `sum(price)`), y el mínimo
     `created_at` de las tres.
- **Service**: `const snapshot = await repo.loadSnapshot(userId)`; `const stats =
  buildProfileStats(snapshot)` (modelo); `PlayerService.findCardsByIds` con los `playerId` de
  los tres tops (≤ 11); armado del DTO; `logger.event('profile', 'profile stats computed', …)`.
- **Mover `PRICE_SQL`**: `currentPriceSql(alias = 'p')` devuelve
  `round(${alias}."base_value")::int`. El comentario de 09 (research #2: "0 = sin cotización")
  va con la función. Los e2e del mercado validan que no cambió nada.
- **Front, estados (FR-020)**: `loading` → esqueleto de la sección; error → mensaje de
  `profileStatsErrorMessage` + «Reintentar»; `summary.cards = 0` → resumen visible (saldo,
  patrimonio, total) y, en lugar de colección y tops, «Todavía no tenés cartas» con enlace a
  `/packs`. Una respuesta vieja no pisa a una más nueva (mismo patrón de `requestId` del
  historial).
- **Front, formato**: créditos con `toLocaleString('es-AR')`; porcentaje con un decimal y coma
  (`+30,0 %`); `null` → «—». `SignedCredits` muestra `+`/`−`/`±0` y ▲/▼ con `aria-label` que dice
  "ganancia de 60 créditos" / "pérdida de 60 créditos".

## Complexity Tracking

| Decisión | Por qué | Alternativa descartada |
|----------|---------|------------------------|
| `GET /profile/stats` sin caché Redis (§2 pide Redis para consultas frecuentes) | FR-015 exige ver la operación propia en la consulta siguiente; una clave por usuario habría que invalidarla desde `packs`, `market` (también para la contraparte) y `quotes` (cada corrida cambia a todos). No es una consulta compartida ni de alta frecuencia, y con índices existentes cumple SC-003 (medido en e2e). | Clave `profile:stats:{userId}` con TTL (datos viejos durante el TTL, viola FR-015); clave versionada por usuario incrementada desde otros módulos (acoplamiento a claves ajenas). |
| SQL propio sobre tablas de otros dominios en `ProfileRepository` | Una foto única exige una transacción; componer desde los services de cuatro módulos son cuatro lecturas en momentos distintos (rompe FR-014). Es el mismo criterio de `HistoryRepository` (10) y `AdminRepository` (11). | Métodos nuevos en `PacksService`, `MarketService`, `CreditsService` y `TokensService` compuestos en el service del perfil. |
