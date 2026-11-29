import { Inject, Injectable } from '@nestjs/common';
import type KeyvRedis from '@keyv/redis';
import type { Cache } from 'cache-manager';
import type { Keyv } from 'keyv';
import { PinoLoggerService } from '../logging/pino-logger.service';
import { MetricsService } from '../metrics/metrics.service';
import type { CacheArea, CacheReadResult } from './cache-area';

/** Token del `Keyv` que respalda la caché (se reemplaza en los e2e para simular fallas). */
export const APP_CACHE_KEYV = Symbol('APP_CACHE_KEYV');

/** Token del `cache-manager` construido sobre ese `Keyv`. */
export const APP_CACHE_MANAGER = Symbol('APP_CACHE_MANAGER');

const LOG_CONTEXT = 'AppCache';

/**
 * Tope de cada operación con Redis, el mismo que para conectarse (20-ranking-alta-frecuencia
 * FR-018). Con `disableOfflineQueue` un Redis caído ya falla enseguida; este tope cubre al Redis
 * conectado pero colgado, que de otro modo dejaría el pedido esperando sin límite.
 */
export const REDIS_OPERATION_TIMEOUT_MS = 1000;

/**
 * Único acceso del backend a la caché Redis (19-monitoreo-actuator-prometheus, research #5).
 *
 * Redis es solo caché (§3 Resiliencia): ningún método lanza. Una lectura que falla devuelve
 * `undefined` y el service sigue desde la base, como hacía cada service con su `cacheGet`.
 *
 * Las lecturas van directo al `Keyv` (el mismo que usa `cache-manager`, con su namespace y su
 * serialización) porque `cache-manager` traga los errores y los devuelve como un fallo: así se
 * distingue acierto, fallo y error, y se cuentan por área (FR-012).
 *
 * Cada operación se abandona a los `REDIS_OPERATION_TIMEOUT_MS` (20-ranking-alta-frecuencia,
 * research #9): una lectura colgada cuenta como error y devuelve `undefined`.
 */
@Injectable()
export class AppCache {
  constructor(
    @Inject(APP_CACHE_MANAGER) private readonly cache: Cache,
    @Inject(APP_CACHE_KEYV) private readonly keyv: Keyv,
    private readonly metrics: MetricsService,
    private readonly logger: PinoLoggerService,
  ) {}

  async get<T>(area: CacheArea, key: string): Promise<T | undefined> {
    try {
      const value = (await withTimeout(this.keyv.get<T>(key), 'read')) ?? undefined;
      this.record(area, value === undefined ? 'miss' : 'hit');
      return value;
    } catch (error) {
      this.record(area, 'error');
      this.logger.warn(`${area} cache read failed: ${describe(error)}`, LOG_CONTEXT);
      return undefined;
    }
  }

  /** `ttlMs` omitido: el TTL por defecto del módulo; `0`: sin vencimiento. */
  async set(key: string, value: unknown, ttlMs?: number): Promise<void> {
    try {
      await withTimeout(this.cache.set(key, value, ttlMs), 'write');
    } catch (error) {
      this.logger.warn(`cache write failed: ${describe(error)}`, LOG_CONTEXT);
    }
  }

  async del(key: string): Promise<void> {
    try {
      await withTimeout(this.cache.del(key), 'delete');
    } catch (error) {
      this.logger.warn(`cache delete failed: ${describe(error)}`, LOG_CONTEXT);
    }
  }

  /** `PING` a Redis para la sonda de disponibilidad. Rechaza si Redis no responde. */
  async ping(): Promise<void> {
    const store = this.keyv.store as KeyvRedis<unknown>;
    const client = await store.getClient();
    await client.ping();
  }

  private record(area: CacheArea, result: CacheReadResult): void {
    try {
      this.metrics.recordCacheRead(area, result);
    } catch {
      // Medir nunca hace fallar una lectura (FR-019).
    }
  }
}

/** La operación, o un rechazo si no termina a tiempo. El temporizador nunca queda pendiente. */
async function withTimeout<T>(operation: Promise<T>, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`cache ${label} timed out after ${REDIS_OPERATION_TIMEOUT_MS}ms`)),
      REDIS_OPERATION_TIMEOUT_MS,
    );
    timer.unref();
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
