import { EventEmitter } from 'node:events';
import { jest } from '@jest/globals';
import { createAuditContext } from '../logging/audit-context';
import { HttpMetricsMiddleware } from './http-metrics.middleware';
import { MetricsService } from './metrics.service';

/** Registro de las métricas HTTP de un pedido (19 FR-009, FR-016, FR-019, SC-004). */
describe('HttpMetricsMiddleware', () => {
  function setup(options: { audit?: boolean; route?: string | null; skipMetrics?: boolean } = {}) {
    const metrics = new MetricsService();
    const middleware = new HttpMetricsMiddleware(metrics);
    const res = Object.assign(new EventEmitter(), { locals: {}, statusCode: 200, writableFinished: true });
    if (options.audit !== false) {
      const context = createAuditContext(res as never, 'corr-1');
      context.route = options.route === undefined ? '/players/:id' : options.route;
      context.skipMetrics = options.skipMetrics ?? false;
    }
    const req = { method: 'GET' };
    const next = jest.fn();
    middleware.use(req as never, res as never, next);
    return { metrics, res, next };
  }

  async function requestCount(metrics: MetricsService): Promise<number> {
    const metric = await metrics.registry.getSingleMetric('player_market_http_requests_total')!.get();
    return metric.values.reduce((sum, v) => sum + v.value, 0);
  }

  it('observa una sola vez aunque se disparen finish y close', async () => {
    const { metrics, res, next } = setup();
    expect(next).toHaveBeenCalled();
    res.emit('finish');
    res.emit('close');
    expect(await requestCount(metrics)).toBe(1);
    const text = await metrics.render();
    expect(text).toContain('player_market_http_requests_total{method="GET",route="/players/:id",status_code="200"} 1');
    expect(text).toContain('player_market_http_request_duration_seconds_count{method="GET",route="/players/:id"} 1');
  });

  it('no mide los handlers con @SkipHttpMetrics ni los pedidos sin contexto (Swagger)', async () => {
    const skipped = setup({ skipMetrics: true });
    skipped.res.emit('finish');
    expect(await requestCount(skipped.metrics)).toBe(0);

    const docs = setup({ audit: false });
    docs.res.emit('finish');
    expect(await requestCount(docs.metrics)).toBe(0);
  });

  it('si medir falla, el middleware no lanza (FR-019)', () => {
    const { metrics, res } = setup();
    jest.spyOn(metrics, 'observeHttpRequest').mockImplementation(() => {
      throw new Error('registro roto');
    });
    expect(() => res.emit('finish')).not.toThrow();
  });

  it('registrar un pedido cuesta mucho menos de 1 ms (SC-004)', () => {
    const metrics = new MetricsService();
    const middleware = new HttpMetricsMiddleware(metrics);
    const durations: number[] = [];
    for (let i = 0; i < 10_000; i++) {
      const res = Object.assign(new EventEmitter(), { locals: {}, statusCode: 200, writableFinished: true });
      createAuditContext(res as never, 'corr').route = `/route-${i % 20}/:id`;
      middleware.use({ method: 'GET' } as never, res as never, () => undefined);
      const start = process.hrtime.bigint();
      res.emit('finish');
      durations.push(Number(process.hrtime.bigint() - start) / 1e6);
    }
    durations.sort((a, b) => a - b);
    expect(durations[durations.length / 2]).toBeLessThan(0.05);
  });
});
