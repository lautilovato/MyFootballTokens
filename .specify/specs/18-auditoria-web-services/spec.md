# Feature Specification: Auditoría de web-services

**Feature Branch**: `dev`

**Created**: 2026-11-23

**Status**: Draft

**Input**: User description: "Spec 18 – auditoria-web-services: interceptor global (`shared/logging/`) que loguea `{timestamp, user, operación/método, parámetros, tiempoDeEjecución}` con pino, reutilizando `correlation-id.store.ts`; redactar password/tokens/API keys. Cubre todos los controllers publicados." (`.specify/specs/plan/message.md`, Entrega 3)

**Depende de**: constitución v4.3.0 (§4 Observabilidad y Seguridad), `05-auth` (sesión JWT y clave administrativa) y `17-test-arquitectura` (el código nuevo debe pasar sus reglas).

## Contexto

La Entrega 3 pide auditar los web-services: que cada invocación a la API deje un registro con
quién la hizo, qué operación, con qué parámetros y cuánto tardó. Hoy el backend ya escribe logs
estructurados con un correlation id por request, y un log de acceso genérico por cada pedido
HTTP, pero ese log:

- no dice qué usuario hizo el pedido ni qué operación de negocio invocó;
- no registra los parámetros de la operación;
- registra los encabezados del pedido completos, incluidos `Authorization` (el token de sesión)
  y la clave administrativa, lo que es una fuga de credenciales en los logs.

Esta auditoría es **operativa** (uso de la API). No reemplaza la auditoría financiera inmutable
del §4 (movimientos de créditos y eventos de tokens), que ya vive en la base de datos.

## User Scenarios & Testing *(mandatory)*

Actores: el **operador** del sistema (equipo de desarrollo, soporte) que lee los logs, y el
**tribunal** que evalúa la trazabilidad.

### User Story 1 - Cada invocación a la API queda auditada (Priority: P1)

Un usuario consulta su inventario, compra un token o un administrador dispara un recálculo. Por
cada uno de esos pedidos el sistema escribe una entrada de auditoría con el momento, el autor, la
operación, los parámetros, el resultado y la duración, con el mismo correlation id que el resto de
los logs de ese pedido.

**Why this priority**: es el requisito de la Entrega 3; sin esto no hay auditoría.

**Independent Test**: se invocan endpoints de tres tipos (público, con sesión, con clave
administrativa) y se verifica en la salida de logs una entrada de auditoría por pedido con todos
sus campos.

**Acceptance Scenarios**:

1. **Given** un usuario con sesión, **When** pide `GET /players?position=FW`, **Then** se registra una entrada con su identificador y nombre de usuario, la operación (método, ruta y nombre de la operación), los parámetros `{ query: { position: "FW" } }`, el código de respuesta, la duración en milisegundos y el correlation id del pedido.
2. **Given** un pedido con la clave administrativa, **When** dispara `POST /quotes/recalculate`, **Then** la entrada identifica al autor como "clave administrativa" e incluye el cuerpo del pedido.
3. **Given** un pedido sin sesión a un endpoint público, **When** se responde, **Then** la entrada identifica al autor como anónimo.
4. **Given** un endpoint nuevo agregado después de esta feature, **When** se lo invoca, **Then** queda auditado sin que su controller haga nada especial.

---

### User Story 2 - Los logs nunca exponen credenciales (Priority: P1)

Un usuario se registra o inicia sesión, o un administrador usa la clave. Ni la contraseña, ni el
token de sesión, ni la clave administrativa aparecen en ningún log, ni en la auditoría ni en el log
de acceso existente.

**Why this priority**: auditar los parámetros sin redactar convertiría a los logs en un depósito de
contraseñas; y el log de acceso actual ya filtra tokens. Es seguridad (§4), al mismo nivel que US1.

**Independent Test**: se corren registro, login y un disparo administrativo, y se busca en toda la
salida de logs la contraseña, el token y la clave usados: no aparecen.

**Acceptance Scenarios**:

1. **Given** un `POST /auth/login` con email y contraseña, **When** se audita, **Then** la contraseña figura como `[REDACTED]` y el email aparece enmascarado.
2. **Given** cualquier pedido con `Authorization: Bearer <token>` o con la clave administrativa, **When** se escriben sus logs, **Then** ni el token ni la clave aparecen en ninguno.
3. **Given** un parámetro cuyo nombre indica un secreto (por ejemplo `password`, `token`, `secret`, `apiKey`) en cualquier nivel del cuerpo, **When** se audita, **Then** su valor figura como `[REDACTED]`.

---

### User Story 3 - También se auditan los pedidos rechazados (Priority: P2)

Un pedido sin sesión válida, con una clave administrativa incorrecta, con datos inválidos o que
termina en error interno igual deja su entrada, con el código de respuesta y el código de error.

**Why this priority**: los intentos fallidos son lo más relevante para una auditoría de seguridad
(accesos no autorizados, abuso del límite de pedidos), pero el registro de los exitosos ya entrega
valor por sí solo.

**Independent Test**: se envían pedidos sin token, con token vencido, con la clave equivocada, con
un cuerpo inválido y uno que excede el límite de frecuencia; cada uno deja su entrada con el código
de respuesta correspondiente.

**Acceptance Scenarios**:

1. **Given** un pedido sin sesión a un endpoint protegido, **When** se rechaza con 401, **Then** se registra la entrada con autor anónimo, la operación que se intentó y el código 401.
2. **Given** un pedido con cuerpo inválido, **When** se rechaza, **Then** la entrada incluye el código de respuesta y los parámetros recibidos (redactados).
3. **Given** un error inesperado, **When** se responde 500, **Then** la entrada se escribe con nivel de error y el mismo correlation id que el log del error.

---

### Edge Cases

- **Parámetros muy grandes**: un cuerpo o un valor de texto muy largo (por ejemplo, la carga masiva
  de reputaciones) se registra truncado, con una marca que indica que se truncó y su tamaño
  original. La entrada completa tiene un tamaño máximo (FR-012).
- **Datos binarios o no JSON**: se registra el tipo de contenido y el tamaño, no el contenido.
- **Rutas inexistentes (404 de ruteo)**: se auditan con la ruta pedida y sin nombre de operación.
- **Documentación y monitoreo**: la documentación de la API (`/api`) y los endpoints de salud y
  métricas que agregue la spec 19 no se auditan; son consultas automáticas de alta frecuencia que
  taparían el resto.
- **Pedido cortado por el cliente**: si la conexión se cierra antes de responder, la entrada se
  escribe igual, marcada como abortada, con la duración hasta el corte.
- **Procesos programados**: el recálculo semanal y otros jobs del scheduler no son invocaciones a
  web-services y quedan fuera; ya tienen sus propios logs. Si un job invoca un endpoint por HTTP,
  ese pedido sí se audita.
- **Falla al auditar**: un error al armar o escribir la entrada MUST NOT alterar la respuesta al
  cliente; se registra como advertencia.

## Requirements *(mandatory)*

### Functional Requirements

**Cobertura**

- **FR-001**: Toda invocación a un endpoint publicado de la API MUST producir exactamente una entrada de auditoría, sin que cada controller tenga que declararlo.
- **FR-002**: Un endpoint MAY excluirse de la auditoría solo con una declaración explícita y visible junto al endpoint, con su motivo. Al cierre de esta feature solo se excluyen la documentación de la API y los endpoints de salud y métricas (spec 19).
- **FR-003**: Los pedidos rechazados antes de llegar a la operación (sesión inválida, clave incorrecta, límite de frecuencia, validación) y los que terminan en error MUST auditarse igual que los exitosos.

**Contenido de la entrada**

- **FR-004**: Cada entrada MUST incluir: marca de tiempo de inicio (ISO 8601, UTC), correlation id, autor, operación, parámetros, código de respuesta, resultado y tiempo de ejecución en milisegundos.
- **FR-005 (autor)**: el autor MUST ser uno de: usuario con sesión (identificador y nombre de usuario), "clave administrativa" o anónimo. Si un pedido trae sesión y clave a la vez, se informan ambos.
- **FR-006 (operación)**: MUST incluir el método HTTP, la ruta como plantilla (por ejemplo `/players/:id`, no `/players/123`) y el nombre de la operación invocada (módulo y método). Si el pedido no llegó a ninguna operación, se informa la ruta pedida.
- **FR-007 (parámetros)**: MUST incluir, por separado, los parámetros de ruta, de consulta y del cuerpo del pedido, después de redactarlos (FR-009 a FR-011). No se registra el cuerpo de la respuesta.
- **FR-008 (resultado)**: MUST indicar éxito o error; ante un error, el código de error de la respuesta cuando lo haya (por ejemplo `INSUFFICIENT_CREDITS`, `UNAUTHENTICATED`).

**Redacción**

- **FR-009**: Los valores de campos cuyo nombre corresponda a un secreto (contraseña, token, secreto, clave de API como `apiKey` o `x-api-key`, autorización, en cualquier capitalización y nivel de anidamiento) MUST reemplazarse por `[REDACTED]`. Un nombre genérico como `key` (por ejemplo, la clave de una estrategia de valuación) no es un secreto. La lista de nombres MUST estar en un solo lugar.
- **FR-010**: Las direcciones de email en los parámetros MUST registrarse enmascaradas (primer carácter del usuario y dominio completo, por ejemplo `a***@example.com`).
- **FR-011**: Ningún log del backend MUST contener el token de sesión ni la clave administrativa, incluido el log de acceso HTTP existente, que hoy registra los encabezados completos.

**Formato y operación**

- **FR-012**: La entrada MUST ser un log estructurado con nombre de evento fijo (`audit`) en el mismo flujo de logs del backend, para poder filtrarla sin mezclarla con otros eventos. Su tamaño MUST estar acotado: los valores largos se truncan con marca (Edge Cases).
- **FR-013**: El nivel de la entrada MUST ser informativo para respuestas 1xx a 4xx y de error para 5xx.
- **FR-014**: Auditar MUST NOT cambiar la respuesta, el código ni los encabezados de ningún endpoint, y un fallo al auditar MUST NOT hacer fallar el pedido.
- **FR-015**: La documentación del backend MUST describir los campos de la entrada, las exclusiones y la lista de nombres redactados.

### Key Entities

- **Entrada de auditoría**: evento de log por invocación. Campos: `timestamp`, `correlationId`, `actor` (`type`: `user` | `admin-key` | `anonymous`; `userId`, `username` si hay sesión), `operation` (`method`, `route`, `handler`), `params` (`path`, `query`, `body`), `status`, `outcome` (`success` | `error` | `aborted`), `errorCode` (opcional) y `durationMs`.
- **Lista de redacción**: nombres de campo considerados secretos y reglas de enmascarado (email).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: El 100 % de los endpoints publicados (38 al momento de escribir la spec, incluida la raíz) producen su entrada al invocarlos. Se verifica invocando cada uno sin credenciales (rechazo de autenticación o respuesta pública) y, con éxito, al menos un endpoint por tipo de autor (anónimo, sesión, clave administrativa).
- **SC-002**: En la salida de logs de una corrida completa de los tests de punta a punta del backend no aparece ninguna contraseña, token de sesión ni clave administrativa usados en esos tests.
- **SC-003**: Auditar agrega menos de 5 ms a la mediana del tiempo de respuesta de un endpoint de lectura.
- **SC-004**: Dado un correlation id, un operador encuentra la entrada de auditoría de ese pedido y el resto de sus logs con un único filtro.
- **SC-005**: Un endpoint nuevo queda auditado sin cambios en su código (verificable agregando un endpoint de prueba).

## Assumptions

- **Destino**: la auditoría va al flujo de logs estructurados existente (salida estándar), como
  pide la consigna ("logs"). No se persiste en la base de datos ni se envía a un servicio externo.
  La retención la define el entorno donde corre el backend.
- **Log de acceso existente**: puede mantenerse, redactado (FR-011), o reemplazarse por la entrada
  de auditoría si duplica la información. Lo decide el plan; en ambos casos hay exactamente una
  entrada `audit` por pedido.
- **Email enmascarado y no redactado**: el email no es una credencial, pero es un dato personal;
  enmascararlo conserva la utilidad para investigar (dominio, primera letra) sin exponerlo
  completo. Los nombres de usuario se registran completos: son públicos dentro de la plataforma.
- **IP de origen**: no se registra; el correlation id y el autor alcanzan para la trazabilidad
  pedida y se evita guardar otro dato personal.
- **Login**: en `POST /auth/login` y `POST /auth/register` el autor es anónimo (la sesión todavía
  no existe); el resultado (éxito o 401) y el email enmascarado identifican el intento.
- **Una sola instancia**: igual que el resto del backend hoy; no hay agregación entre instancias.
- **Sin enmienda de la constitución**: se usa el logger estructurado ya incorporado (§2, cláusula
  de librerías utilitarias); el §4 ya exige logs estructurados y correlation ids.
- **Sin cambios de contrato**: no hay endpoints nuevos ni cambios en el OpenAPI.
