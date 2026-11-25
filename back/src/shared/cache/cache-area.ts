/**
 * Áreas de la caché (19-monitoreo-actuator-prometheus, FR-012, data-model §5).
 *
 * Conjunto cerrado: cada lectura de caché del backend declara a qué funcionalidad pertenece, y las
 * métricas `player_market_cache_reads_total` se etiquetan con este valor. Agregar un área es
 * cambiar esta lista (y el catálogo de métricas del README).
 */
export const CACHE_AREAS = ['ranking', 'players', 'packs', 'quotes', 'admin'] as const;

export type CacheArea = (typeof CACHE_AREAS)[number];

/** Resultado de una lectura: encontró el dato, no lo encontró o Redis no respondió. */
export type CacheReadResult = 'hit' | 'miss' | 'error';
