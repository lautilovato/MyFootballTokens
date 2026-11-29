import { Inject, Injectable, LoggerService, Optional } from '@nestjs/common';
import pino, { type DestinationStream, type Logger } from 'pino';
import { CorrelationIdStore } from './correlation-id.store';

export const CORRELATION_ID_HEADER = 'x-correlation-id';

/**
 * Destino de los logs. Por defecto, stdout (`LoggingModule`); los e2e lo reemplazan con
 * `overrideProvider` por un stream en memoria para leer las entradas de auditoría (18 research #11).
 */
export const LOG_DESTINATION = Symbol('LOG_DESTINATION');

@Injectable()
export class PinoLoggerService implements LoggerService {
  readonly pino: Logger;

  constructor(@Optional() @Inject(LOG_DESTINATION) destination?: DestinationStream) {
    const options = {
      level: process.env.LOG_LEVEL ?? 'info',
      timestamp: pino.stdTimeFunctions.isoTime,
      // Sin pid ni hostname: la auditoría pide solo timestamp, usuario, operación, parámetros y duración.
      base: null,
      // Red de seguridad para cualquier log que serialice encabezados (18 FR-011, research #2).
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers["x-api-key"]',
          'headers.authorization',
          'headers["x-api-key"]',
        ],
        censor: '[REDACTED]',
      },
    };
    this.pino = destination ? pino(options, destination) : pino(options);
  }

  log(message: unknown, context?: string): void {
    this.child(context).info(this.toMessage(message));
  }

  error(message: unknown, trace?: string, context?: string): void {
    this.child(context).error({ trace }, this.toMessage(message));
  }

  warn(message: unknown, context?: string): void {
    this.child(context).warn(this.toMessage(message));
  }

  debug(message: unknown, context?: string): void {
    this.child(context).debug(this.toMessage(message));
  }

  verbose(message: unknown, context?: string): void {
    this.child(context).trace(this.toMessage(message));
  }

  /** Structured business-event log, e.g. `logger.event('PlayerService', 'players queried', { league, count }); */
  event(context: string, message: string, data: Record<string, unknown> = {}): void {
    this.child(context).info(data, message);
  }

  private child(context?: string): Logger {
    const correlationId = CorrelationIdStore.getId();
    return this.pino.child({
      ...(context ? { context } : {}),
      ...(correlationId ? { correlationId } : {}),
    });
  }

  private toMessage(message: unknown): string {
    return typeof message === 'string' ? message : JSON.stringify(message);
  }
}
