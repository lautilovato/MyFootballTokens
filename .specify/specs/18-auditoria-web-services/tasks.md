---

description: "Tasks: auditoría de web-services"
---

# Tasks: Auditoría de web-services

**Input**: Design documents from `.specify/specs/18-auditoria-web-services/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/audit-entry.schema.json, quickstart.md

**Tests**: incluidos. El plan (research #11) define unitarios puros para la redacción y el armado
de la entrada, y un e2e con destino de logs en memoria; cada historia los escribe antes de
implementar y deben fallar primero.

**Organization**: por historia de usuario. Rutas relativas a la raíz del repositorio; los comandos
`npm` se corren desde `back/`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: puede ir en paralelo (archivos distintos, sin dependencias pendientes)
- **[Story]**: historia de usuario de spec.md (US1, US2, US3)

---

## Phase 1: Setup

**Purpose**: línea de base para SC-003, antes de tocar el código.

- [X] T001 Medir la mediana de 200 pedidos `GET /players` con sesión sobre `dev` sin cambios (quickstart.md §0) y anotar el valor en la sección "Notas de implementación" al final de `.specify/specs/18-auditoria-web-services/tasks.md`

---

## Phase 2: Foundational

**Purpose**: contexto por pedido, saneamiento y armado de la entrada (puros), destino de logs
inyectable y captura de logs para los e2e. Los usan las tres historias.

**⚠️ CRITICAL**: ninguna historia empieza antes de terminar esta fase.

- [X] T002 [P] Crear `back/src/shared/logging/audit-context.ts`: interfaz `AuditContext` (data-model.md §5: `startedAt`, `startHr`, `correlationId`, `route`, `handler`, `pathParams`, `skip`, `adminKey`, `errorCode`, `written`), constante `AUDIT_LOCALS_KEY = 'audit'` y helpers sobre `res.locals` (solo tipos de Express, sin Nest): `createAuditContext(res, correlationId)`, `getAuditContext(res)` (devuelve `undefined` si no existe), `markAuditAdminKey(res)` y `setAuditErrorCode(res, code)`; los helpers nunca lanzan
- [X] T003 [P] Escribir `back/src/shared/logging/audit-redaction.spec.ts` (debe fallar): R1 claves secretas en cualquier nivel y capitalización (`password`, `Password`, `new_password`, `x-api-key`, `clientSecret`, `resetToken`, `sessionToken`, `bearer_token`, objeto bajo `credentials`); NO redacta `tokenId`, `tokenCount`, `tokens`, `emittedTokens`, `key`, `strategyKey`, `keyPasses`, `username`; R2 `lauti@example.com` → `l***@example.com` también dentro de arreglos; R3 texto de 300 caracteres → 256 + `…[truncated 44 chars]`; R4 arreglo de 25 → 20 + `"[+5 more]"`; R5 profundidad > 6 → `"[depth limit]"`; R6 `params` > 8 KiB → `body = { "[truncated]": true, originalBytes }`; cuerpo no JSON → `{ contentType, bytes }`; la entrada no se muta
- [X] T004 [P] Crear `back/src/shared/logging/audit-redaction.ts` (puro, sin Nest) con `SECRET_KEYS`, `SECRET_KEY_SUFFIXES = ['password','secret','apikey','token']`, una función exportada `truncateText(value)` (R3, la usa también `audit-entry.ts`), `REDACTED = '[REDACTED]'`, límites (`MAX_STRING = 256`, `MAX_ARRAY = 20`, `MAX_DEPTH = 6`, `MAX_PARAMS_BYTES = 8192`), `maskEmail(value)`, `summarizeBody(body, contentType, contentLength)` y `sanitizeParams({ path, query, body })` aplicando R1–R6 en el orden de data-model.md §4 hasta que pase T003
- [X] T005 [P] Escribir `back/src/shared/logging/audit-entry.spec.ts` (debe fallar): actor `user` (con `adminKey: true` si corresponde), `admin-key`, `anonymous` (data-model.md §2); `outcome` `success`/`error`/`aborted` con `status: null` en abortados; nivel `error` solo para `status ≥ 500`; `route`/`handler` `null` y `path` sin query para 404 de ruteo; `operation.path` de 300 caracteres → 256 + `…[truncated 44 chars]`; `errorCode` omitido cuando no hay; `durationMs` con un decimal; `msg`/`event` = `audit`
- [X] T006 [P] Crear `back/src/shared/logging/audit-entry.ts` (puro, sin Nest): `buildAuditEntry(input)` que recibe método, path pedido, `AuditContext`, `req.user` opcional, status, si terminó o se abortó, duración y los `params` ya saneados, y devuelve `{ level: 'info' | 'error', entry }` con la forma de `contracts/audit-entry.schema.json` (sin los campos que agrega pino), truncando `operation.path` con `truncateText` de `audit-redaction.ts`, hasta que pase T005
- [X] T007 Modificar `back/src/shared/logging/pino-logger.service.ts`: exportar el token `LOG_DESTINATION` y recibir con `@Optional() @Inject(LOG_DESTINATION)` un destino (`pino.DestinationStream`) que se pasa como segundo argumento a `pino(...)`; sin destino el comportamiento es el actual (stdout). Registrar en `back/src/shared/logging/logging.module.ts` el provider `{ provide: LOG_DESTINATION, useFactory: () => pino.destination({ dest: 1, sync: true }) }` para que los e2e puedan reemplazarlo con `overrideProvider`
- [X] T008 [P] Crear `back/test/support/log-capture.ts`: `createLogCapture()` que devuelve un `Writable` en memoria (acumula líneas), `lines()` (texto crudo), `entries()` (JSON parseado), `auditEntries()` (filtradas por `msg === 'audit'`), `byCorrelationId(id)`, `clear()` y `waitForAudit(predicate, timeoutMs = 2000)` (la entrada se escribe en `finish`, después de que supertest recibe la respuesta)

**Checkpoint**: `npm test` corre `audit-redaction.spec.ts` y `audit-entry.spec.ts` en verde; la app
arranca igual que antes.

---

## Phase 3: User Story 1 - Cada invocación a la API queda auditada (Priority: P1) 🎯 MVP

**Goal**: una entrada `audit` por pedido (FR-001, FR-004 a FR-008, FR-012), con autor, operación,
parámetros saneados, resultado, duración y correlation id, sin tocar los controllers.

**Independent Test**: invocar un endpoint público, uno con sesión y uno con clave administrativa
y ver una entrada por pedido con todos sus campos (quickstart.md M2 a M5).

### Tests for User Story 1

- [X] T009 [US1] Crear `back/test/audit.e2e-spec.ts` (debe fallar): levantar `AppModule` más un `AuditProbeController` definido en el mismo archivo (`@Controller('audit-probe')`, sin cambios en `src/`) con `Test.createTestingModule({ imports: [AppModule], controllers: [AuditProbeController] }).overrideProvider(LOG_DESTINATION).useValue(capture.stream)`, `ValidationPipe` igual que `test/market.e2e-spec.ts` y limpieza con `cleanAll` de `test/support/packs-fixtures.ts` (que también exporta `PASSWORD` y `ADMIN_KEY_HEADER`). Casos US1: (1) `GET /` sin encabezados → una entrada, `actor.type = anonymous`, `route = '/'`, `handler = 'AppController.getHello'`, `status 200`, `outcome success`; (2) usuario registrado con `registerUser` de `test/support/packs-fixtures.ts`, `GET /players?position=FW` con su JWT → `actor = { type: 'user', userId, username }`, `route = '/players'`, `handler = 'PlayerController.findAll'`, `params.query = { position: 'FW' }`, `durationMs > 0`, `timestamp` ISO; (3) `GET /players/<uuid aleatorio>` con sesión → `route = '/players/:id'`, `params.path.id` = ese uuid; (4) `PUT /quotes/reputation/<uuid aleatorio>` con `x-api-key = process.env.ADMIN_API_KEY` y cuerpo válido → `actor.type = 'admin-key'` y `params.body` con lo enviado (404 esperado); (5) `correlationId` de cada entrada = encabezado `x-correlation-id` de la respuesta y exactamente una entrada por correlation id; (6) SC-005: `GET /audit-probe/ping` del controller de prueba queda auditado con `handler = 'AuditProbeController.ping'`; (7) un handler del probe con `@SkipAudit('prueba')` no deja entrada

### Implementation for User Story 1

- [X] T010 [P] [US1] Crear `back/src/shared/logging/skip-audit.decorator.ts`: `SKIP_AUDIT_KEY`, `SkipAudit(reason: string)` (`SetMetadata` con el motivo, obligatorio y no vacío), `API_DOCS_PATH = 'api'`, `AUDIT_EXCLUDED_PATH_PREFIXES = ['/' + API_DOCS_PATH]` con comentario del motivo (research #8) e `isAuditExcludedPath(path)` que compara por segmento (`/api`, `/api/...`, `/api-json`, `/api-yaml` sí; `/apis` no)
- [X] T011 [US1] Crear `back/src/shared/logging/audit-context.guard.ts`: `AuditContextGuard implements CanActivate`, solo para contexto `http`; con `Reflector.getAllAndOverride(SKIP_AUDIT_KEY, [handler, class])` marca `skip`; anota `route = req.route?.path ?? null`, `handler = \`${context.getClass().name}.${context.getHandler().name}\`` y `pathParams = { ...req.params }` en el `AuditContext` de `res.locals`; todo dentro de `try/catch`; siempre devuelve `true` (research #1, #9)
- [X] T012 [P] [US1] Escribir `back/src/shared/logging/audit.middleware.spec.ts` (debe fallar): con un `res` falso basado en `EventEmitter` (`statusCode`, `locals`, `writableFinished`) y un `PinoLoggerService` falso, verificar que (1) `next()` se llama una sola vez y sin argumentos; (2) si `pino.child(...)` lanza al escribir, emitir `finish` no propaga la excepción y se registra `warn` con `audit entry failed` y el `correlationId`; (3) emitir `finish` y después `close` escribe una sola entrada; (4) `close` sin `writableFinished` escribe `outcome = 'aborted'`; (5) el middleware no llama a `res.setHeader`, `res.status` ni `res.write` (FR-014)
- [X] T013 [US1] Crear `back/src/shared/logging/audit.middleware.ts`: `AuditMiddleware implements NestMiddleware` que, salvo `isAuditExcludedPath(req.path)`, crea el contexto con `CorrelationIdStore.getId()` y `process.hrtime.bigint()`; escucha `res.on('finish')` y `res.on('close')` (abortado si `!res.writableFinished`), escribe una sola vez (`written`) si no está `skip`: `sanitizeParams({ path: ctx.pathParams ?? {}, query: req.query, body })` (cuerpo vía `summarizeBody` cuando no es JSON), `buildAuditEntry(...)` y `logger.pino.child({ context: 'Audit', correlationId })[level](entry, 'audit')`. Cualquier error → `logger.pino.warn({ correlationId, err: message }, 'audit entry failed')`, nunca se propaga (FR-014), hasta que pase T012
- [X] T014 [US1] Modificar `back/src/shared/logging/logging.module.ts`: `consumer.apply(CorrelationIdMiddleware, AuditMiddleware).forRoutes('*')` (en ese orden) y registrar `{ provide: APP_GUARD, useClass: AuditContextGuard }`
- [X] T015 [US1] Modificar `back/src/shared/auth/api-key.guard.ts`: antes de `return true`, `markAuditAdminKey(context.switchToHttp().getResponse())`; sin cambios en el rechazo
- [X] T016 [US1] Modificar `back/src/main.ts`: usar `API_DOCS_PATH` en `SwaggerModule.setup(API_DOCS_PATH, app, swaggerDocument)` con un comentario que remita a `AUDIT_EXCLUDED_PATH_PREFIXES` (FR-002, declaración visible)
- [X] T017 [US1] Correr `npm test` (incluye el test de arquitectura de la spec 17 y T012) y `npm run test:e2e -- audit`: T009 en verde

**Checkpoint**: MVP: todo pedido deja su entrada, con parámetros ya redactados por la Phase 2.

---

## Phase 4: User Story 2 - Los logs nunca exponen credenciales (Priority: P1)

**Goal**: ninguna contraseña, JWT ni clave administrativa en ningún log (FR-009 a FR-011),
incluido el log de acceso de `pino-http`, que hoy escribe los encabezados completos.

**Independent Test**: registro, login y un disparo administrativo; buscar en toda la salida la
contraseña, el token y la clave (quickstart.md M1, M5, §2).

### Tests for User Story 2

- [X] T018 [US2] Agregar a `back/test/audit.e2e-spec.ts` un `describe('US2')` (debe fallar mientras exista el log de acceso de `pino-http`): (1) `POST /auth/register` y `POST /auth/login` con email `audit.user@example.com` y una contraseña fija → `actor.type = anonymous`, `params.body.password = '[REDACTED]'`, `params.body.email = 'a***@example.com'`; (2) después de register, login, un `GET /players` con el JWT y un `PUT /quotes/reputation/<uuid>` con la clave, ninguna línea de `capture.lines()` contiene la contraseña, el `accessToken` devuelto ni `process.env.ADMIN_API_KEY`; (3) `POST /audit-probe/echo` (agregar el handler al probe) con `{ nested: { apiKey: 'k', password: 'p' }, tokenId: 't-1', key: 'estrategia' }` → secretos `[REDACTED]`, `tokenId` y `key` intactos; (4) un pedido con `x-correlation-id` de 500 caracteres → el encabezado de la respuesta y la entrada traen un UUID nuevo, y el valor enviado no aparece en `capture.lines()`

### Implementation for User Story 2

- [X] T019 [P] [US2] Modificar `back/src/shared/logging/correlation-id.middleware.ts`: `pinoHttp({ ..., autoLogging: false })`; conservar `genReqId` y el encabezado `x-correlation-id`, pero aceptar el `x-correlation-id` entrante solo si cumple `^[A-Za-z0-9._-]{1,128}$` (si no, `randomUUID()`) (research #2). Comentar que la entrada `audit` reemplaza el log de acceso
- [X] T020 [P] [US2] Modificar `back/src/shared/logging/pino-logger.service.ts`: opción `redact: { paths: ['req.headers.authorization', 'req.headers["x-api-key"]', 'headers.authorization', 'headers["x-api-key"]'], censor: '[REDACTED]' }` como red de seguridad (FR-011)
- [X] T021 [US2] Correr `npm run test:e2e -- audit`: T018 en verde

**Checkpoint**: US1 y US2 completas; los logs ya no filtran credenciales.

---

## Phase 5: User Story 3 - También se auditan los pedidos rechazados (Priority: P2)

**Goal**: rechazos de guards, validación, límite de frecuencia, 404 de ruteo, errores 500 y
pedidos cortados dejan su entrada con el código y el `errorCode` (FR-003, FR-008, FR-013).

**Independent Test**: sin token, clave equivocada, cuerpo inválido, ruta inexistente y exceso de
frecuencia; cada uno deja su entrada (quickstart.md M6 a M14).

### Tests for User Story 3

- [X] T022 [US3] Agregar a `back/test/audit.e2e-spec.ts` un `describe('US3')` (debe fallar en los casos con `errorCode`): (1) `GET /players` sin token → `anonymous`, `route = '/players'`, `handler = 'PlayerController.findAll'`, `status 401`, `outcome error`; (1b) `GET /players` con un JWT vencido (firmado con `process.env.JWT_SECRET`, mismo payload que el login y `expiresIn: -10`) → `anonymous`, `401`; (2) `PUT /quotes/reputation/<uuid>` con clave incorrecta → `anonymous`, `401`; (3) `GET /inventory` sin token → `401`, `errorCode = 'UNAUTHENTICATED'`; (4) `POST /market/listings` con sesión y cuerpo inválido → `422`, `errorCode = 'VALIDATION_ERROR'`, `params.body` con lo enviado; (5) `GET /no-existe` → `route = null`, `handler = null`, `path = '/no-existe'`, `404`; (6) `POST /market/purchases` repetido hasta `429` → `errorCode = 'RATE_LIMITED'`; (7) `GET /audit-probe/boom` (handler del probe con `@UseFilters(ApiErrorFilter)` que lanza `Error`) → `level 50`, `500`, `errorCode = 'INTERNAL_ERROR'` y el log de error de `ApiErrorFilter` con el mismo `correlationId`; (8) `GET /audit-probe/slow` (espera 500 ms) con `.timeout(50)` en supertest → entrada con `outcome = 'aborted'`, `status = null`
- [X] T023 [US3] Agregar a `back/test/audit.e2e-spec.ts` el caso "todos los endpoints" (SC-001): generar el documento con `SwaggerModule.createDocument(app, new DocumentBuilder().build())`, recorrer cada `path` × método (sin los de `AuditProbeController`), reemplazar `{param}` por un uuid aleatorio, invocar sin credenciales y con cuerpo `{}`, y verificar por cada pedido exactamente una entrada `audit` con su `correlationId`, `route` igual a la plantilla (`{id}` → `:id`) y `handler` no nulo. Afirmar además que se recorrieron ≥ 38 operaciones, para que el test no pase en silencio si el documento sale vacío. Ningún endpoint público tiene efectos con cuerpo vacío (`register`/`login` → 400; el resto con efectos pide sesión o clave → 401)

### Implementation for User Story 3

- [X] T024 [US3] Modificar `back/src/shared/http/api-error.filter.ts`: después de traducir, `setAuditErrorCode(response, body.code)` (research #6); sin cambios en la respuesta
- [X] T025 [US3] Verificar con el caso (5) de T022 que `forRoutes('*')` hace pasar por `AuditMiddleware` los 404 de ruteo; si no, cambiar en `back/src/shared/logging/logging.module.ts` a `forRoutes({ path: '*', method: RequestMethod.ALL })` o al patrón comodín que acepte Nest 12 y dejar asentado el motivo en un comentario
- [X] T026 [US3] Correr `npm run test:e2e -- audit`: T022 y T023 en verde

**Checkpoint**: las tres historias funcionan y se prueban por separado.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T027 [P] Agregar a `back/README.md` la sección "Auditoría de web-services" (FR-015): qué se registra y dónde, tabla de campos (data-model.md §1 a §4, con un ejemplo del contrato), reglas de autor, `SECRET_KEYS` y sufijos, enmascarado de emails, límites de tamaño, exclusiones (`/api`, `@SkipAudit`, preflight CORS) y cómo filtrar por `correlationId`
- [X] T028 Correr `npm run lint`, `npm test` y `npm run test:e2e` completos en `back/`: todo verde, incluido el test de arquitectura
- [X] T029 Verificar SC-002 con quickstart.md §2: guardar la salida completa de `npm run test:e2e`, buscar el patrón de JWT, `ADMIN_API_KEY` y las contraseñas de `test/support/` (al menos `PASSWORD` de `packs-fixtures.ts`); ninguna coincidencia. Borrar el archivo de salida
- [X] T030 Repetir la medición de T001 (quickstart.md §0) y anotar el resultado junto al de T001: diferencia de medianas < 5 ms (SC-003)
- [X] T031 Recorrido manual de quickstart.md §3 (M1 a M14), §4 (SC-004) y §6; anotar desvíos en "Notas de implementación"

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: sin dependencias; debe correr antes de modificar el código (línea de base).
- **Foundational (Phase 2)**: después de T001. Bloquea las historias.
- **US1 (Phase 3)**: después de la Phase 2.
- **US2 (Phase 4)**: T019 y T020 solo dependen de la Phase 2; T018 usa el `AuditProbeController` y la estructura del e2e de T009, y las aserciones sobre entradas `audit` necesitan US1.
- **US3 (Phase 5)**: necesita US1 (middleware y guard de contexto). Independiente de US2.
- **Polish (Phase 6)**: después de las historias que se entreguen.

### User Story Dependencies

- **US1 (P1)**: base de las otras dos.
- **US2 (P1)**: la redacción de parámetros ya llega con la Phase 2; la historia agrega el cierre del log de acceso y su verificación.
- **US3 (P2)**: solo agrega el `errorCode` del filtro y la verificación de los rechazos.

### Within Each User Story

- Los tests se escriben primero y deben fallar.
- Dentro de US1: T010 → T011 → T012 → T013 → T014; T015 y T016 en cualquier orden después de T010.
- `back/test/audit.e2e-spec.ts` lo tocan T009, T018, T022 y T023: secuenciales.
- `back/src/shared/logging/pino-logger.service.ts` lo tocan T007 y T020; `logging.module.ts`, T007, T014 y T025: secuenciales.

### Parallel Opportunities

- Phase 2: T002, T003, T005 y T008 en paralelo; T004 junto a T003 (su spec) y T006 junto a T005.
- US1: T010, T012 y T015 en paralelo (cuando T002 está hecho).
- US2: T019 y T020 en paralelo (archivos distintos).
- Polish: T027 en paralelo con T028.

---

## Parallel Example: Phase 2

```text
Task: "T003 Escribir audit-redaction.spec.ts en back/src/shared/logging/"
Task: "T005 Escribir audit-entry.spec.ts en back/src/shared/logging/"
Task: "T002 Crear audit-context.ts en back/src/shared/logging/"
Task: "T008 Crear log-capture.ts en back/test/support/"
```

## Parallel Example: User Story 2

```text
Task: "T019 autoLogging: false en back/src/shared/logging/correlation-id.middleware.ts"
Task: "T020 redact de encabezados en back/src/shared/logging/pino-logger.service.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1)

1. T001 (línea de base) y Phase 2.
2. Phase 3 (US1): entradas `audit` con parámetros redactados.
3. **Validar**: quickstart.md M2 a M5.

Ojo: con solo el MVP el log de acceso de `pino-http` sigue escribiendo los encabezados (fuga
previa a esta feature). US2 es P1 y se entrega junto con US1.

### Incremental Delivery

1. Setup + Foundational.
2. US1 → validar → US2 → validar (entrega mínima aceptable: las dos P1).
3. US3 → validar.
4. Polish: README, suite completa, SC-002, SC-003 y recorrido manual.

---

## Notas de implementación

- Línea de base SC-003 (T001): build de `dev` sin cambios (`e1e3358`), instancia propia en el
  puerto 3100 (el 3000 lo ocupa el servidor de desarrollo), 20 pedidos de calentamiento y 200
  medidos con `fetch` desde Node: medianas 5,12 / 4,92 / 5,11 ms en tres corridas (p90 ≈ 6,4–7,6
  ms). Se confirmó la fuga: 664 líneas `request completed` con `"authorization":"Bearer eyJ…"`.
- Medición posterior (T030): mismo procedimiento con la auditoría activa: medianas 4,57 / 4,93 /
  4,61 ms (p90 ≈ 5,2–6,4 ms). Sin costo medible (< 5 ms, SC-003): la línea `audit` reemplaza al
  log de acceso de `pino-http`, que serializaba los encabezados completos. 664 entradas `audit`
  y 0 líneas `request completed`.
- Suite completa (T028): `npm run lint` sin avisos; `npm test` 26 suites / 330 tests (incluye el
  test de arquitectura); `npm run test:e2e` 15 suites / 324 tests.
- SC-002 (T029): en la salida completa de `npm run test:e2e` (901 entradas `audit`), 0
  coincidencias de JWT, `ADMIN_API_KEY` de `.env.test` ni `Passw0rd!2026`.
- Recorrido manual (T031): M1 a M13, SC-004 y "sin secretos" OK, con un script contra una
  instancia propia (puerto 3100) y su salida. Desvíos: M5 usa `PUT /quotes/reputation/<uuid
  inexistente>` en lugar de `POST /quotes/recalculate` y M14 queda cubierto por el e2e
  (`/audit-probe/slow`), para no disparar un recálculo ni una ingesta reales en la base de
  desarrollo.
- T025: `forRoutes('*')` ya alcanza los 404 de ruteo; no hizo falta cambiarlo.
- El límite de frecuencia del mercado en `.env.test` es 100000; el e2e del 429 lo baja a 3 solo
  durante ese caso (el límite se lee en cada pedido).
