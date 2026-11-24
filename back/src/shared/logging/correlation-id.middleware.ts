import { randomUUID } from 'node:crypto';
import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import pinoHttp, { type HttpLogger } from 'pino-http';
import { CorrelationIdStore } from './correlation-id.store';
import { CORRELATION_ID_HEADER, PinoLoggerService } from './pino-logger.service';

/**
 * Un correlation id que manda el cliente se acepta solo si es corto y sin caracteres raros:
 * termina en todos los logs del pedido, así que uno enorme o con saltos de línea los ensuciaría
 * (18-auditoria-web-services, FR-012, research #2).
 */
const VALID_CORRELATION_ID = /^[A-Za-z0-9._-]{1,128}$/;

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  private readonly httpLogger: HttpLogger<Request, Response>;

  constructor(private readonly logger: PinoLoggerService) {
    this.httpLogger = pinoHttp<Request, Response>({
      logger: this.logger.pino,
      // La entrada `audit` (AuditMiddleware) es el registro por pedido. El log de acceso de
      // pino-http escribía los encabezados completos, incluidos el JWT y la clave (18 FR-011).
      autoLogging: false,
      genReqId: (req, res) => {
        const incoming = req.headers[CORRELATION_ID_HEADER];
        const id = typeof incoming === 'string' && VALID_CORRELATION_ID.test(incoming) ? incoming : randomUUID();
        res.setHeader(CORRELATION_ID_HEADER, id);
        return id;
      },
    });
  }

  use(req: Request, res: Response, next: NextFunction): void {
    this.httpLogger(req, res, () => {
      CorrelationIdStore.run(String((req as unknown as { id: string }).id), () => next());
    });
  }
}
