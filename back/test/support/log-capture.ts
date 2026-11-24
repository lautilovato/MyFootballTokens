import { Writable } from 'node:stream';

/** Una línea de log parseada de pino. */
export type LogLine = Record<string, unknown> & { msg?: string; correlationId?: string; level?: number };

/** Entrada de auditoría tal como sale en el log (18 contracts/audit-entry.schema.json). */
export type AuditLine = LogLine & {
  msg: 'audit';
  event: 'audit';
  timestamp: string;
  correlationId: string;
  actor: { type: 'user' | 'admin-key' | 'anonymous'; userId?: string; username?: string; adminKey?: true };
  operation: { method: string; route: string | null; handler: string | null; path: string };
  params: { path: Record<string, unknown>; query: Record<string, unknown>; body: unknown };
  status: number | null;
  outcome: 'success' | 'error' | 'aborted';
  errorCode?: string;
  durationMs: number;
};

/**
 * Destino de logs en memoria para los e2e: se inyecta con
 * `.overrideProvider(LOG_DESTINATION).useValue(capture.stream)` (18 research #11).
 */
export function createLogCapture() {
  let buffer = '';
  const raw: string[] = [];

  const stream = new Writable({
    write(chunk: Buffer | string, _encoding, callback) {
      buffer += chunk.toString();
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        raw.push(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
      }
      callback();
    },
  });

  const entries = (): LogLine[] =>
    raw.flatMap((line) => {
      try {
        return [JSON.parse(line) as LogLine];
      } catch {
        return [];
      }
    });

  const auditEntries = (): AuditLine[] => entries().filter((e): e is AuditLine => e.msg === 'audit');

  return {
    stream,
    /** Texto crudo de todas las líneas escritas. */
    lines: (): string[] => [...raw, ...(buffer ? [buffer] : [])],
    entries,
    auditEntries,
    byCorrelationId: (id: string): LogLine[] => entries().filter((e) => e.correlationId === id),
    clear: (): void => {
      raw.length = 0;
      buffer = '';
    },
    /**
     * La entrada se escribe en el `finish` de la respuesta, que puede llegar después de que
     * supertest ya devolvió: espera hasta que aparezca una que cumpla el predicado.
     */
    async waitForAudit(predicate: (entry: AuditLine) => boolean, timeoutMs = 2000): Promise<AuditLine> {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const found = auditEntries().find(predicate);
        if (found) return found;
        if (Date.now() > deadline) {
          throw new Error(`No apareció la entrada de auditoría esperada en ${timeoutMs} ms`);
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
  };
}

export type LogCapture = ReturnType<typeof createLogCapture>;
