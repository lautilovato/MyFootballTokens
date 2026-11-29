import { Global, Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import KeyvRedis from '@keyv/redis';
import { createCache } from 'cache-manager';
import { Keyv } from 'keyv';
import { APP_CACHE_KEYV, APP_CACHE_MANAGER, AppCache, REDIS_OPERATION_TIMEOUT_MS } from './app-cache.service';

/**
 * Tope para conectar con Redis: con Redis caído una lectura falla enseguida (§3 Resiliencia). Es el
 * mismo que el de cada operación (20-ranking-alta-frecuencia FR-018).
 */
const REDIS_CONNECT_TIMEOUT_MS = REDIS_OPERATION_TIMEOUT_MS;

function cacheTtlMs(): number {
  return Number(process.env.PLAYERS_CACHE_TTL_SECONDS ?? 60) * 1000;
}

/**
 * La caché Redis del backend (19-monitoreo-actuator-prometheus, research #5). Reemplaza al
 * `CacheModule` de `@nestjs/cache-manager` que se registraba en `AppModule`.
 *
 * El `Keyv` es el mismo que armaba `@nestjs/cache-manager` (mismo TTL por defecto y namespace),
 * pero con `throwOnErrors` para que `AppCache` vea los errores, y con `disableOfflineQueue` para
 * que un comando con Redis caído falle en lugar de quedar encolado hasta la reconexión.
 * `cache-manager` y `AppCache` comparten esa única instancia (y su conexión).
 */
@Global()
@Module({
  providers: [
    { provide: APP_CACHE_KEYV, useFactory: createKeyv },
    {
      provide: APP_CACHE_MANAGER,
      inject: [APP_CACHE_KEYV],
      useFactory: (keyv: Keyv) => createCache({ stores: [keyv], ttl: cacheTtlMs() }),
    },
    AppCache,
  ],
  exports: [AppCache],
})
export class AppCacheModule implements OnModuleDestroy {
  constructor(@Inject(APP_CACHE_KEYV) private readonly keyv: Keyv) {}

  async onModuleDestroy(): Promise<void> {
    try {
      await this.keyv.disconnect();
    } catch {
      // Redis ya caído: no hay conexión que cerrar.
    }
  }
}

function createKeyv(): Keyv {
  const store = new KeyvRedis(
    {
      url: `redis://${process.env.REDIS_HOST}:${process.env.REDIS_PORT}`,
      disableOfflineQueue: true,
      socket: { connectTimeout: REDIS_CONNECT_TIMEOUT_MS },
    },
    { throwOnErrors: true, connectionTimeout: REDIS_CONNECT_TIMEOUT_MS },
  );
  return new Keyv({ store, ttl: cacheTtlMs(), namespace: undefined, throwOnErrors: true });
}
