/**
 * Normaliza el email para que el índice único signifique lo que se espera (05-auth, data-model.md #1).
 * Vive en shared/ porque la usan el módulo auth y el seed de administrador, y la infraestructura no
 * puede depender de un módulo de dominio (constitución §7).
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
