/**
 * Saneamiento de los parámetros que registra la auditoría de web-services
 * (18-auditoria-web-services, FR-009, FR-010, FR-012; data-model.md §4, reglas R1 a R6).
 *
 * Puro: sin Nest, sin estado, no muta la entrada. La lista de nombres secretos vive solo acá.
 */

export const REDACTED = '[REDACTED]';

/**
 * Nombres de campo secretos, normalizados (minúsculas, sin `-` ni `_`). Se compara el nombre
 * completo, no una subcadena: `/token/i` redactaría `tokenId` y `/key/i` la `key` de una
 * estrategia de valuación, que hacen falta para investigar (research #5).
 */
export const SECRET_KEYS: ReadonlySet<string> = new Set([
  'password',
  'token',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'secret',
  'clientsecret',
  'apikey',
  'xapikey',
  'authorization',
  'cookie',
  'credentials',
  'jwt',
]);

/** Terminaciones que también marcan un secreto: `newPassword`, `clientSecret`, `resetToken`. */
export const SECRET_KEY_SUFFIXES: readonly string[] = ['password', 'secret', 'apikey', 'token'];

export const MAX_STRING = 256;
export const MAX_ARRAY = 20;
export const MAX_DEPTH = 6;
export const MAX_PARAMS_BYTES = 8192;

const DEPTH_LIMIT = '[depth limit]';
const CIRCULAR = '[circular]';

export interface AuditParamsInput {
  path: Record<string, unknown>;
  query: unknown;
  body: unknown;
}

export interface AuditParams {
  path: Record<string, unknown>;
  query: Record<string, unknown>;
  body: unknown;
}

export interface BodySummary {
  contentType: string;
  bytes: number | null;
}

export function isSecretKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[-_]/g, '');
  return SECRET_KEYS.has(normalized) || SECRET_KEY_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

/**
 * `lauti@example.com` → `l***@example.com`. Un texto que no es un email vuelve igual.
 *
 * Email: sin espacios, una sola `@` con algo antes, y un dominio con un punto que no está ni al
 * principio ni al final. Se valida sin regex para no depender de un patrón con backtracking.
 */
export function maskEmail(value: string): string {
  const at = value.indexOf('@');
  if (at < 1 || value.includes('@', at + 1) || /\s/.test(value)) return value;
  const domain = value.slice(at + 1);
  const dot = domain.indexOf('.', 1);
  if (dot === -1 || dot > domain.length - 2) return value;
  return `${value[0]}***@${domain}`;
}

/** R3: corta a `MAX_STRING` caracteres y deja la marca con lo que se cortó. */
export function truncateText(value: string): string {
  if (value.length <= MAX_STRING) return value;
  return `${value.slice(0, MAX_STRING)}…[truncated ${value.length - MAX_STRING} chars]`;
}

/**
 * El cuerpo tal como se registra: el objeto parseado si es JSON (o formulario), un resumen
 * `{ contentType, bytes }` si es binario o texto plano, y `null` si no hay cuerpo.
 */
export function summarizeBody(
  body: unknown,
  contentType: string | undefined,
  contentLength: string | undefined,
): unknown {
  const bytes = parseLength(contentLength);
  const isJson = contentType === undefined || /json/i.test(contentType);

  if (typeof body === 'string' || body instanceof Uint8Array) {
    return { contentType: contentType ?? 'unknown', bytes: bytes ?? null } satisfies BodySummary;
  }
  if (body === undefined || body === null) {
    if (!isJson && (bytes === undefined || bytes > 0)) {
      return { contentType: contentType ?? 'unknown', bytes: bytes ?? null } satisfies BodySummary;
    }
    return null;
  }
  if (contentType === undefined && isEmptyObject(body)) return null;
  return body;
}

/** Aplica R1 a R6 (data-model.md §4) y devuelve una copia acotada a `MAX_PARAMS_BYTES`. */
export function sanitizeParams(input: AuditParamsInput): AuditParams {
  const params: AuditParams = {
    path: asRecord(sanitizeValue(input.path ?? {}, 0, new WeakSet())),
    query: asRecord(sanitizeValue(input.query ?? {}, 0, new WeakSet())),
    body: input.body === undefined ? null : sanitizeValue(input.body, 0, new WeakSet()),
  };

  const size = byteLength(params);
  if (size > MAX_PARAMS_BYTES) {
    params.body = { '[truncated]': true, originalBytes: size };
  }
  return params;
}

function sanitizeValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return truncateText(maskEmail(value));
  if (typeof value === 'bigint') return value.toString();
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return DEPTH_LIMIT;
  if (seen.has(value)) return CIRCULAR;
  seen.add(value);

  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ARRAY).map((item) => sanitizeValue(item, depth + 1, seen));
    if (value.length > MAX_ARRAY) items.push(`[+${value.length - MAX_ARRAY} more]`);
    seen.delete(value);
    return items;
  }

  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    result[key] = isSecretKey(key) ? REDACTED : sanitizeValue(child, depth + 1, seen);
  }
  seen.delete(value);
  return result;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function isEmptyObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 0;
}

function parseLength(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function byteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}
