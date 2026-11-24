import { SetMetadata } from '@nestjs/common';

/**
 * Exclusiones de la auditoría de web-services (18-auditoria-web-services, FR-002, research #8).
 * Excluir un endpoint es una decisión visible junto a él y con su motivo.
 */

export const SKIP_AUDIT_KEY = 'audit:skip';

/**
 * Excluye un handler (o un controller entero) de la auditoría. El motivo es obligatorio y queda
 * como metadata para que se lea junto al endpoint. Pensado para consultas automáticas de alta
 * frecuencia, como `/health` y `/metrics` (spec 19).
 */
export function SkipAudit(reason: string): ClassDecorator & MethodDecorator {
  if (!reason?.trim()) {
    throw new Error('@SkipAudit necesita el motivo de la exclusión');
  }
  return SetMetadata(SKIP_AUDIT_KEY, reason);
}

/** Ruta de la documentación de la API (`SwaggerModule.setup` en `main.ts`). */
export const API_DOCS_PATH = 'api';

/**
 * Rutas que no son handlers de Nest y no se auditan. La documentación de la API la sirve Swagger
 * por fuera de los controllers; es una consulta de alta frecuencia que taparía al resto.
 */
export const AUDIT_EXCLUDED_PATH_PREFIXES: readonly string[] = [`/${API_DOCS_PATH}`];

/**
 * Compara por segmento: `/api`, `/api/...`, `/api-json` y `/api-yaml` quedan excluidas; `/apis`
 * no, para no tapar una ruta futura que solo comparta el comienzo.
 */
export function isAuditExcludedPath(path: string): boolean {
  const clean = path.split('?')[0];
  return AUDIT_EXCLUDED_PATH_PREFIXES.some(
    (prefix) =>
      clean === prefix ||
      clean.startsWith(`${prefix}/`) ||
      clean === `${prefix}-json` ||
      clean === `${prefix}-yaml`,
  );
}
