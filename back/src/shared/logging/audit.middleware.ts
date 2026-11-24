import { randomUUID } from 'node:crypto';
import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { buildAuditEntry } from './audit-entry';
import { createAuditContext, type AuditContext } from './audit-context';
import { sanitizeParams, summarizeBody } from './audit-redaction';
import { CorrelationIdStore } from './correlation-id.store';
import { PinoLoggerService } from './pino-logger.service';
import { isAuditExcludedPath } from './skip-audit.decorator';

/**
 * Auditoría de web-services (18-auditoria-web-services, research #1): una entrada `audit` por
 * pedido, escrita cuando la respuesta termina (`finish`) o cuando el cliente corta (`close`).
 *
 * Es un middleware y no un interceptor para ver también los pedidos que rechazan los guards, la
 * validación y el ruteo (FR-003). Lo que solo Nest conoce lo anota `AuditContextGuard`.
 * Reemplaza al log de acceso de `pino-http`, que registraba los encabezados completos.
 */
@Injectable()
export class AuditMiddleware implements NestMiddleware {
  constructor(private readonly logger: PinoLoggerService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const url = req.originalUrl ?? req.url ?? '/';
    if (isAuditExcludedPath(url)) {
      next();
      return;
    }

    // El correlation id se toma acá: en `finish` no está garantizado seguir dentro del
    // AsyncLocalStorage del pedido.
    const context = createAuditContext(res, CorrelationIdStore.getId() ?? randomUUID());
    const write = () => this.write(req, res, context, url);
    res.once('finish', write);
    res.once('close', write);
    next();
  }

  private write(req: Request, res: Response, context: AuditContext, url: string): void {
    if (context.written) return;
    context.written = true;
    if (context.skip) return;

    try {
      const params = sanitizeParams({
        path: context.pathParams,
        query: req.query,
        body: summarizeBody(req.body, req.headers?.['content-type'], headerValue(req.headers?.['content-length'])),
      });
      const { level, entry } = buildAuditEntry({
        method: req.method,
        path: url,
        context,
        user: (req as Request & { user?: { id: string; username: string } }).user,
        status: res.statusCode,
        finished: res.writableFinished,
        durationMs: Number(process.hrtime.bigint() - context.startHr) / 1e6,
        params,
      });
      this.logger.pino.child({ context: 'Audit', correlationId: context.correlationId })[level](entry, 'audit');
    } catch (error) {
      // Auditar nunca hace fallar un pedido (FR-014); la respuesta ya salió.
      try {
        this.logger.pino.warn(
          { correlationId: context.correlationId, err: error instanceof Error ? error.message : String(error) },
          'audit entry failed',
        );
      } catch {
        // Sin logger no queda dónde avisar.
      }
    }
  }
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
