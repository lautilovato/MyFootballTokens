import { Injectable } from '@nestjs/common';
import { AppCache } from '../../shared/cache/app-cache.service';
import { MetricsService } from '../../shared/metrics/metrics.service';
import {
  DEPENDENCIES,
  type DependencyName,
  type HealthReport,
  buildHealthReport,
  healthCheckTimeoutMs,
  toDependencyCheck,
  withTimeout,
} from './monitoring.model';
import { MonitoringRepository } from './monitoring.repository';

/** Sondas de salud y métricas del servicio (19-monitoreo-actuator-prometheus). */
@Injectable()
export class MonitoringService {
  private readonly timeoutMs = healthCheckTimeoutMs(process.env.HEALTH_CHECK_TIMEOUT_MS);

  constructor(
    private readonly monitoringRepository: MonitoringRepository,
    private readonly cache: AppCache,
    private readonly metrics: MetricsService,
  ) {}

  /** Sonda de vida: el proceso responde. No toca dependencias (FR-001). */
  liveness(): { status: 'up'; timestamp: string } {
    return { status: 'up', timestamp: new Date().toISOString() };
  }

  /**
   * Sonda de disponibilidad: verifica la base de datos y la caché en este momento, en paralelo y
   * cada una con su tope (FR-002 a FR-006). No reutiliza resultados anteriores.
   */
  async readiness(): Promise<HealthReport> {
    const probes: Record<DependencyName, () => Promise<unknown>> = {
      database: () => this.monitoringRepository.pingDatabase(),
      cache: () => this.cache.ping(),
    };

    const checks = await Promise.all(
      DEPENDENCIES.map(async (dependency) =>
        toDependencyCheck(dependency, await withTimeout(probes[dependency.name], this.timeoutMs)),
      ),
    );

    for (const check of checks) {
      try {
        this.metrics.setDependencyUp(check.name, check.status === 'up');
      } catch {
        // Medir nunca hace fallar la sonda (FR-019).
      }
    }
    return buildHealthReport(checks);
  }

  /** Métricas en el formato de exposición de Prometheus (FR-008). */
  async renderMetrics(): Promise<{ contentType: string; body: string }> {
    return { contentType: this.metrics.contentType, body: await this.metrics.render() };
  }
}
