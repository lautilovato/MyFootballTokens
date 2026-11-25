/**
 * Etiquetas de las métricas HTTP de un pedido (19-monitoreo-actuator-prometheus, research #3,
 * data-model §6). Puro: sin Nest ni E/S.
 *
 * Todas las etiquetas salen de conjuntos acotados (FR-015): la ruta es la plantilla de Nest
 * (`/players/:id`, nunca el camino pedido) y los códigos de error son los del dominio.
 */

/** Ruta de los pedidos que no corresponden a ningún handler (404 de ruteo, FR-011). */
export const UNMATCHED_ROUTE = 'unmatched';

/** Código de los pedidos que el cliente cortó antes de recibir la respuesta (FR-011). */
export const ABORTED_STATUS = 'aborted';

/** Código de error cuando la respuesta no trae uno del dominio. */
export const NO_ERROR_CODE = 'none';

export interface HttpRequestObservation {
  method: string;
  /** Plantilla de la ruta, o `null` si el pedido no llegó a ningún handler. */
  route: string | null;
  status: number;
  /** `false` si la conexión se cerró antes de terminar la respuesta. */
  finished: boolean;
  errorCode?: string;
}

export interface HttpMetricLabels {
  method: string;
  route: string;
  status_code: string;
  error_code: string;
  /** El histograma solo mide pedidos terminados: un corte del cliente no es latencia. */
  observeDuration: boolean;
  isError: boolean;
}

export function httpMetricLabels(observation: HttpRequestObservation): HttpMetricLabels {
  const { finished, status } = observation;
  return {
    method: observation.method.toUpperCase(),
    route: observation.route ?? UNMATCHED_ROUTE,
    status_code: finished ? String(status) : ABORTED_STATUS,
    error_code: observation.errorCode || NO_ERROR_CODE,
    observeDuration: finished,
    isError: finished && status >= 400,
  };
}
