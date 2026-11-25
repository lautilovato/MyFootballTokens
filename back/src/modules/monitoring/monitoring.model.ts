/**
 * Modelo de la salud del servicio (19-monitoreo-actuator-prometheus, data-model §1 a §3,
 * research #1 y #7). Puro: sin Nest, sin base de datos ni caché.
 */

export type DependencyName = 'database' | 'cache';
export type DependencyStatus = 'up' | 'down';
export type HealthStatus = 'up' | 'degraded' | 'down';
/** Motivo genérico de una caída: nunca el mensaje del driver, hosts ni puertos (FR-007). */
export type DependencyFailureReason = 'timeout' | 'unreachable' | 'error';

export interface DependencyCheck {
  name: DependencyName;
  critical: boolean;
  status: DependencyStatus;
  durationMs: number;
  reason?: DependencyFailureReason;
}

export interface HealthReport {
  status: HealthStatus;
  timestamp: string;
  checks: DependencyCheck[];
}

/**
 * Dependencias verificadas, en el orden en que se informan. La base de datos es crítica; la caché
 * no: si Redis cae, el backend sigue atendiendo desde PostgreSQL (§3 Resiliencia, FR-003/FR-004).
 */
export const DEPENDENCIES: readonly { name: DependencyName; critical: boolean }[] = [
  { name: 'database', critical: true },
  { name: 'cache', critical: false },
];

/** Tope por defecto de cada verificación (FR-005). */
export const DEFAULT_HEALTH_CHECK_TIMEOUT_MS = 1000;

/** `HEALTH_CHECK_TIMEOUT_MS` si es un número positivo; si no, el valor por defecto. */
export function healthCheckTimeoutMs(raw: string | undefined): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_HEALTH_CHECK_TIMEOUT_MS;
}

/** Una dependencia crítica caída deja el servicio `down`; solo no críticas, `degraded`. */
export function aggregate(checks: readonly DependencyCheck[]): HealthStatus {
  if (checks.some((check) => check.critical && check.status === 'down')) return 'down';
  if (checks.some((check) => check.status === 'down')) return 'degraded';
  return 'up';
}

/** Código HTTP de la sonda de disponibilidad. */
export function httpStatusOf(status: HealthStatus): 200 | 503 {
  return status === 'down' ? 503 : 200;
}

export type TimedOutcome =
  | { ok: true; durationMs: number }
  | { ok: false; reason: DependencyFailureReason; durationMs: number };

class HealthCheckTimeout extends Error {}

/**
 * Corre una verificación con tope. Nunca lanza: al vencer el tope informa `timeout`, aunque la
 * promesa original siga pendiente en segundo plano hasta que el driver la resuelva (research #7).
 */
export async function withTimeout(
  check: () => Promise<unknown>,
  timeoutMs: number,
  now: () => number = () => performance.now(),
): Promise<TimedOutcome> {
  const start = now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new HealthCheckTimeout()), timeoutMs);
  });
  try {
    await Promise.race([Promise.resolve().then(check), deadline]);
    return { ok: true, durationMs: roundMs(now() - start) };
  } catch (error) {
    return { ok: false, reason: reasonOf(error), durationMs: roundMs(now() - start) };
  } finally {
    clearTimeout(timer);
  }
}

/** Códigos de error de conexión de Node y de los drivers de PostgreSQL y Redis. */
const UNREACHABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'EPIPE',
]);

/** Mensajes de "no hay conexión" de `@redis/client` y `@keyv/redis`, que no traen código. */
const UNREACHABLE_MESSAGE =
  /client is closed|client is offline|not connected|connection is closed|connection timeout|failed to connect|socket closed|nodes are unavailable/i;

/** Motivo genérico de una verificación que falló. */
export function reasonOf(error: unknown): DependencyFailureReason {
  if (error instanceof HealthCheckTimeout) return 'timeout';
  const { code, message, cause } = (error ?? {}) as { code?: unknown; message?: unknown; cause?: unknown };
  if (typeof code === 'string' && UNREACHABLE_CODES.has(code)) return 'unreachable';
  if (typeof message === 'string' && UNREACHABLE_MESSAGE.test(message)) return 'unreachable';
  if (cause && cause !== error) return reasonOf(cause) === 'unreachable' ? 'unreachable' : 'error';
  return 'error';
}

/** El resultado de una verificación como `DependencyCheck`. */
export function toDependencyCheck(
  dependency: { name: DependencyName; critical: boolean },
  outcome: TimedOutcome,
): DependencyCheck {
  return outcome.ok
    ? { ...dependency, status: 'up', durationMs: outcome.durationMs }
    : { ...dependency, status: 'down', durationMs: outcome.durationMs, reason: outcome.reason };
}

export function buildHealthReport(checks: DependencyCheck[], now: Date = new Date()): HealthReport {
  return { status: aggregate(checks), timestamp: now.toISOString(), checks };
}

function roundMs(ms: number): number {
  return Math.max(0, Math.round(ms * 10) / 10);
}
