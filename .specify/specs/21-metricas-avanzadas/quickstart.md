# Quickstart: validar las estadísticas del perfil

**Spec**: [spec.md](./spec.md) | **Contrato**: [profile-stats.openapi.yaml](./contracts/profile-stats.openapi.yaml)
| **Reglas de cálculo**: [data-model.md §3](./data-model.md#3-reglas-de-profilemodelts-puro)

## 0. Requisitos

- `docker compose up -d postgres redis` y, desde `back/`, `npm run migration:up`. La feature no agrega
  migraciones: si `migration:up` no tiene nada que aplicar, es lo esperado.
- Un catálogo cotizado: jugadores con `base_value > 0` (ingesta real o fixtures) y stock de sobres
  sincronizado.
- Backend (`npm run start:dev` en `back/`) y frontend (`npm run dev` en `front/`) corriendo.

## 1. Pruebas automáticas

Desde `back/`:

```text
npm run lint
npm test -- profile.model          # reglas puras: escenarios de la spec e invariantes (data-model §3)
npm run test:e2e -- profile        # endpoint contra PostgreSQL real
npm run test:arch                  # spec 17: el módulo nuevo respeta las capas y los cinco elementos
```

Desde `front/`:

```text
npm run lint
npm test -- profile signed-credits  # profile-stats.mapper, profile-stats, signed-credits y profile-page
```

Esperado: todo en verde. Los e2e de `test/profile.e2e-spec.ts` cubren:

| Caso | Spec |
|------|------|
| Sin sesión → 401 con `ApiError`; dos usuarios ven solo lo suyo | FR-001, FR-002, SC-005 |
| Usuario recién registrado: saldo inicial, portfolio 0, patrimonio = saldo, conteos en 0, `firstOperationAt` nulo | US1-4, US4-2 |
| 3 cartas a 100, 250 y 400 con saldo 500 → portfolio 750, patrimonio 1.250 | US1-1 |
| Carta publicada: cuenta en portfolio y en `listedCards`; retirarla no cambia su valor de adquisición | US1-2, research #2 |
| Jugador sin cotización: cuenta en `cards` y `unquotedCards`, no suma valor | US1-3 |
| Sobre a 200 → cotización 260: +60 (+30,0 %); compra a 300 → 240: −60 (−20,0 %) | US2-1, US2-2 |
| Obtenida a 200, vendida a 350: realizado +150; vuelta a comprar: nueva adquisición | US2-3, Edge Cases |
| Entrega 2.000, saldo 900, portfolio 1.400 → total +300 (+15,0 %) | US2-4 |
| Gasto en sobres y valor en momento cero = suma de `pack_opening` / `pack_opening_card` | US2-5, FR-009 |
| Cuatro rarezas y cinco posiciones siempre presentes; sumas = portfolio | US3-1, US3-2, FR-014 |
| Top 5 valiosas y tops de 3 con desempate estable | US3-3, US3-4, FR-012 |
| Conteos de actividad = historial (`/history/operations`) | US4-1, SC-001 |
| `cards` = jugadores × tokens del inventario (`/inventory`); `balance` = `GET /credits` | SC-002 |
| Operación propia o corrida de cotización (`seedQuote` + `base_value`) → la consulta siguiente ya cambia | FR-015 |
| 500 cartas: p95 de 20 pedidos < 1.000 ms | SC-003 |

## 2. Prueba manual del endpoint

1. Registrar un usuario en el front y abrir 2 sobres desde `/packs`.
2. Copiar el JWT de la sesión y consultar:

   ```text
   curl -s http://localhost:3000/profile/stats -H "Authorization: Bearer <jwt>"
   ```

3. Verificar a mano contra `GET /history/operations` y `GET /inventory`:
   - `summary.cards` = cartas del inventario; `summary.balance` = saldo del encabezado.
   - `results.packs.spent` = suma de los precios de los sobres abiertos.
   - `results.total.credits` = `summary.netWorth − results.total.initialGrant`.
   - `Σ collection.byRarity[].value` = `summary.portfolioValue`.
4. Publicar una carta en `/market` y repetir: `listedCards` suma 1; `portfolioValue` no cambia.
5. Sin el header `Authorization`: 401 con `code: "UNAUTHENTICATED"`.
6. Swagger (`/api`): `GET /profile/stats` documentado con el esquema completo (FR-003).

## 3. Prueba manual de la pantalla

En `/profile`:

1. Arriba del historial, sin desplazarse en escritorio (≥ 1280 px de ancho): portfolio, patrimonio y
   resultado total (SC-004).
2. Ganancias en verde con `+` y ▲, pérdidas en rojo con `−` y ▼, cero en gris; con el color
   desactivado (modo escala de grises del sistema) el signo y la flecha siguen distinguiéndolas
   (FR-018).
3. Distribución por rareza: gráfico de barras y, debajo, la tabla con los mismos números (FR-019).
4. Top de cartas valiosas con jugador, rareza, número y valor, y el enlace «Ver inventario
   completo» que lleva a `/inventory` (FR-017).
5. Usuario sin cartas: la sección muestra el estado vacío con la invitación a abrir un sobre y el
   enlace a `/packs`.
6. Con el backend detenido: la sección muestra el error con «Reintentar» y el resto del perfil
   (nombre, saldo, historial con su propio error) sigue dibujándose (FR-020).

## 4. Medición de SC-003 a mano (opcional)

Con un usuario de 500 cartas (el e2e de SC-003 deja la receta en `test/profile.e2e-spec.ts`):

```text
for i in $(seq 1 21); do
  curl -s -o /dev/null -w "%{time_total}\n" http://localhost:3000/profile/stats -H "Authorization: Bearer <jwt>"
done
```

Descartar la primera línea (calentamiento) y tomar el p95 de las 20 restantes (la 19.ª ordenada):
debe ser menor a 1 s.
