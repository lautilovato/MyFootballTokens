import { jest } from '@jest/globals';
import { createCache } from 'cache-manager';
import { Keyv } from 'keyv';
import { MetricsService } from '../metrics/metrics.service';
import { AppCache, REDIS_OPERATION_TIMEOUT_MS } from './app-cache.service';

/** `AppCache`: nunca lanza y cuenta cada lectura por área (19 research #5, FR-012). */
describe('AppCache', () => {
  function setup(keyv: Keyv = new Keyv({ throwOnErrors: true })) {
    const metrics = new MetricsService();
    const logger = { warn: jest.fn() };
    const cache = createCache({ stores: [keyv] });
    const appCache = new AppCache(cache, keyv, metrics, logger as never);
    return { appCache, cache, keyv, metrics, logger };
  }

  async function reads(metrics: MetricsService): Promise<Record<string, number>> {
    const metric = await metrics.registry.getSingleMetric('player_market_cache_reads_total')!.get();
    return Object.fromEntries(metric.values.map((v) => [`${v.labels.area}/${v.labels.result}`, v.value]));
  }

  function failingKeyv(): Keyv {
    const keyv = new Keyv({ throwOnErrors: true });
    jest.spyOn(keyv, 'get').mockRejectedValue(new Error('Redis caído') as never);
    jest.spyOn(keyv, 'set').mockRejectedValue(new Error('Redis caído') as never);
    jest.spyOn(keyv, 'delete').mockRejectedValue(new Error('Redis caído') as never);
    return keyv;
  }

  it('lee lo que escribió cache-manager: mismo Keyv, mismo namespace y serialización', async () => {
    const { appCache, cache } = setup();
    await cache.set('ranking:entries:1', { data: [1, 2] });
    expect(await appCache.get('ranking', 'ranking:entries:1')).toEqual({ data: [1, 2] });
  });

  it('cuenta un acierto y un fallo en su área', async () => {
    const { appCache, metrics } = setup();
    expect(await appCache.get('ranking', 'no-existe')).toBeUndefined();
    await appCache.set('ranking:entries:1', { ok: true });
    expect(await appCache.get('ranking', 'ranking:entries:1')).toEqual({ ok: true });

    expect(await reads(metrics)).toEqual({ 'ranking/miss': 1, 'ranking/hit': 1 });
  });

  it('una lectura que falla devuelve undefined, avisa y cuenta un error, sin lanzar', async () => {
    const { appCache, metrics, logger } = setup(failingKeyv());
    await expect(appCache.get('quotes', 'clave')).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('quotes cache read failed'), 'AppCache');
    expect(await reads(metrics)).toEqual({ 'quotes/error': 1 });
  });

  it('escribir y borrar con Redis caído no lanza', async () => {
    const { appCache } = setup(failingKeyv());
    await expect(appCache.set('clave', 1, 0)).resolves.toBeUndefined();
    await expect(appCache.del('clave')).resolves.toBeUndefined();
  });

  it('un fallo al medir no hace fallar la lectura (FR-019)', async () => {
    const { appCache, metrics } = setup();
    jest.spyOn(metrics, 'recordCacheRead').mockImplementation(() => {
      throw new Error('registro roto');
    });
    await expect(appCache.get('admin', 'clave')).resolves.toBeUndefined();
  });

  /** 20-ranking-alta-frecuencia FR-018: un Redis conectado pero colgado no deja el pedido esperando. */
  describe('tope de 1 s por operación', () => {
    const never = () => new Promise<never>(() => {});

    function hangingKeyv(): Keyv {
      const keyv = new Keyv({ throwOnErrors: true });
      jest.spyOn(keyv, 'get').mockImplementation(never as never);
      jest.spyOn(keyv, 'set').mockImplementation(never as never);
      jest.spyOn(keyv, 'delete').mockImplementation(never as never);
      return keyv;
    }

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('una lectura colgada devuelve undefined al segundo y cuenta un error', async () => {
      const { appCache, metrics, logger } = setup(hangingKeyv());
      let settled = false;
      const read = appCache.get('ranking', 'clave').finally(() => (settled = true));

      await jest.advanceTimersByTimeAsync(REDIS_OPERATION_TIMEOUT_MS - 1);
      expect(settled).toBe(false);
      await jest.advanceTimersByTimeAsync(1);

      await expect(read).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('timed out'), 'AppCache');
      expect(await reads(metrics)).toEqual({ 'ranking/error': 1 });
    });

    it('escribir y borrar colgados terminan al segundo sin lanzar', async () => {
      const { appCache, logger } = setup(hangingKeyv());
      const write = appCache.set('clave', 1, 0);
      const remove = appCache.del('clave');

      await jest.advanceTimersByTimeAsync(REDIS_OPERATION_TIMEOUT_MS);

      await expect(write).resolves.toBeUndefined();
      await expect(remove).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledTimes(2);
    });

    it('una operación que termina a tiempo no deja temporizadores pendientes', async () => {
      const { appCache } = setup();
      await appCache.set('clave', 1, 0);
      await appCache.get('ranking', 'clave');
      await appCache.del('clave');

      expect(jest.getTimerCount()).toBe(0);
    });
  });

  it('ping rechaza si el cliente de Redis no responde', async () => {
    const keyv = new Keyv({ throwOnErrors: true });
    const ping = jest.fn<() => Promise<string>>().mockRejectedValue(new Error('ECONNREFUSED'));
    Object.defineProperty(keyv, 'store', { value: { getClient: async () => ({ ping }) } });
    const { appCache } = setup(keyv);
    await expect(appCache.ping()).rejects.toThrow('ECONNREFUSED');
  });
});
