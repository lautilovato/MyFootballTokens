import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { getAuditContext } from './audit-context';
import { SKIP_HTTP_METRICS_KEY } from '../metrics/skip-http-metrics.decorator';
import { SKIP_AUDIT_KEY } from './skip-audit.decorator';

/**
 * Guard global (APP_GUARD) que no autoriza nada: siempre deja pasar y solo anota en el contexto
 * de auditoría lo que únicamente Nest conoce (18 research #1).
 *
 * Los guards globales corren antes que los de controller y de ruta, así que la operación queda
 * anotada aunque `JwtAuthGuard`, `ApiKeyGuard`, `AdminGuard` o `ThrottlerGuard` rechacen el pedido
 * después. Un interceptor no serviría: no corre cuando un guard rechaza.
 */
@Injectable()
export class AuditContextGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    this.annotate(context);
    return true;
  }

  private annotate(context: ExecutionContext): void {
    if (context.getType() !== 'http') return;
    try {
      const http = context.switchToHttp();
      const audit = getAuditContext(http.getResponse<Response>());
      if (!audit) return;

      const request = http.getRequest<Request>();
      const targets = [context.getHandler(), context.getClass()];
      audit.skip = Boolean(this.reflector.getAllAndOverride<string | undefined>(SKIP_AUDIT_KEY, targets));
      // Las métricas HTTP (spec 19) leen este mismo contexto; su exclusión es una decisión aparte.
      audit.skipMetrics = Boolean(this.reflector.getAllAndOverride<string | undefined>(SKIP_HTTP_METRICS_KEY, targets));
      audit.route = typeof request.route?.path === 'string' ? request.route.path : null;
      audit.handler = `${context.getClass().name}.${context.getHandler().name}`;
      audit.pathParams = { ...request.params };
    } catch {
      // Auditar nunca hace fallar un pedido (FR-014).
    }
  }
}
