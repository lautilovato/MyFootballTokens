import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import pino from 'pino';
import { AuditContextGuard } from './audit-context.guard';
import { AuditMiddleware } from './audit.middleware';
import { CorrelationIdMiddleware } from './correlation-id.middleware';
import { LOG_DESTINATION, PinoLoggerService } from './pino-logger.service';

@Global()
@Module({
  providers: [
    // stdout síncrono, igual que el destino por defecto de pino; reemplazable en los e2e.
    { provide: LOG_DESTINATION, useFactory: () => pino.destination({ dest: 1, sync: true }) },
    PinoLoggerService,
    // 18-auditoria-web-services: anota la operación antes de los guards de ruta (research #1).
    { provide: APP_GUARD, useClass: AuditContextGuard },
  ],
  exports: [PinoLoggerService],
})
export class LoggingModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // En este orden: la auditoría lee el correlation id que genera el primero.
    consumer.apply(CorrelationIdMiddleware, AuditMiddleware).forRoutes('*');
  }
}
