import { randomUUID } from 'node:crypto';
import { jest } from '@jest/globals';
import { Body, Controller, Get, INestApplication, Post, UseFilters, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test, TestingModule } from '@nestjs/testing';
import { EntityManager } from '@mikro-orm/postgresql';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ApiErrorFilter } from '../src/shared/http/api-error.filter';
import { LOG_DESTINATION } from '../src/shared/logging/pino-logger.service';
import { SkipAudit } from '../src/shared/logging/skip-audit.decorator';
import { type AuditLine, createLogCapture } from './support/log-capture';
import { ADMIN_KEY_HEADER, PASSWORD, cleanAll, registerUser } from './support/packs-fixtures';

jest.setTimeout(180_000);

/**
 * Endpoints de prueba: existen solo en este test y no se tocan en `src/` para auditarlos (SC-005).
 */
@Controller('audit-probe')
class AuditProbeController {
  @Get('ping')
  ping(): { ok: true } {
    return { ok: true };
  }

  @Get('skipped')
  @SkipAudit('endpoint de prueba excluido a propósito')
  skipped(): { ok: true } {
    return { ok: true };
  }

  @Post('echo')
  echo(@Body() body: unknown): { received: boolean } {
    return { received: body !== undefined };
  }

  @Get('boom')
  @UseFilters(ApiErrorFilter)
  boom(): never {
    throw new Error('falla de prueba');
  }

  @Get('slow')
  async slow(): Promise<{ ok: true }> {
    await new Promise((resolve) => setTimeout(resolve, 500));
    return { ok: true };
  }
}

/** 18-auditoria-web-services: una entrada `audit` por pedido, redactada, también en los rechazos. */
describe('Auditoría de web-services (e2e)', () => {
  const capture = createLogCapture();
  let app: INestApplication;
  let em: EntityManager;
  const adminKey = process.env.ADMIN_API_KEY ?? '';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [AuditProbeController],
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

  afterAll(async () => {
    await cleanAll(em);
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  /** Espera la entrada del pedido que respondió con ese correlation id. */
  const auditOf = (res: request.Response): Promise<AuditLine> => {
    const id = res.headers['x-correlation-id'] as string;
    return capture.waitForAudit((e) => e.correlationId === id);
  };

  /** Un pedido auditado de barrera: cuando aparece su entrada, los `finish` anteriores ya corrieron. */
  const barrierAudit = async (): Promise<void> => {
    await auditOf(await http().get('/audit-probe/ping').expect(200));
  };

  describe('US1 — cada invocación queda auditada', () => {
    it('pedido anónimo a un endpoint público', async () => {
      const res = await http().get('/').expect(200);
      const entry = await auditOf(res);

      expect(entry).toMatchObject({
        msg: 'audit',
        event: 'audit',
        context: 'Audit',
        level: 30,
        actor: { type: 'anonymous' },
        operation: { method: 'GET', route: '/', handler: 'AppController.getHello', path: '/' },
        params: { path: {}, query: {}, body: null },
        status: 200,
        outcome: 'success',
      });
      expect(new Date(entry.timestamp).toISOString()).toBe(entry.timestamp);
      expect(entry.durationMs).toBeGreaterThanOrEqual(0);
    });

    it('pedido con sesión: autor, plantilla de ruta, handler y query', async () => {
      const { token, userId } = await registerUser(app, 'auditsesion@example.com');
      capture.clear();

      const res = await http().get('/players?position=FW').set('Authorization', `Bearer ${token}`).expect(200);
      const entry = await auditOf(res);

      expect(entry).toMatchObject({
        actor: { type: 'user', userId, username: 'auditsesion' },
        operation: { method: 'GET', route: '/players', handler: 'PlayerController.findAll', path: '/players' },
        params: { path: {}, query: { position: 'FW' }, body: null },
        status: 200,
        outcome: 'success',
      });
      expect(entry.durationMs).toBeGreaterThan(0);
    });

    it('parámetros de ruta con la plantilla', async () => {
      const { token } = await registerUser(app, 'auditruta@example.com');
      const id = randomUUID();

      const res = await http().get(`/players/${id}`).set('Authorization', `Bearer ${token}`);
      const entry = await auditOf(res);

      expect(entry.operation).toEqual({ method: 'GET', route: '/players/:id', handler: 'PlayerController.findOne', path: `/players/${id}` });
      expect(entry.params.path).toEqual({ id });
    });

    it('pedido con clave administrativa: autor y cuerpo', async () => {
      const id = randomUUID();
      const res = await http().put(`/quotes/reputation/${id}`).set(ADMIN_KEY_HEADER, adminKey).send({ worldReputation: 50 });
      const entry = await auditOf(res);

      expect(entry.actor).toEqual({ type: 'admin-key' });
      expect(entry.operation).toMatchObject({ route: '/quotes/reputation/:playerId', handler: 'QuotesController.setReputation' });
      expect(entry.params).toEqual({ path: { playerId: id }, query: {}, body: { worldReputation: 50 } });
      expect(entry.status).toBe(res.status);
    });

    it('una sola entrada por pedido, con el correlation id de la respuesta', async () => {
      const responses = await Promise.all([http().get('/'), http().get('/'), http().get('/audit-probe/ping')]);
      for (const res of responses) await auditOf(res);

      for (const res of responses) {
        const id = res.headers['x-correlation-id'] as string;
        expect(capture.auditEntries().filter((e) => e.correlationId === id)).toHaveLength(1);
      }
    });

    it('respeta el correlation id que manda el cliente', async () => {
      const res = await http().get('/').set('x-correlation-id', 'mi-id-123').expect(200);
      expect(res.headers['x-correlation-id']).toBe('mi-id-123');
      expect((await auditOf(res)).correlationId).toBe('mi-id-123');
    });

    it('un endpoint nuevo queda auditado sin cambios en su código (SC-005)', async () => {
      const res = await http().get('/audit-probe/ping').expect(200);
      expect((await auditOf(res)).operation).toMatchObject({ route: '/audit-probe/ping', handler: 'AuditProbeController.ping' });
    });

    it('un handler con @SkipAudit no deja entrada', async () => {
      const res = await http().get('/audit-probe/skipped').expect(200);
      await http().get('/audit-probe/ping').then(auditOf); // barrera: lo anterior ya terminó de escribirse
      const id = res.headers['x-correlation-id'] as string;
      expect(capture.auditEntries().filter((e) => e.correlationId === id)).toHaveLength(0);
    });
  });

  describe('US2 — los logs nunca exponen credenciales', () => {
    const email = 'auditcred@example.com';

    it('registro y login: contraseña redactada y email enmascarado', async () => {
      const register = await http().post('/auth/register').send({ email, username: 'auditcred', password: PASSWORD }).expect(201);
      const login = await http().post('/auth/login').send({ email, password: PASSWORD }).expect(200);

      for (const res of [register, login]) {
        const entry = await auditOf(res);
        expect(entry.actor).toEqual({ type: 'anonymous' });
        expect(entry.params.body).toMatchObject({ email: 'a***@example.com', password: '[REDACTED]' });
      }
    });

    it('ni la contraseña, ni el token, ni la clave aparecen en ninguna línea de log', async () => {
      const login = await http().post('/auth/login').send({ email, password: PASSWORD }).expect(200);
      const jwt = login.body.accessToken as string;
      const players = await http().get('/players').set('Authorization', `Bearer ${jwt}`).expect(200);
      const admin = await http().put(`/quotes/reputation/${randomUUID()}`).set(ADMIN_KEY_HEADER, adminKey).send({ worldReputation: 10 });
      for (const res of [login, players, admin]) await auditOf(res);

      expect(adminKey.length).toBeGreaterThan(0);
      const text = capture.lines().join('\n');
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain(jwt);
      expect(text).not.toContain(adminKey);
    });

    it('redacta secretos anidados sin tocar identificadores', async () => {
      const res = await http()
        .post('/audit-probe/echo')
        .send({ nested: { apiKey: 'k-123', password: 'p-123', resetToken: 'r-123' }, tokenId: 't-1', key: 'estrategia' })
        .expect(201);
      const entry = await auditOf(res);

      expect(entry.params.body).toEqual({
        nested: { apiKey: '[REDACTED]', password: '[REDACTED]', resetToken: '[REDACTED]' },
        tokenId: 't-1',
        key: 'estrategia',
      });
    });

    it('un correlation id entrante inválido se reemplaza por uno nuevo', async () => {
      const enorme = 'x'.repeat(500);
      const res = await http().get('/').set('x-correlation-id', enorme).expect(200);
      const id = res.headers['x-correlation-id'] as string;

      expect(id).toMatch(/^[0-9a-f-]{36}$/);
      expect((await auditOf(res)).correlationId).toBe(id);
      expect(capture.lines().join('\n')).not.toContain(enorme);
    });
  });

  describe('US3 — también se auditan los pedidos rechazados', () => {
    it('sin sesión a un endpoint protegido: 401 con la operación intentada', async () => {
      const res = await http().get('/players').expect(401);
      expect(await auditOf(res)).toMatchObject({
        actor: { type: 'anonymous' },
        operation: { route: '/players', handler: 'PlayerController.findAll' },
        status: 401,
        outcome: 'error',
      });
    });

    it('con sesión vencida: anónimo y 401', async () => {
      // JwtService propio: el del módulo trae un expiresIn por defecto que choca con `exp`.
      const vencido = await new JwtService({ secret: process.env.JWT_SECRET }).signAsync({
        sub: randomUUID(),
        username: 'vencido',
        exp: Math.floor(Date.now() / 1000) - 60,
      });
      const res = await http().get('/players').set('Authorization', `Bearer ${vencido}`).expect(401);
      expect(await auditOf(res)).toMatchObject({ actor: { type: 'anonymous' }, status: 401 });
      expect(capture.lines().join('\n')).not.toContain(vencido);
    });

    it('con clave administrativa incorrecta: anónimo y 401, sin la clave en el log', async () => {
      const res = await http()
        .put(`/quotes/reputation/${randomUUID()}`)
        .set(ADMIN_KEY_HEADER, 'clave-equivocada-123')
        .send({ worldReputation: 1 })
        .expect(401);
      expect(await auditOf(res)).toMatchObject({ actor: { type: 'anonymous' }, status: 401, operation: { route: '/quotes/reputation/:playerId' } });
      expect(capture.lines().join('\n')).not.toContain('clave-equivocada-123');
    });

    it('el código de error de ApiErrorFilter queda en la entrada', async () => {
      const res = await http().get('/inventory').expect(401);
      expect(await auditOf(res)).toMatchObject({ status: 401, errorCode: 'UNAUTHENTICATED' });
    });

    it('cuerpo inválido: 422 con lo recibido', async () => {
      const { token } = await registerUser(app, 'auditinvalido@example.com');
      const res = await http().post('/market/listings').set('Authorization', `Bearer ${token}`).send({ tokenId: 'no-es-uuid', extra: 1 }).expect(422);
      expect(await auditOf(res)).toMatchObject({
        status: 422,
        outcome: 'error',
        errorCode: 'VALIDATION_ERROR',
        params: { body: { tokenId: 'no-es-uuid', extra: 1 } },
      });
    });

    it('ruta inexistente: 404 sin operación', async () => {
      const res = await http().get('/no-existe?x=1').expect(404);
      expect(await auditOf(res)).toMatchObject({
        operation: { method: 'GET', route: null, handler: null, path: '/no-existe' },
        params: { path: {}, query: { x: '1' } },
        status: 404,
      });
    });

    it('límite de frecuencia: 429 con RATE_LIMITED', async () => {
      const { token } = await registerUser(app, 'auditlimite@example.com');
      // .env.test lo deja altísimo para el resto de los e2e; el límite se lee en cada pedido.
      const previo = process.env.MARKET_RATE_LIMIT_MAX;
      process.env.MARKET_RATE_LIMIT_MAX = '3';
      let limited: request.Response | undefined;
      try {
        for (let i = 0; i < 10 && !limited; i++) {
          const res = await http().post('/market/purchases').set('Authorization', `Bearer ${token}`).send({});
          if (res.status === 429) limited = res;
        }
      } finally {
        process.env.MARKET_RATE_LIMIT_MAX = previo;
      }
      expect(limited).toBeDefined();
      expect(await auditOf(limited!)).toMatchObject({ status: 429, errorCode: 'RATE_LIMITED', operation: { route: '/market/purchases' } });
    });

    it('error inesperado: nivel error, 500 y el mismo correlation id que el log del error', async () => {
      const res = await http().get('/audit-probe/boom').expect(500);
      const entry = await auditOf(res);
      expect(entry).toMatchObject({ level: 50, status: 500, outcome: 'error', errorCode: 'INTERNAL_ERROR' });

      const otros = capture.byCorrelationId(entry.correlationId).filter((e) => e.msg !== 'audit');
      expect(otros.some((e) => e.context === 'ApiErrorFilter' && e.level === 50)).toBe(true);
    });

    it('pedido cortado por el cliente: abortado y sin status', async () => {
      const id = randomUUID();
      await expect(http().get('/audit-probe/slow').set('x-correlation-id', id).timeout(50)).rejects.toThrow();
      const entry = await capture.waitForAudit((e) => e.correlationId === id, 3000);
      expect(entry).toMatchObject({ outcome: 'aborted', status: null, operation: { handler: 'AuditProbeController.slow' } });
    });

    it('todos los endpoints publicados dejan su entrada (SC-001)', async () => {
      const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
      // Excluidos a propósito con @SkipAudit (spec 19 FR-016): sondas y recolector de Prometheus.
      const skipped = new Set(['/health', '/health/live', '/health/ready', '/metrics']);
      for (const path of skipped) {
        const res = await http().get(path);
        const id = res.headers['x-correlation-id'] as string;
        await barrierAudit();
        expect(capture.auditEntries().filter((e) => e.correlationId === id)).toEqual([]);
      }
      const operations = Object.entries(document.paths)
        .filter(([path]) => !path.startsWith('/audit-probe') && !skipped.has(path))
        .flatMap(([path, item]) =>
          (['get', 'post', 'put', 'patch', 'delete'] as const)
            .filter((method) => item[method] !== undefined)
            .map((method) => ({ method, path })),
        );
      expect(operations.length).toBeGreaterThanOrEqual(38);

      const faltan: string[] = [];
      for (const { method, path } of operations) {
        const url = path.replace(/\{[^}]+\}/g, () => randomUUID());
        const pending = http()[method](url);
        const res = method === 'get' ? await pending : await pending.send({});
        const id = res.headers['x-correlation-id'] as string;
        const route = path.replace(/\{([^}]+)\}/g, ':$1');
        try {
          const entry = await capture.waitForAudit((e) => e.correlationId === id);
          if (entry.operation.route !== route || !entry.operation.handler || entry.status !== res.status) {
            faltan.push(`${method.toUpperCase()} ${path}: ${JSON.stringify(entry.operation)} status ${entry.status}`);
          }
          if (method !== 'get' && res.status < 400) faltan.push(`${method.toUpperCase()} ${path} respondió ${res.status} sin credenciales`);
        } catch {
          faltan.push(`${method.toUpperCase()} ${path}: sin entrada`);
        }
        expect(capture.auditEntries().filter((e) => e.correlationId === id).length).toBeLessThanOrEqual(1);
      }
      expect(faltan).toEqual([]);
    });
  });
});
