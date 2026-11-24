# Data Model: Auditoría de web-services

**Feature**: [spec.md](./spec.md) | **Research**: [research.md](./research.md)

No hay entidades persistidas ni migraciones: la auditoría es un evento de log (Assumptions,
"Destino"). Este documento fija la forma del evento y de los datos en memoria que lo producen.
El esquema formal está en [contracts/audit-entry.schema.json](./contracts/audit-entry.schema.json).

## 1. Entrada de auditoría (`AuditEntry`)

Una línea JSON por pedido en el flujo de logs del backend. Los campos `level`, `time`, `pid`,
`hostname` y `msg` los agrega pino; el resto es de la feature.

| Campo | Tipo | Obligatorio | Origen / regla |
|-------|------|-------------|----------------|
| `msg` | `"audit"` | sí | Nombre fijo del evento (FR-012). |
| `event` | `"audit"` | sí | Igual a `msg`; permite filtrar por campo sin depender del mensaje. |
| `context` | `"Audit"` | sí | Igual que el resto de los logs de `PinoLoggerService`. |
| `level` | `30` (info) / `50` (error) | sí | `error` si `status ≥ 500`; `info` en otro caso, incluido `aborted` (FR-013). |
| `timestamp` | string ISO 8601 UTC | sí | Inicio del pedido (FR-004). `time` de pino es el momento de escritura. |
| `correlationId` | string | sí | El mismo del encabezado `x-correlation-id` y del resto de los logs del pedido (SC-004). |
| `actor` | objeto `Actor` | sí | §2. |
| `operation` | objeto `Operation` | sí | §3. |
| `params` | objeto `AuditParams` | sí | §4, ya redactados y acotados. |
| `status` | entero \| `null` | sí | Código HTTP final; `null` si `outcome = aborted`. |
| `outcome` | `success` \| `error` \| `aborted` | sí | `< 400` → `success`; `≥ 400` → `error`; conexión cerrada antes de responder → `aborted`. |
| `errorCode` | string | no | `code` de la respuesta de `ApiErrorFilter` (p. ej. `UNAUTHENTICATED`, `INSUFFICIENT_CREDITS`, `RATE_LIMITED`, `VALIDATION_ERROR`). Ausente si la respuesta no tiene código. |
| `durationMs` | número ≥ 0, 1 decimal | sí | Desde la entrada al middleware hasta `finish`/`close`. |

**Invariantes**

- Exactamente una entrada por pedido auditado (FR-001): se escribe una sola vez aunque se
  emitan `finish` y `close`.
- Ningún valor de la entrada contiene el valor de `Authorization`, de `x-api-key`, ni de un campo
  secreto del cuerpo (FR-009, FR-011). Los encabezados no se registran.
- Tamaño serializado de `params` ≤ 8 KiB y `operation.path` ≤ 256 caracteres con marca de
  truncado (R3) (FR-012). El resto de los campos ya está acotado: `correlationId` por la
  validación de origen (research #2) y `route`/`handler` por el código.

## 2. Actor

| Campo | Tipo | Cuándo |
|-------|------|--------|
| `type` | `user` \| `admin-key` \| `anonymous` | Siempre. |
| `userId` | uuid | Solo `type = user`. |
| `username` | string | Solo `type = user`; completo (Assumptions). |
| `adminKey` | `true` | Solo cuando `type = user` y el pedido además presentó una clave administrativa válida (FR-005, "ambos"). |

Reglas de derivación (research #3), en orden:

1. Hay `req.user` (sesión verificada por `JwtAuthGuard`) → `user` (+ `adminKey` si la marca está).
2. `ApiKeyGuard` marcó la clave como válida → `admin-key`.
3. Cualquier otro caso → `anonymous` (sin sesión, sesión inválida, clave inválida, endpoint
   público aunque traiga token, login/registro).

## 3. Operation

| Campo | Tipo | Ejemplo | Regla |
|-------|------|---------|-------|
| `method` | string | `GET` | Método HTTP. |
| `route` | string \| `null` | `/players/:id` | Plantilla de la ruta (`req.route.path`); `null` si no hubo ruta (404 de ruteo). |
| `handler` | string \| `null` | `PlayerController.findOne` | `Clase.método` del handler; `null` si no hubo ruta. |
| `path` | string | `/players/7f0c…` | Ruta pedida sin query string, truncada con R3 si supera 256 caracteres. Siempre presente; es la única referencia cuando `route` es `null`. |

## 4. AuditParams

| Campo | Tipo | Contenido |
|-------|------|-----------|
| `path` | objeto | Parámetros de ruta (`req.params` visto por el guard de contexto). `{}` si no hay o no hubo ruta. |
| `query` | objeto | Parámetros de consulta. `{}` si no hay. |
| `body` | objeto \| arreglo \| `null` \| `BodySummary` \| `TruncatedBody` | Cuerpo recibido (antes de la transformación del `ValidationPipe`); `null` si no hay. |

`BodySummary` (cuerpo no JSON): `{ "contentType": string, "bytes": number | null }`.

`TruncatedBody` (parámetros saneados > 8 KiB): `{ "[truncated]": true, "originalBytes": number }`.

### Reglas de saneamiento (`audit-redaction.ts`, en este orden)

| # | Regla | Resultado |
|---|-------|-----------|
| R1 | Clave secreta: clave normalizada (minúsculas, sin `-`/`_`) ∈ `SECRET_KEYS` o termina en `password`, `secret`, `apikey` o `token` | valor → `"[REDACTED]"` (cualquier tipo, incluidos objetos) |
| R2 | Texto con forma de email | `a***@example.com` (primer carácter + `***@` + dominio) |
| R3 | Texto > 256 caracteres | primeros 256 + `…[truncated N chars]` |
| R4 | Arreglo > 20 elementos | primeros 20 + `"[+N more]"` |
| R5 | Profundidad > 6 | `"[depth limit]"` |
| R6 | `params` serializado > 8 KiB después de R1–R5 | `body` → `TruncatedBody` |

`SECRET_KEYS` = `password`, `token`, `accesstoken`, `refreshtoken`, `idtoken`, `secret`,
`clientsecret`, `apikey`, `xapikey`, `authorization`, `cookie`, `credentials`, `jwt`.

No se redactan (verificado contra los DTOs actuales): `tokenId`, `tokenCount`, `tokens`,
`emittedTokens`, `key`, `strategyKey`, `keyPasses`, `username`. `tokens` y `emittedTokens` no
terminan en `token` (terminan en `tokens`), así que el sufijo no los alcanza.

## 5. Contexto de auditoría por pedido (`AuditContext`, en memoria)

Objeto mutable en `res.locals.audit`, creado por `AuditMiddleware` y completado por quienes
conocen cada dato. No sale del proceso ni se loguea tal cual.

| Campo | Lo escribe | Cuándo |
|-------|-----------|--------|
| `startedAt`, `startHr`, `correlationId` | `AuditMiddleware` | Al recibir el pedido. |
| `route`, `handler`, `pathParams`, `skip` | `AuditContextGuard` (global) | Antes de los guards de ruta, si hubo ruta. |
| `adminKey` | `ApiKeyGuard` | Solo si la clave es válida. |
| `errorCode` | `ApiErrorFilter` | Al traducir una excepción con código. |
| `written` | `AuditMiddleware` | Al escribir la entrada (evita duplicados entre `finish` y `close`). |

### Ciclo de vida

```text
recibido ──► (guard de contexto) ──► respondido ──finish──► entrada escrita (success|error)
    │                                                   
    └──────────── conexión cerrada sin responder ──close──► entrada escrita (aborted)
skip = true (handler con @SkipAudit) o ruta en AUDIT_EXCLUDED_PATH_PREFIXES ──► sin entrada
```

## 6. Exclusiones

| Qué | Cómo se declara | Motivo |
|-----|-----------------|--------|
| Documentación de la API (`/api`, `/api-json`, `/api-yaml`) | `AUDIT_EXCLUDED_PATH_PREFIXES` en `shared/logging/`, referenciada junto a `SwaggerModule.setup` en `main.ts` | No es un handler de Nest; consulta de alta frecuencia (Edge Cases). |
| `/health`, `/metrics` (spec 19) | `@SkipAudit('…')` en cada handler | Monitoreo automático (FR-002). |
| Preflight `OPTIONS` de CORS | No llega a Nest | No invoca ninguna operación. |
