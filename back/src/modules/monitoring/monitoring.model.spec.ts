import { jest } from '@jest/globals';
import {
  type DependencyCheck,
  aggregate,
  buildHealthReport,
  healthCheckTimeoutMs,
  httpStatusOf,
  reasonOf,
  toDependencyCheck,
  withTimeout,
} from './monitoring.model';

/** Salud del servicio: agregación, topes y motivos (19 FR-002 a FR-007, data-model §3). */
describe('monitoring.model', () => {
  const db = (status: 'up' | 'down'): DependencyCheck => ({ name: 'database', critical: true, status, durationMs: 1 });
  const cache = (status: 'up' | 'down'): DependencyCheck => ({ name: 'cache', critical: false, status, durationMs: 1 });

  describe('aggregate', () => {
    it.each([
      ['up', 'up', 'up'],
      ['up', 'down', 'degraded'],
      ['down', 'up', 'down'],
      ['down', 'down', 'down'],
    ] as const)('base %s + caché %s → %s', (d, c, expected) => {
      expect(aggregate([db(d), cache(c)])).toBe(expected);
    });

    it('solo down responde 503', () => {
      expect(httpStatusOf('up')).toBe(200);
      expect(httpStatusOf('degraded')).toBe(200);
      expect(httpStatusOf('down')).toBe(503);
    });
  });

  describe('withTimeout', () => {
    afterEach(() => jest.useRealTimers());

    it('informa ok y la duración cuando la verificación resuelve', async () => {
      const outcome = await withTimeout(async () => 'PONG', 1000);
      expect(outcome).toEqual({ ok: true, durationMs: expect.any(Number) });
    });

    it('informa el motivo cuando la verificación rechaza, sin lanzar', async () => {
      const error = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5433'), { code: 'ECONNREFUSED' });
      await expect(withTimeout(() => Promise.reject(error), 1000)).resolves.toMatchObject({
        ok: false,
        reason: 'unreachable',
      });
    });

    it('vence con timeout aunque la verificación nunca termine', async () => {
      jest.useFakeTimers();
      const pending = withTimeout(() => new Promise(() => undefined), 1000);
      await jest.advanceTimersByTimeAsync(1000);
      await expect(pending).resolves.toMatchObject({ ok: false, reason: 'timeout' });
    });

    it('una verificación que lanza en forma síncrona también se informa', async () => {
      const outcome = await withTimeout(() => {
        throw new Error('boom');
      }, 1000);
      expect(outcome).toMatchObject({ ok: false, reason: 'error' });
    });
  });

  describe('reasonOf', () => {
    it.each(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'EHOSTUNREACH'])('%s → unreachable', (code) => {
      expect(reasonOf(Object.assign(new Error('x'), { code }))).toBe('unreachable');
    });

    it('cliente de Redis cerrado o sin conexión → unreachable', () => {
      expect(reasonOf(new Error('The client is closed'))).toBe('unreachable');
      // Con `disableOfflineQueue`, un comando mientras el cliente reconecta (Redis detenido).
      expect(reasonOf(new Error('The client is offline'))).toBe('unreachable');
      expect(reasonOf(new Error('Connection timeout'))).toBe('unreachable');
      expect(reasonOf(new Error('Redis client is not connected or has failed to connect.'))).toBe('unreachable');
    });

    it('causa de conexión envuelta → unreachable', () => {
      expect(reasonOf(new Error('query failed', { cause: Object.assign(new Error('x'), { code: 'ECONNRESET' }) }))).toBe(
        'unreachable',
      );
    });

    it('cualquier otro error → error', () => {
      expect(reasonOf(new Error('syntax error at or near "selec"'))).toBe('error');
      expect(reasonOf(undefined)).toBe('error');
    });
  });

  describe('toDependencyCheck y buildHealthReport', () => {
    it('una caída no lleva el mensaje del driver, solo el motivo genérico (FR-007)', () => {
      const check = toDependencyCheck({ name: 'database', critical: true }, { ok: false, reason: 'timeout', durationMs: 1000.4 });
      expect(check).toEqual({ name: 'database', critical: true, status: 'down', durationMs: 1000.4, reason: 'timeout' });
    });

    it('un check arriba no lleva motivo', () => {
      expect(toDependencyCheck({ name: 'cache', critical: false }, { ok: true, durationMs: 0.5 })).toEqual({
        name: 'cache',
        critical: false,
        status: 'up',
        durationMs: 0.5,
      });
    });

    it('arma el reporte con el estado agregado y la hora', () => {
      const report = buildHealthReport([db('up'), cache('down')], new Date('2026-11-25T18:00:00.000Z'));
      expect(report).toEqual({ status: 'degraded', timestamp: '2026-11-25T18:00:00.000Z', checks: [db('up'), cache('down')] });
    });
  });

  it('HEALTH_CHECK_TIMEOUT_MS inválido o ausente usa 1000 ms', () => {
    expect(healthCheckTimeoutMs(undefined)).toBe(1000);
    expect(healthCheckTimeoutMs('abc')).toBe(1000);
    expect(healthCheckTimeoutMs('0')).toBe(1000);
    expect(healthCheckTimeoutMs('250')).toBe(250);
  });
});
