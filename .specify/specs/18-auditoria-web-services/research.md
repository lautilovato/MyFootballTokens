# Research: Auditoría de web-services

**Feature**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md) | **Fecha**: 2026-11-23

Estado del backend relevado antes de decidir (rama `dev`, commit `e1e3358`):

- `back/src/shared/logging/`: `PinoLoggerService` (pino, nivel por `LOG_LEVEL`, fecha ISO),
  `CorrelationIdStore` (AsyncLocalStorage) y `CorrelationIdMiddleware`, que envuelve `pino-http`
  con la configuración por defecto. Se aplica a `'*'` desde `LoggingModule` (global).
- `pino-http` por defecto escribe una línea `request completed` por pedido con el serializador
  estándar de `req`, que **incluye todos los encabezados**: `authorization` (JWT) y `x-api-key`
  (clave administrativa) quedan en el log. Es la fuga que cubre FR-011.
- Guards por ruta, sin guards globales: `JwtAuthGuard` (deja `req.user = { id, username }`),
  `ApiKeyGuard` (header `x-api-key`), `AdminGuard` (rol, después de `JwtAuthGuard`) y
  `ThrottlerGuard` (solo en los `POST` del mercado).
- `ValidationPipe` global en `main.ts` (los e2e lo registran a mano). `ApiErrorFilter` se aplica
  con `@UseFilters` solo en `admin`, `credits`, `history`, `market`, `packs` y `tokens`; el resto
  responde con el formato por defecto de Nest (sin `code`).
- 38 handlers HTTP en 17 controllers, contando `GET /` (la spec dice "38 más la raíz": son 38 con
  la raíz; ver #12).
- Los e2e levantan `AppModule` con `Test.createTestingModule` y no pasan por `main.ts` (sin
  Swagger).

---

## 1. Mecanismo de captura: middleware + guard global de contexto, no interceptor

**Decision**: la entrada se escribe desde un **middleware de Express** (`AuditMiddleware`) que
arranca el cronómetro al recibir el pedido y escribe la entrada en el evento `finish` (o `close`,
si el cliente cortó) de la respuesta. Lo que solo Nest conoce (operación, plantilla de ruta,
parámetros de ruta, exclusión) lo completa un **guard global** (`AuditContextGuard`, registrado
con `APP_GUARD` en `LoggingModule`) que siempre devuelve `true` y solo anota el contexto. Ambos
comparten un objeto mutable por pedido en `res.locals`.

**Rationale**:

- En Nest el orden es middleware → guards → interceptors → pipes → handler → filters. Un
  interceptor no corre si un guard rechaza (401 de `JwtAuthGuard`/`ApiKeyGuard`, 403 de
  `AdminGuard`, 429 de `ThrottlerGuard`), y FR-003 exige auditar esos pedidos. Tampoco ve los 404
  de ruteo.
- El middleware ve **todos** los pedidos que llegan a Nest (incluidos 404 y rechazos) y el evento
  `finish` da el código final después de filtros, así que hay exactamente una entrada por pedido
  (FR-001) sin tocar ningún controller (SC-005).
- Los guards globales corren **antes** que los de controller y de ruta. El guard de contexto ve el
  `ExecutionContext` (clase y método del handler, metadata de exclusión) y `req.route.path` /
  `req.params` ya resueltos, aun cuando el guard siguiente rechace el pedido.

**Alternatives considered**:

- *Interceptor global* (lo que pedía el input del plan general): no audita rechazos de guards ni
  404 → incumple FR-003. Descartado como mecanismo único.
- *Interceptor + filtro global para errores*: los filtros de `@UseFilters` por controller tienen
  prioridad sobre uno global, así que el global no vería los errores de `credits`, `market`, etc.;
  y un filtro global cambiaría el formato de error de los contratos 05 a 07 (ver comentario de
  `ApiErrorFilter`). Descartado.
- *Solo middleware leyendo `req.route` en `finish`*: no conoce el handler ni la metadata de
  exclusión, y `req.params` no es confiable después de salir del router de Express. Descartado.

## 2. Log de acceso de `pino-http`: se apaga, la entrada `audit` lo reemplaza

**Decision**: `CorrelationIdMiddleware` sigue usando `pino-http` para generar/propagar el
correlation id (`genReqId`), pero con `autoLogging: false`. La entrada `audit` pasa a ser el único
registro por pedido. Además `PinoLoggerService` configura `redact` de pino como red de seguridad
para `req.headers.authorization`, `req.headers["x-api-key"]`, `headers.authorization` y
`headers["x-api-key"]` (censor `[REDACTED]`).

Además, `genReqId` acepta el `x-correlation-id` entrante solo si tiene hasta 128 caracteres de
`[A-Za-z0-9._-]`; si no, genera un UUID. Evita que un cliente inyecte un id enorme o con saltos
de línea en todos los logs del pedido (FR-012) y mantiene un único valor para SC-004: truncarlo
solo en la entrada `audit` rompería el filtro por correlation id.

**Rationale**: la spec (Assumptions) deja elegir; mantener los dos duplicaría líneas por pedido y
obligaría a redactar dos formatos. Con `autoLogging: false` desaparece la fuente de la fuga
(FR-011) sin tocar la generación del correlation id, que ya está probada. El `redact` cubre a
cualquier log futuro que serialice encabezados.

**Alternatives considered**: mantener el log de acceso con un serializador de `req` redactado
(dos líneas por pedido, más ruido); quitar `pino-http` y generar el id a mano (borra una
dependencia pero reescribe código que funciona; queda como mejora opcional).

## 3. Autor (actor)

**Decision**:

- `user`: si `req.user` existe al terminar el pedido (lo deja `JwtAuthGuard` solo cuando el token
  es válido) → `{ type: 'user', userId, username }`.
- `admin-key`: `ApiKeyGuard` marca el contexto de auditoría cuando la clave **es válida**. Si un
  pedido tiene sesión y clave válidas se informan ambos (`type: 'user'`, `adminKey: true`).
- `anonymous`: cualquier otro caso, incluidos token o clave inválidos (el pedido terminó en 401)
  y los endpoints públicos aunque el cliente mande un token: un token que nadie verificó no
  identifica a nadie.

**Rationale**: el autor de una auditoría tiene que ser confiable; decodificar un JWT sin
verificarlo permitiría registrar a cualquiera como autor. La marca la pone el guard que ya hace la
verificación, sin duplicar la comparación de la clave.

**Alternatives considered**: verificar el JWT en el middleware para todos los pedidos (duplica
`JwtAuthGuard` y su costo en endpoints públicos); registrar `adminKeyPresented` en los 401 (útil,
pero la spec define anónimo; se puede agregar sin romper el formato).

## 4. Operación

**Decision**: `method` (HTTP), `route` = `req.route.path` leído por el guard de contexto (por
ejemplo `/players/:id`), `handler` = `NombreDelController.metodo` (por ejemplo
`PlayerController.findOne`). Sin ruta resuelta (404 de ruteo) → `route: null`, `handler: null`,
`path` = la ruta pedida sin query string.

**Rationale**: la plantilla agrupa por operación sin cardinalidad infinita (la necesita también
la spec 19 para sus métricas) y el nombre del handler es la "operación/método" de la consigna.
El valor concreto de los parámetros va en `params.path`.

## 5. Parámetros y su redacción

**Decision**: módulo puro `audit-redaction.ts` (sin Nest, testeable solo) que recibe
`{ path, query, body }` y devuelve una copia saneada:

1. **Claves secretas** → `[REDACTED]`. La clave se normaliza (minúsculas, sin `-` ni `_`) y se
   redacta si es exactamente una de `password`, `token`, `accesstoken`, `refreshtoken`,
   `idtoken`, `secret`, `clientsecret`, `apikey`, `xapikey`, `authorization`, `cookie`,
   `credentials`, `jwt`, **o** termina en `password`, `secret`, `apikey` o `token` (cubre
   `resetToken`, `sessionToken`, `bearerToken`). La lista vive en una constante exportada
   (FR-009).
2. **Emails** → enmascarados en cualquier valor de texto que sea una dirección de email:
   primer carácter + `***@` + dominio (FR-010).
3. **Tamaño acotado** (Edge Cases, FR-012): textos de más de 256 caracteres se cortan y llevan
   `…[truncated N chars]`; arreglos de más de 20 elementos se cortan y llevan un último elemento
   `[+N more]`; profundidad mayor a 6 → `[depth limit]`. Si los parámetros saneados siguen
   ocupando más de 8 KiB serializados, `body` se reemplaza por
   `{ "[truncated]": true, "originalBytes": N }`.
4. **Cuerpo no JSON** (Edge Cases): si el pedido trae cuerpo y su `content-type` no es JSON, se
   registra `{ contentType, bytes }` (de `content-length`) en lugar del contenido.

**Rationale**: no se usa un patrón por subcadena (`/token/i`) porque redactaría `tokenId`,
`tokenCount`, `emittedTokens` (identificadores que hacen falta para investigar), ni `/key/i`
porque redactaría `key` (clave de estrategia, parámetro de ruta de
`/valuation-strategies/:key/versions`) y `keyPasses`. Se revisaron todos los DTOs de entrada: los
únicos secretos son `password` (registro y login). El enmascarado por valor cubre el email aunque
cambie el nombre del campo.

**Alternatives considered**: `redact` de pino con rutas fijas (no alcanza a nombres en cualquier
nivel ni enmascara emails); una lista blanca de campos por endpoint (requiere tocar cada DTO,
contra FR-001).

## 6. Resultado y código de error

**Decision**: `outcome` = `success` si el status es < 400, `error` si es ≥ 400, `aborted` si la
conexión se cerró antes de `finish`. `errorCode`: `ApiErrorFilter` lo anota en el contexto de
auditoría (`code` de su respuesta); en los controllers que usan el formato por defecto de Nest no
hay código y el campo se omite (FR-008: "cuando lo haya").

**Rationale**: leer el cuerpo de la respuesta envolviendo `res.json` funcionaría para todos, pero
es un parche sobre Express que intercepta todas las respuestas. El filtro ya calcula el código.

## 7. Nivel, nombre de evento y formato

**Decision**: una línea JSON de pino con `msg: "audit"` (sin campo `event`, que lo repetía), `correlationId` en la
raíz (igual que el resto de los logs, para filtrar con un único criterio: SC-004), nivel `info`
para status < 500 y abortados, `error` para ≥ 500 (FR-013). Se escribe con
`PinoLoggerService.pino.child({ context: 'Audit', correlationId })` pasando el correlation id
capturado al inicio del pedido: en `finish` no está garantizado seguir dentro del
AsyncLocalStorage.

## 8. Exclusiones

**Decision**:

- Decorador `@SkipAudit(motivo)` (metadata leída por `AuditContextGuard`) junto al handler
  (FR-002). Hoy no lo usa ningún endpoint; lo usarán `/health` y `/metrics` de la spec 19.
- Rutas que no son handlers de Nest: constante `AUDIT_EXCLUDED_PATH_PREFIXES = ['/api']` en
  `shared/logging/`, con el motivo, referenciada desde el `SwaggerModule.setup('api', …)` de
  `main.ts`. El prefijo se compara por segmento (`/api` y `/api/...`, `/api-json`), no por
  subcadena, para no excluir rutas futuras como `/apis`.
- Los preflight `OPTIONS` de CORS los responde el middleware de CORS antes de Nest y no se
  auditan (no son invocaciones de una operación).

**Rationale**: FR-002 pide declaración visible junto al endpoint; para los handlers de Nest es el
decorador, para Swagger (que no es un handler) la constante junto a su `setup`.

## 9. Fallo al auditar

**Decision**: todo el armado y escritura de la entrada va en `try/catch`; un error se registra
con `warn` (`audit entry failed`, con el correlation id y el mensaje) y nunca se propaga. Como la
entrada se escribe en `finish`, la respuesta ya salió: el cliente no puede verse afectado
(FR-014). El guard de contexto también atrapa sus errores y devuelve `true`.

## 10. Rendimiento (SC-003)

**Decision**: costo esperado por pedido: un recorrido acotado de los parámetros (límites de #5) y
una línea de pino síncrona a stdout, ya hoy presente (se reemplaza la de `pino-http`, que
serializaba los encabezados completos). Se mide en el quickstart con 200 pedidos secuenciales a
`GET /players` antes y después del cambio, comparando medianas. No se agrega interruptor para
apagar la auditoría: contradiría FR-001.

## 11. Pruebas

**Decision**:

- **Unitarias** (Jest, sin Nest): `audit-redaction.spec.ts` (claves, anidamiento, mayúsculas,
  emails, truncado, no redacción de `tokenId`/`key`), `audit-entry.spec.ts` (actor, outcome,
  nivel, ruta sin resolver, no JSON) y `audit.middleware.spec.ts` con `req`/`res` falsos (un
  fallo al escribir no se propaga, una sola entrada entre `finish` y `close`, abortados, sin
  tocar la respuesta: FR-014).
- **E2E** `test/audit.e2e-spec.ts`: `PinoLoggerService` recibe un destino opcional por el token
  `LOG_DESTINATION` (por defecto stdout); el test lo reemplaza con `overrideProvider` por un
  stream en memoria y verifica las entradas de: público anónimo, con sesión, con clave, 401 sin
  token y con clave incorrecta, 422/400 de validación, 404 de ruteo, 429 del mercado, login con
  contraseña redactada y email enmascarado, y un controller de prueba agregado solo en el test
  (SC-005). Además verifica que ninguna línea capturada contenga el JWT, la contraseña ni la
  clave.
- **SC-001 (todos los endpoints)**: el e2e genera el documento OpenAPI con
  `SwaggerModule.createDocument` y invoca cada operación sin credenciales (con `{param}` como
  uuid aleatorio y cuerpo `{}`), verificando una entrada por pedido con su plantilla y handler.
  Invocar con éxito los 38 no es viable (ingesta y `refresh` hacen scraping real); el éxito se
  prueba con un endpoint por tipo de autor.
- **SC-002** sobre toda la suite: el quickstart corre `npm run test:e2e` redirigiendo la salida a
  un archivo y busca el patrón de JWT (`eyJ`), la clave de `.env` y las contraseñas de los
  fixtures.
- El test de arquitectura (spec 17) debe seguir pasando: todo lo nuevo vive en `src/shared/` y
  no importa módulos de dominio.

## 12. Correcciones a la spec

- SC-001 dice "38 al momento de escribir la spec, más la raíz": el conteo real es 38 **incluida**
  la raíz (37 de dominio + `GET /`). Se corrige la redacción en `spec.md`; no cambia el requisito.

## 13. Hallazgo fuera de alcance

`AuthController` declara `@Throttle` pero ningún `ThrottlerGuard` lo aplica (solo los `POST` del
mercado lo usan), así que el límite de intentos de `/auth` (05-auth FR-013) no está activo. No
es parte de esta feature; las pruebas de 429 de esta feature usan el mercado.
