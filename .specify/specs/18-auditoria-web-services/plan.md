# Implementation Plan: Auditoría de web-services

**Branch**: `dev` | **Date**: 2026-11-23 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `.specify/specs/18-auditoria-web-services/spec.md`

## Summary

Cada invocación a la API deja una entrada de log `audit` con quién la hizo, qué operación, con
qué parámetros (redactados), el resultado y cuánto tardó, con el correlation id del pedido. Los
logs dejan de exponer el JWT y la clave administrativa.

Enfoque técnico:

1. **Captura** (research #1): `AuditMiddleware` (Express) mide y escribe la entrada en el
   `finish`/`close` de la respuesta, así ve también los pedidos que rechazan los guards, la
   validación y el ruteo. Un guard global `AuditContextGuard` (`APP_GUARD`, siempre `true`) anota
   operación, plantilla de ruta, parámetros de ruta y exclusión antes de los guards de ruta.
   Comparten `res.locals.audit`.
2. **Autor y error** (research #3, #6): `req.user` de `JwtAuthGuard`; `ApiKeyGuard` marca la clave
   válida; `ApiErrorFilter` anota su `code`.
3. **Redacción** (research #5): módulo puro `audit-redaction.ts` con lista única de claves
   secretas, enmascarado de emails y límites de tamaño.
4. **Fuga existente** (research #2): `pino-http` pasa a `autoLogging: false` (la entrada `audit` es
   el registro por pedido) y `PinoLoggerService` agrega `redact` de pino para los encabezados
   sensibles como red de seguridad.
5. **Exclusiones** (research #8): `@SkipAudit(motivo)` por handler y
   `AUDIT_EXCLUDED_PATH_PREFIXES = ['/api']` para Swagger.

## Technical Context

**Language/Version**: TypeScript 6 (estricto), Node.js 24.

**Primary Dependencies**: NestJS 12 (Express), `pino` y `pino-http` (ya presentes). Sin
dependencias nuevas.

**Storage**: N/A (solo logs a stdout; Assumptions "Destino").

**Testing**: Jest. Unitarios puros para redacción y armado de la entrada; e2e con supertest y un
destino de logs en memoria inyectado por el token `LOG_DESTINATION` (research #11). El test de
arquitectura de la spec 17 sigue verde.

**Target Platform**: servidor Node (Docker/local), una sola instancia.

**Project Type**: web application (`/back` + `/front`); la feature toca solo `/back`.

**Performance Goals**: < 5 ms agregados a la mediana de un endpoint de lectura (SC-003); se espera
< 1 ms (recorrido acotado + una línea de pino que reemplaza la de `pino-http`).

**Constraints**: sin cambios de respuesta, códigos ni encabezados (FR-014); sin cambios de
contrato OpenAPI; un fallo al auditar no hace fallar el pedido; `params` ≤ 8 KiB por entrada.

**Scale/Scope**: 38 handlers en 17 controllers (incluida la raíz); 6 controllers con
`ApiErrorFilter`; 4 guards existentes.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principio | Estado | Nota |
|-----------|--------|------|
| §2 Stack | ✅ | Usa `pino`/`pino-http`, ya regularizados por la cláusula de librerías utilitarias. Nada nuevo. |
| §3 Capas | ✅ | Es infraestructura transversal en `shared/logging/`; ningún controller, service ni repository cambia su responsabilidad. Los guards y el filtro existentes solo agregan una anotación. |
| §4 Observabilidad | ✅ | Log estructurado con correlation id en la raíz (cumple y refuerza). |
| §4 Auditoría financiera | ✅ | No se toca: sigue en la base de datos. Esta auditoría es operativa (spec, Contexto). |
| §4 Seguridad | ✅ | Cierra la fuga de `Authorization` y `x-api-key` en los logs; redacta contraseñas. No cambia la validación por DTOs. |
| §6 Swagger | N/A | Sin endpoints nuevos ni cambios de contrato. |
| §7 Estructura | ✅ | Todo vive en `src/shared/logging/` (ya existente); `shared/` no importa módulos de dominio (regla `shared-no-modules` de la spec 17). El controller de prueba de SC-005 vive en `test/`. |
| §8 Gobernanza | ✅ | Sin desvíos que justificar. |

**Post-design re-check**: ✅ sin cambios. El diseño no agrega capas, librerías ni endpoints.

## Project Structure

### Documentation (this feature)

```text
.specify/specs/18-auditoria-web-services/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/audit-entry.schema.json   # forma de la entrada de log
├── checklists/requirements.md
└── tasks.md                            # /speckit-tasks
```

### Source Code (repository root)

```text
back/
├── README.md                                     # sección "Auditoría de web-services" (FR-015)
├── src/
│   ├── main.ts                                   # referencia AUDIT_EXCLUDED_PATH_PREFIXES junto a SwaggerModule.setup
│   └── shared/
│       ├── logging/
│       │   ├── logging.module.ts                 # aplica AuditMiddleware después de CorrelationIdMiddleware; APP_GUARD AuditContextGuard; provider LOG_DESTINATION
│       │   ├── pino-logger.service.ts            # destino inyectable opcional + redact de encabezados
│       │   ├── correlation-id.middleware.ts      # pino-http con autoLogging: false; valida el x-correlation-id entrante
│       │   ├── audit.middleware.ts               # NUEVO: cronómetro, finish/close, escribe la entrada
│       │   ├── audit.middleware.spec.ts          # NUEVO: fallo al auditar, una sola entrada, abortados (FR-014)
│       │   ├── audit-context.guard.ts            # NUEVO: guard global, anota ruta/handler/params/skip
│       │   ├── audit-context.ts                  # NUEVO: tipo AuditContext + helpers sobre res.locals (lo usan guards y filtro)
│       │   ├── skip-audit.decorator.ts           # NUEVO: @SkipAudit(motivo) + AUDIT_EXCLUDED_PATH_PREFIXES
│       │   ├── audit-entry.ts                    # NUEVO, puro: arma AuditEntry (actor, outcome, nivel)
│       │   ├── audit-entry.spec.ts               # NUEVO
│       │   ├── audit-redaction.ts                # NUEVO, puro: SECRET_KEYS, emails, límites
│       │   └── audit-redaction.spec.ts           # NUEVO
│       ├── auth/api-key.guard.ts                 # marca adminKey en el contexto de auditoría
│       └── http/api-error.filter.ts              # anota errorCode en el contexto de auditoría
└── test/
    ├── audit.e2e-spec.ts                         # NUEVO: US1–US3, SC-001 (todos los endpoints), SC-002 acotado, SC-005
    └── support/log-capture.ts                    # NUEVO: destino de logs en memoria
```

**Structure Decision**: la auditoría es transversal y no pertenece a ningún dominio, así que vive
con el resto del logging en `src/shared/logging/`. Los dos archivos puros (`audit-entry.ts`,
`audit-redaction.ts`) no importan Nest para poder probarse sin levantar la app. `JwtAuthGuard` no
cambia: el autor se lee de `req.user`, que ya deja.

## Implementation Notes

- **Orden en `LoggingModule.configure`**: `consumer.apply(CorrelationIdMiddleware, AuditMiddleware).forRoutes('*')`,
  para que el middleware de auditoría lea el correlation id ya generado.
- **Correlation id en `finish`**: se captura al entrar al middleware y se pasa explícito al
  `child` de pino; no se confía en el AsyncLocalStorage dentro del callback del evento.
- **Una sola escritura**: `finish` y `close` pueden dispararse los dos; la marca `written` del
  contexto lo evita.
- **Cuerpo**: se lee `req.body` tal como lo dejó el body parser (el `ValidationPipe` transforma
  una copia para el handler), así se registra lo recibido aun cuando la validación lo rechaza.
- **404 de ruteo**: el guard de contexto no corre; el middleware escribe con `route`/`handler` en
  `null`. Verificar en el e2e que el middleware de `forRoutes('*')` alcanza las rutas inexistentes.
- **e2e existentes**: no pasan por `main.ts`; no se ven afectados salvo por la línea `audit` en su
  salida.

## Complexity Tracking

Sin violaciones de la constitución.

| Decisión | Por qué | Alternativa descartada |
|----------|---------|------------------------|
| Middleware + guard global de contexto en lugar de un interceptor | FR-003: los rechazos de guards, 404 y validación no llegan a un interceptor. | Interceptor global (no ve guards ni 404); interceptor + filtro global (los `@UseFilters` por controller lo tapan y cambiaría el formato de error de 05–07). |
| Anotaciones en `ApiKeyGuard` y `ApiErrorFilter` | Son quienes ya verifican la clave y calculan el código; evita repetir la comparación o parchear `res.json`. | Envolver `res.json` para leer el cuerpo de todas las respuestas. |
