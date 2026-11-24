# Quickstart: validar la auditoría de web-services

**Feature**: [spec.md](./spec.md) | **Formato de la entrada**: [data-model.md](./data-model.md),
[contracts/audit-entry.schema.json](./contracts/audit-entry.schema.json)

Comandos desde `back/`, en PowerShell. Las entradas son líneas JSON con `"msg":"audit"`.

## Prerrequisitos

- Postgres y Redis levantados (`docker compose up -d`), migraciones aplicadas
  (`npm run migration:up`) y `.env` con `JWT_SECRET` y `ADMIN_API_KEY`.
- Un usuario registrado y su JWT (paso M1).

## 0. Línea de base de latencia (antes de implementar, SC-003)

En `dev` sin los cambios, con la app levantada (`npm run start:prod` sobre un build) y un JWT en
`$jwt`:

```powershell
$t = 1..200 | ForEach-Object { (Measure-Command { Invoke-RestMethod http://localhost:3000/players -Headers @{ Authorization = "Bearer $jwt" } }).TotalMilliseconds } | Sort-Object; $t[100]
```

Anotar la mediana. Repetir después de implementar: la diferencia MUST ser < 5 ms.

## 1. Pruebas automáticas

```powershell
npm test
```

Incluye `audit-redaction.spec.ts`, `audit-entry.spec.ts`, `audit.middleware.spec.ts` y el test de arquitectura (spec 17):
todo verde.

```powershell
npm run test:e2e -- audit
```

`test/audit.e2e-spec.ts` cubre US1 a US3 y SC-005 con un destino de logs en memoria
(research #11). Todo verde.

## 2. Ninguna credencial en los logs de toda la suite (SC-002)

```powershell
npm run test:e2e *> e2e-logs.txt
```

Los e2e leen `.env.test` (`database.config.ts`), así que la clave se toma de ahí. El comando falla
si no la encuentra, para no buscar un patrón vacío que coincide con todo:

```powershell
$key = ((Get-Content .env.test | Where-Object { $_ -match '^ADMIN_API_KEY=' }) -replace '^ADMIN_API_KEY=', '').Trim('"', "'", ' '); if (-not $key) { throw 'ADMIN_API_KEY vacía en .env.test' }; Select-String -Path e2e-logs.txt -Pattern 'eyJ[A-Za-z0-9_-]+\.eyJ', ([regex]::Escape($key)), ([regex]::Escape('Passw0rd!2026'))
```

Resultado esperado: ninguna línea. `Passw0rd!2026` es `PASSWORD` de `test/support/packs-fixtures.ts`;
si los fixtures agregan otras contraseñas, sumarlas al patrón. Borrar `e2e-logs.txt` al terminar.

## 3. Recorrido manual

Con la app levantada (`npm run start:dev`) y su salida a la vista.

| # | Pedido | Entrada esperada |
|---|--------|------------------|
| M1 | `POST /auth/login` con email y contraseña válidos | `actor.type = anonymous`, `params.body.password = "[REDACTED]"`, email `x***@dominio`, `status 200`, `outcome success`. En toda la salida no aparece la contraseña ni el `accessToken` devuelto. |
| M2 | `GET /players?position=FW` con `Authorization: Bearer <jwt>` | `actor = { type: user, userId, username }`, `operation.route = /players`, `handler = PlayerController.findAll`, `params.query = { position: "FW" }`, `durationMs` > 0. El JWT no aparece en la salida. |
| M3 | `GET /players/<uuid>` con sesión | `route = /players/:id`, `params.path = { id: "<uuid>" }`. |
| M4 | `GET /` sin encabezados | `actor.type = anonymous`, `route = /`, `status 200`. |
| M5 | `POST /quotes/recalculate` con `x-api-key: <clave>` | `actor.type = admin-key`, `params.body` con el cuerpo enviado; la clave no aparece en la salida. |
| M6 | `GET /players` sin token | `actor.type = anonymous`, `route = /players`, `status 401`, `outcome error`. |
| M7 | `POST /quotes/recalculate` con clave incorrecta | `anonymous`, `status 401`; la clave enviada no aparece. |
| M8 | `GET /inventory` sin token | `status 401`, `errorCode = UNAUTHENTICATED`. |
| M9 | `POST /market/listings` con cuerpo inválido y sesión | `status 422`, `errorCode = VALIDATION_ERROR`, `params.body` con lo enviado. |
| M10 | `GET /no-existe` | `route = null`, `handler = null`, `path = /no-existe`, `status 404`. |
| M11 | `GET /api` (documentación) | Ninguna entrada `audit`. |
| M12 | Repetir `POST /market/purchases` hasta superar el límite | La entrada del pedido rechazado tiene `status 429` y `errorCode = RATE_LIMITED`. |
| M13 | `PUT /quotes/reputation` con clave y un lote de más de 20 ítems | `params.body.items` con 20 elementos y un último `"[+N more]"`; `params` ≤ 8 KiB. |
| M14 | Cortar el cliente a mitad de un pedido lento (p. ej. `POST /ingestion/players` con `curl --max-time 1`) | Entrada con `outcome = aborted`, `status = null`. |

## 4. Un único filtro por correlation id (SC-004)

Tomar el encabezado `x-correlation-id` de la respuesta de M2 y filtrar la salida por ese valor:
aparecen la entrada `audit` y cualquier otro log del mismo pedido (por ejemplo, los del service),
todos con el mismo `correlationId` en la raíz.

## 5. Endpoint nuevo auditado sin cambios (SC-005)

Lo cubre `audit.e2e-spec.ts` con un controller de prueba registrado solo en el test. Verificación
manual opcional: agregar temporalmente un `@Get('ping')` a cualquier controller, invocarlo y ver su
entrada; descartar el cambio.

## 6. Documentación (FR-015)

`back/README.md` tiene la sección "Auditoría de web-services" con los campos de la entrada, las
exclusiones y la lista de nombres redactados.
