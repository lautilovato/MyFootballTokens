import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import type { CacheArea, CacheReadResult } from '../cache/cache-area';
import type { HttpMetricLabels } from './http-metric-labels';

/** Prefijo de todas las métricas del servicio (FR-014). */
export const METRICS_PREFIX = 'player_market_';

/**
 * Límites del histograma de duración, en segundos: distinguen una respuesta desde caché (pocos ms)
 * de una consulta a la base (cientos de ms) y llegan hasta 10 s (FR-009).
 */
export const HTTP_DURATION_BUCKETS = [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

/** Dependencias verificadas por la sonda de disponibilidad (data-model §2). */
export type DependencyName = 'database' | 'cache';

/**
 * Métricas en formato Prometheus (19-monitoreo-actuator-prometheus, research #2;
 * contracts/metrics-catalog.md).
 *
 * Usa un `Registry` propio y no el global de `prom-client`: los e2e levantan varias apps en el
 * mismo proceso y el registro global falla con "metric already registered".
 */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  private readonly httpRequests = new Counter({
    name: `${METRICS_PREFIX}http_requests_total`,
    help: 'Pedidos HTTP atendidos, por método, ruta plantilla y código de respuesta.',
    labelNames: ['method', 'route', 'status_code'] as const,
    registers: [this.registry],
  });

  private readonly httpDuration = new Histogram({
    name: `${METRICS_PREFIX}http_request_duration_seconds`,
    help: 'Duración de los pedidos HTTP terminados, por método y ruta plantilla.',
    labelNames: ['method', 'route'] as const,
    buckets: HTTP_DURATION_BUCKETS,
    registers: [this.registry],
  });

  private readonly httpErrors = new Counter({
    name: `${METRICS_PREFIX}http_errors_total`,
    help: 'Pedidos HTTP con status >= 400, por método, ruta plantilla, código y código de error del dominio.',
    labelNames: ['method', 'route', 'status_code', 'error_code'] as const,
    registers: [this.registry],
  });

  private readonly cacheReads = new Counter({
    name: `${METRICS_PREFIX}cache_reads_total`,
    help: 'Lecturas de caché por área y resultado (hit, miss, error).',
    labelNames: ['area', 'result'] as const,
    registers: [this.registry],
  });

  private readonly dependencyUp = new Gauge({
    name: `${METRICS_PREFIX}dependency_up`,
    help: 'Estado de cada dependencia en la última verificación de salud (1 arriba, 0 abajo).',
    labelNames: ['dependency'] as const,
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry, prefix: METRICS_PREFIX });
  }

  get contentType(): string {
    return this.registry.contentType;
  }

  /** Texto en el formato de exposición de Prometheus. */
  render(): Promise<string> {
    return this.registry.metrics();
  }

  observeHttpRequest(labels: HttpMetricLabels, durationSeconds: number): void {
    const { method, route, status_code, error_code } = labels;
    this.httpRequests.inc({ method, route, status_code });
    if (labels.observeDuration) this.httpDuration.observe({ method, route }, durationSeconds);
    if (labels.isError) this.httpErrors.inc({ method, route, status_code, error_code });
  }

  recordCacheRead(area: CacheArea, result: CacheReadResult): void {
    this.cacheReads.inc({ area, result });
  }

  setDependencyUp(dependency: DependencyName, up: boolean): void {
    this.dependencyUp.set({ dependency }, up ? 1 : 0);
  }
}
