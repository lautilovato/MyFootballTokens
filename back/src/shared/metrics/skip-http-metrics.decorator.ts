import { SetMetadata } from '@nestjs/common';

/**
 * Exclusión de las métricas HTTP (19-monitoreo-actuator-prometheus, FR-016, research #4).
 * Igual que `@SkipAudit` de la spec 18: la decisión queda visible junto al endpoint, con su motivo.
 * Son decisiones separadas: excluir de la auditoría no implica excluir de las métricas.
 */

export const SKIP_HTTP_METRICS_KEY = 'metrics:skip-http';

/** Excluye un handler (o un controller entero) de las métricas HTTP. El motivo es obligatorio. */
export function SkipHttpMetrics(reason: string): ClassDecorator & MethodDecorator {
  if (!reason?.trim()) {
    throw new Error('@SkipHttpMetrics necesita el motivo de la exclusión');
  }
  return SetMetadata(SKIP_HTTP_METRICS_KEY, reason);
}
