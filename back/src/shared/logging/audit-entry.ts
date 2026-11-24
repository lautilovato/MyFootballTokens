import type { AuditContext } from './audit-context';
import { truncateText, type AuditParams } from './audit-redaction';

/**
 * Arma la entrada de auditoría de un pedido (18-auditoria-web-services, FR-004 a FR-008 y FR-013;
 * data-model.md §1 a §3; contracts/audit-entry.schema.json). Puro: sin Nest ni E/S.
 *
 * Los campos `level`, `time`, `msg` y `context` los agrega quien escribe la línea con pino.
 */

export type AuditActor =
  | { type: 'user'; userId: string; username: string; adminKey?: true }
  | { type: 'admin-key' }
  | { type: 'anonymous' };

export interface AuditOperation {
  method: string;
  route: string | null;
  handler: string | null;
  path: string;
}

export type AuditOutcome = 'success' | 'error' | 'aborted';

export interface AuditEntry {
  event: 'audit';
  timestamp: string;
  correlationId: string;
  actor: AuditActor;
  operation: AuditOperation;
  params: AuditParams;
  status: number | null;
  outcome: AuditOutcome;
  errorCode?: string;
  durationMs: number;
}

export interface AuditEntryInput {
  method: string;
  /** Ruta pedida; puede traer query string, que se descarta. */
  path: string;
  context: AuditContext;
  /** El usuario que dejó `JwtAuthGuard` tras verificar la sesión. */
  user: { id: string; username: string } | undefined;
  status: number;
  /** `false` si la conexión se cerró antes de terminar la respuesta. */
  finished: boolean;
  durationMs: number;
  /** Parámetros ya saneados con `sanitizeParams`. */
  params: AuditParams;
}

export function buildAuditEntry(input: AuditEntryInput): { level: 'info' | 'error'; entry: AuditEntry } {
  const { context } = input;
  const status = input.finished ? input.status : null;
  const outcome: AuditOutcome = status === null ? 'aborted' : status >= 400 ? 'error' : 'success';

  const entry: AuditEntry = {
    event: 'audit',
    timestamp: context.startedAt,
    correlationId: context.correlationId,
    actor: actorOf(input.user, context.adminKey),
    operation: {
      method: input.method,
      route: context.route,
      handler: context.handler,
      path: truncateText(input.path.split('?')[0]),
    },
    params: input.params,
    status,
    outcome,
    ...(context.errorCode ? { errorCode: context.errorCode } : {}),
    durationMs: Math.max(0, Math.round(input.durationMs * 10) / 10),
  };

  return { level: status !== null && status >= 500 ? 'error' : 'info', entry };
}

function actorOf(user: AuditEntryInput['user'], adminKey: boolean): AuditActor {
  if (user) {
    return { type: 'user', userId: user.id, username: user.username, ...(adminKey ? { adminKey: true as const } : {}) };
  }
  return adminKey ? { type: 'admin-key' } : { type: 'anonymous' };
}
