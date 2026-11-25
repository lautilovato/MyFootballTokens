import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { getAuditContext } from '../logging/audit-context';
import { httpMetricLabels } from './http-metric-labels';
import { MetricsService } from './metrics.service';

/**
 * Métricas HTTP de cada pedido (19-monitoreo-actuator-prometheus, FR-009 a FR-011, research #3).
 *
 * Es un middleware y no un interceptor para contar también los pedidos que rechazan los guards,
 * la validación y el ruteo. La plantilla de ruta, el código de error y las exclusiones los lee del
 * contexto de auditoría de la spec 18 (`res.locals.audit`) cuando la respuesta termina, así el
 * orden respecto de `AuditMiddleware` no importa. Sin contexto (la documentación de Swagger, que no
 * es API) no mide.
 */
@Injectable()
export class HttpMetricsMiddleware implements NestMiddleware {
  constructor(private readonly metrics: MetricsService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const startHr = process.hrtime.bigint();
    let observed = false;
    const observe = () => {
      if (observed) return;
      observed = true;
      this.observe(req, res, startHr);
    };
    res.once('finish', observe);
    res.once('close', observe);
    next();
  }

  private observe(req: Request, res: Response, startHr: bigint): void {
    try {
      const context = getAuditContext(res);
      if (!context || context.skipMetrics) return;
      const labels = httpMetricLabels({
        method: req.method,
        route: context.route,
        status: res.statusCode,
        finished: res.writableFinished,
        errorCode: context.errorCode,
      });
      this.metrics.observeHttpRequest(labels, Number(process.hrtime.bigint() - startHr) / 1e9);
    } catch {
      // Medir nunca hace fallar un pedido (FR-019); la respuesta ya salió.
    }
  }
}
