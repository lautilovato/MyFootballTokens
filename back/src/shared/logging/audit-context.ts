import type { Response } from 'express';

/**
 * Datos de auditoría de un pedido (18-auditoria-web-services, data-model.md §5).
 *
 * Vive en `res.locals.audit`. Lo crea `AuditMiddleware` al recibir el pedido y lo completan
 * quienes conocen cada dato: el guard global de contexto (ruta y operación), `ApiKeyGuard`
 * (clave válida) y `ApiErrorFilter` (código de error). No se loguea tal cual.
 */
export interface AuditContext {
  /** Inicio del pedido, ISO 8601 UTC. */
  startedAt: string;
  /** Inicio del pedido en `process.hrtime.bigint()`, para la duración. */
  startHr: bigint;
  correlationId: string;
  /** Plantilla de la ruta (`/players/:id`); `null` hasta que el guard de contexto la anota. */
  route: string | null;
  /** `Controller.metodo`; `null` si el pedido no llegó a ninguna operación. */
  handler: string | null;
  pathParams: Record<string, unknown>;
  /** El handler está excluido con `@SkipAudit`. */
  skip: boolean;
  /** El handler está excluido de las métricas HTTP con `@SkipHttpMetrics` (spec 19 FR-016). */
  skipMetrics: boolean;
  /** `ApiKeyGuard` validó la clave administrativa. */
  adminKey: boolean;
  errorCode?: string;
  /** La entrada ya se escribió (evita duplicarla entre `finish` y `close`). */
  written: boolean;
}

export const AUDIT_LOCALS_KEY = 'audit';

type ResponseWithLocals = Pick<Response, 'locals'>;

export function createAuditContext(
  res: ResponseWithLocals,
  correlationId: string,
  now: Date = new Date(),
  startHr: bigint = process.hrtime.bigint(),
): AuditContext {
  const context: AuditContext = {
    startedAt: now.toISOString(),
    startHr,
    correlationId,
    route: null,
    handler: null,
    pathParams: {},
    skip: false,
    skipMetrics: false,
    adminKey: false,
    written: false,
  };
  res.locals[AUDIT_LOCALS_KEY] = context;
  return context;
}

/** El contexto del pedido, o `undefined` si el pedido no se audita (p. ej. `/api`). Nunca lanza. */
export function getAuditContext(res: ResponseWithLocals | undefined): AuditContext | undefined {
  try {
    const value: unknown = res?.locals?.[AUDIT_LOCALS_KEY];
    return isAuditContext(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Lo llama `ApiKeyGuard` cuando la clave administrativa es válida. Nunca lanza. */
export function markAuditAdminKey(res: ResponseWithLocals | undefined): void {
  const context = getAuditContext(res);
  if (context) context.adminKey = true;
}

/** Lo llama `ApiErrorFilter` con el `code` de su respuesta. Nunca lanza. */
export function setAuditErrorCode(res: ResponseWithLocals | undefined, code: string): void {
  const context = getAuditContext(res);
  if (context) context.errorCode = code;
}

function isAuditContext(value: unknown): value is AuditContext {
  return typeof value === 'object' && value !== null && typeof (value as AuditContext).startHr === 'bigint';
}
