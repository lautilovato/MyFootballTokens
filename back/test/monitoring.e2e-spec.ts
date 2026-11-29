import { randomUUID } from 'node:crypto';
import { jest } from '@jest/globals';
import { ConflictException, Controller, Get, INestApplication, Param, UseFilters, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { EntityManager } from '@mikro-orm/postgresql';
import type { Keyv } from 'keyv';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { MonitoringRepository } from '../src/modules/monitoring/monitoring.repository';
import { RankingService } from '../src/modules/ranking/ranking.service';
import { ValuationStrategyService } from '../src/modules/valuation-strategy/valuation-strategy.service';
import { APP_CACHE_KEYV, AppCache } from '../src/shared/cache/app-cache.service';
import { ApiErrorFilter } from '../src/shared/http/api-error.filter';
import { LOG_DESTINATION } from '../src/shared/logging/pino-logger.service';
import { createLogCapture } from './support/log-capture';
import { ADMIN_KEY_HEADER, cleanAll, registerUser, resetCaches, seedPlayers } from './support/packs-fixtures';
import { seedQuote } from './support/quote-fixtures';

jest.setTimeout(240_000);

/** Endpoints de prueba: existen solo en este test, para errores con código y tráfico sin base. */
@Controller('metrics-probe')
class MetricsProbeController {
  @Get('items/:id')
  item(@Param('id') id: string): { id: string } {
    return { id };
  }

  @Get('conflict')
  @UseFilters(ApiErrorFilter)
  conflict(): never {
    throw new ConflictException({ code: 'INSUFFICIENT_CREDITS', message: 'sin créditos (prueba)' });
  }

  @Get('boom')
  @UseFilters(ApiErrorFilter)
  boom(): never {
    throw new Error('falla de prueba');
  }
}

/** Las sondas y `/metrics`, sin confundirlas con `/metrics-probe` de este test. */
const MONITORING_PATH = /^\/(health(\/|$)|metrics$)/;

/** Una línea de serie del formato de Prometheus: `nombre{etiquetas} valor`. */
type Series = { name: string; labels: Record<string, string>; value: number };

function parseMetrics(text: string): Series[] {
  return text.split('\n').flatMap((line) => {
    const match = /^([a-zA-Z_:][\w:]*)(?:\{(.*)\})? (\S+)$/.exec(line);
    if (!match) return [];
    const labels = Object.fromEntries([...(match[2] ?? '').matchAll(/(\w+)="((?:[^"\\]|\\.)*)"/g)].map((m) => [m[1], m[2]]));
    return [{ name: match[1], labels, value: Number(match[3]) }];
  });
}

/** 19-monitoreo-actuator-prometheus: sondas de salud y métricas Prometheus. */
describe('Monitoreo (e2e)', () => {
  const capture = createLogCapture();
  const adminKey = process.env.ADMIN_API_KEY ?? '';
  let app: INestApplication;
  let em: EntityManager;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [MetricsProbeController],
    })
      .overrideProvider(LOG_DESTINATION)
      .useValue(capture.stream)
      .compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.init();
    em = app.get(EntityManager);
    await cleanAll(em);
  });

  beforeEach(() => capture.clear());
  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await cleanAll(em);
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  const scrape = async (): Promise<Series[]> => {
    const res = await http().get('/metrics').set(ADMIN_KEY_HEADER, adminKey).expect(200);
    return parseMetrics(res.text);
  };

  /** Suma de las series de una métrica que cumplen las etiquetas dadas. */
  const sum = (series: Series[], name: string, labels: Record<string, string> = {}): number =>
    series
      .filter((s) => s.name === name && Object.entries(labels).every(([k, v]) => s.labels[k] === v))
      .reduce((total, s) => total + s.value, 0);

  /** Espera a que se escriba la entrada de auditoría de un pedido de barrera (los `finish` ya corrieron). */
  const barrier = async (): Promise<void> => {
    const res = await http().get('/metrics-probe/items/barrera').expect(200);
    const id = res.headers['x-correlation-id'] as string;
    await capture.waitForAudit((e) => e.correlationId === id);
  };

  describe('US1 — salud', () => {
    it('todo en pie: up, cada dependencia up con su duración', async () => {
      const { body } = await http().get('/health/ready').expect(200);
      expect(body).toEqual({
        status: 'up',
        timestamp: expect.any(String),
        checks: [
          { name: 'database', critical: true, status: 'up', durationMs: expect.any(Number) },
          { name: 'cache', critical: false, status: 'up', durationMs: expect.any(Number) },
        ],
      });
    });

    it('caché caída y base en pie: 200 degraded', async () => {
      jest.spyOn(app.get(AppCache), 'ping').mockRejectedValue(new Error('The client is closed'));
      const { body } = await http().get('/health/ready').expect(200);
      expect(body.status).toBe('degraded');
      expect(body.checks).toEqual([
        expect.objectContaining({ name: 'database', status: 'up' }),
        { name: 'cache', critical: false, status: 'down', durationMs: expect.any(Number), reason: 'unreachable' },
      ]);
    });

    it('base caída: 503 down, sea cual sea la caché', async () => {
      const error = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5433'), { code: 'ECONNREFUSED' });
      jest.spyOn(app.get(MonitoringRepository), 'pingDatabase').mockRejectedValue(error);
      jest.spyOn(app.get(AppCache), 'ping').mockRejectedValue(new Error('The client is closed'));
      const { body } = await http().get('/health/ready').expect(503);
      expect(body.status).toBe('down');
      expect(body.checks[0]).toEqual({
        name: 'database',
        critical: true,
        status: 'down',
        durationMs: expect.any(Number),
        reason: 'unreachable',
      });
      // Sin hosts, puertos ni mensajes del driver (FR-007).
      expect(JSON.stringify(body)).not.toMatch(/127\.0\.0\.1|5433|ECONNREFUSED|closed/);
    });

    it('base colgada: responde 503 con timeout en menos de 2 s (FR-005, SC-002)', async () => {
      jest.spyOn(app.get(MonitoringRepository), 'pingDatabase').mockImplementation(() => new Promise(() => undefined));
      jest.spyOn(app.get(AppCache), 'ping').mockImplementation(() => new Promise(() => undefined));
      const start = Date.now();
      const { body } = await http().get('/health/ready').expect(503);
      expect(Date.now() - start).toBeLessThan(2000);
      expect(body.checks.map((c: { reason?: string }) => c.reason)).toEqual(['timeout', 'timeout']);
    });

    it('la sonda de vida responde 200 sin consultar dependencias', async () => {
      const ping = jest.spyOn(app.get(MonitoringRepository), 'pingDatabase').mockRejectedValue(new Error('caída'));
      const { body } = await http().get('/health/live').expect(200);
      expect(body).toEqual({ status: 'up', timestamp: expect.any(String) });
      expect(ping).not.toHaveBeenCalled();
    });

    it('GET /health responde lo mismo que /health/ready', async () => {
      jest.spyOn(app.get(AppCache), 'ping').mockRejectedValue(new Error('The client is closed'));
      const ready = await http().get('/health/ready').expect(200);
      const health = await http().get('/health').expect(200);
      expect({ ...health.body, timestamp: 0 }).toEqual({
        ...ready.body,
        timestamp: 0,
        checks: ready.body.checks.map((c: Record<string, unknown>) => ({ ...c, durationMs: expect.any(Number) })),
      });
    });

    it('las sondas no se auditan (FR-016)', async () => {
      await http().get('/health/live').expect(200);
      await http().get('/health/ready').expect(200);
      await http().get('/health').expect(200);
      await barrier();
      expect(capture.auditEntries().filter((e) => MONITORING_PATH.test(e.operation.path))).toEqual([]);
    });
  });

  describe('US2 — métricas HTTP', () => {
    it('/metrics sin clave o con una incorrecta: 401 con el formato de error y sin métricas', async () => {
      const missing = await http().get('/metrics').expect(401);
      expect(missing.body).toEqual({ code: 'UNAUTHENTICATED', message: expect.any(String), correlationId: expect.any(String) });
      const wrong = await http().get('/metrics').set(ADMIN_KEY_HEADER, 'incorrecta').expect(401);
      expect(wrong.text).not.toContain('player_market_');
    });

    it('con clave: 200 en el formato de exposición de Prometheus, con métricas del proceso', async () => {
      const res = await http().get('/metrics').set(ADMIN_KEY_HEADER, adminKey).expect(200);
      expect(res.headers['content-type']).toMatch(/^text\/plain;/);
      expect(res.headers['content-type']).toContain('version=0.0.4');
      expect(res.text).toContain('# TYPE player_market_http_request_duration_seconds histogram');
      expect(res.text).toContain('player_market_process_cpu_seconds_total');
      expect(res.text).toContain('player_market_nodejs_eventloop_lag_seconds');
    });

    it('N pedidos a /players/:id con ids distintos: una sola serie con N pedidos e histograma', async () => {
      const { token } = await registerUser(app, 'metricas@e2e.test');
      const before = await scrape();
      const n = 5;
      for (let i = 0; i < n; i++) {
        await http().get(`/players/${randomUUID()}`).set('Authorization', `Bearer ${token}`).expect(404);
      }
      await barrier();
      const after = await scrape();

      const labels = { method: 'GET', route: '/players/:id', status_code: '404' };
      expect(sum(after, 'player_market_http_requests_total', labels) - sum(before, 'player_market_http_requests_total', labels)).toBe(n);
      const routes = new Set(after.filter((s) => s.name === 'player_market_http_requests_total').map((s) => s.labels.route));
      expect([...routes].some((r) => /[0-9a-f]{8}-/.test(r))).toBe(false);
      const count = { method: 'GET', route: '/players/:id' };
      expect(
        sum(after, 'player_market_http_request_duration_seconds_count', count) -
          sum(before, 'player_market_http_request_duration_seconds_count', count),
      ).toBe(n);
      // Resolución de pocos milisegundos (FR-009, US2 escenario 3).
      expect(after.some((s) => s.name === 'player_market_http_request_duration_seconds_bucket' && s.labels.le === '0.001')).toBe(true);
    });

    it('4xx y 5xx: separados por código y con el código de error del dominio', async () => {
      await http().get('/metrics-probe/conflict').expect(409);
      await http().get('/metrics-probe/boom').expect(500);
      await barrier();
      const series = await scrape();
      expect(
        sum(series, 'player_market_http_errors_total', {
          route: '/metrics-probe/conflict',
          status_code: '409',
          error_code: 'INSUFFICIENT_CREDITS',
        }),
      ).toBeGreaterThanOrEqual(1);
      expect(
        sum(series, 'player_market_http_errors_total', {
          route: '/metrics-probe/boom',
          status_code: '500',
          error_code: 'INTERNAL_ERROR',
        }),
      ).toBeGreaterThanOrEqual(1);
    });

    it('rutas inexistentes: una única serie unmatched', async () => {
      await http().get(`/no-existe/${randomUUID()}`).expect(404);
      await http().get(`/otra/ruta/${randomUUID()}`).expect(404);
      await barrier();
      const series = await scrape();
      const unmatched = series.filter((s) => s.name === 'player_market_http_requests_total' && s.labels.route === 'unmatched');
      expect(unmatched.map((s) => s.labels)).toEqual([{ method: 'GET', route: 'unmatched', status_code: '404' }]);
      expect(series.some((s) => s.labels.route?.startsWith('/no-existe'))).toBe(false);
    });

    it('las sondas y /metrics no aparecen en las métricas ni en la auditoría (FR-016)', async () => {
      await http().get('/health/ready').expect(200);
      await http().get('/metrics').expect(401);
      await scrape();
      await barrier();
      const series = await scrape();
      const routes = series.filter((s) => s.name.startsWith('player_market_http_')).map((s) => s.labels.route);
      expect(routes.filter((r) => r?.startsWith('/health') || r === '/metrics')).toEqual([]);
      expect(capture.auditEntries().filter((e) => MONITORING_PATH.test(e.operation.path))).toEqual([]);
    });

    it('SC-005: 10.000 pedidos a ids y caminos distintos no agregan series', async () => {
      await http().get('/metrics-probe/items/calentar').expect(200);
      await http().get('/inexistente').expect(404);
      await barrier();
      const countSeries = (series: Series[]) => series.filter((s) => s.name === 'player_market_http_requests_total').length;
      const before = countSeries(await scrape());

      // Un solo puerto para todos los pedidos: sin esto supertest abre uno por pedido y Windows
      // corta conexiones con cientos a la vez.
      const server = app.getHttpServer();
      if (!server.listening) await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as { port: number };
      const base = `http://127.0.0.1:${port}`;
      for (let batch = 0; batch < 200; batch++) {
        await Promise.all(
          Array.from({ length: 50 }, (_, i) => {
            const k = batch * 50 + i;
            return k % 2 === 0
              ? request(base).get(`/metrics-probe/items/${k}`).expect(200)
              : request(base).get(`/inexistente/${k}`).expect(404);
          }),
        );
      }
      await barrier();
      expect(countSeries(await scrape())).toBe(before);
    });
  });

  describe('US3 — caché y dependencias', () => {
    async function seedRanking(): Promise<void> {
      await cleanAll(em);
      const ids = await seedPlayers(em, [{ name: 'Metrica Uno', reputation: null, price: 0 }]);
      await resetCaches(app);
      await app.get(ValuationStrategyService).activate('performance');
      await seedQuote(em, ids.get('Metrica Uno')!, { price: 500, strategyKey: 'performance', calculatedAt: new Date() });
      // La corrida se siembra sin pasar por QuotesService: se borra el ranking vigente que dejó la
      // activación, como haría el aviso de una corrida real (20-ranking-alta-frecuencia).
      await app.get(RankingService).invalidateCurrent();
    }

    const rankingReads = (series: Series[], result: string) =>
      sum(series, 'player_market_cache_reads_total', { area: 'ranking', result });

    // Desde la spec 20 un pedido del ranking hace dos lecturas: el ranking vigente y las entradas.
    it('ranking: un fallo y luego un acierto en el área ranking', async () => {
      await seedRanking();
      const { token } = await registerUser(app, 'cache-metricas@e2e.test');
      const before = await scrape();
      await http().get('/ranking/players').set('Authorization', `Bearer ${token}`).expect(200);
      await http().get('/ranking/players').set('Authorization', `Bearer ${token}`).expect(200);
      const after = await scrape();
      expect(rankingReads(after, 'miss') - rankingReads(before, 'miss')).toBe(2);
      expect(rankingReads(after, 'hit') - rankingReads(before, 'hit')).toBe(2);
    });

    it('Redis sin responder: cuenta un error y el pedido responde 200 desde la base', async () => {
      await seedRanking();
      const { token } = await registerUser(app, 'cache-error@e2e.test');
      const keyv = app.get<Keyv>(APP_CACHE_KEYV);
      jest.spyOn(keyv, 'get').mockRejectedValue(new Error('The client is closed') as never);
      const before = await scrape();
      const { body } = await http().get('/ranking/players').set('Authorization', `Bearer ${token}`).expect(200);
      expect(body.data).toHaveLength(1);
      const after = await scrape();
      expect(rankingReads(after, 'error') - rankingReads(before, 'error')).toBe(2);
    });

    it('el estado de las dependencias como métrica', async () => {
      jest.spyOn(app.get(AppCache), 'ping').mockRejectedValue(new Error('The client is closed'));
      await http().get('/health/ready').expect(200);
      let series = await scrape();
      expect(sum(series, 'player_market_dependency_up', { dependency: 'cache' })).toBe(0);
      expect(sum(series, 'player_market_dependency_up', { dependency: 'database' })).toBe(1);

      jest.restoreAllMocks();
      await http().get('/health/ready').expect(200);
      series = await scrape();
      expect(sum(series, 'player_market_dependency_up', { dependency: 'cache' })).toBe(1);
    });
  });
});
