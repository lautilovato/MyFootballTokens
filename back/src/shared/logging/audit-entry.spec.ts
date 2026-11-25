import type { AuditContext } from './audit-context';
import { buildAuditEntry, type AuditEntryInput } from './audit-entry';

/** Armado de la entrada de auditoría (18 data-model.md §1 a §3, contracts/audit-entry.schema.json). */
describe('buildAuditEntry', () => {
  const context = (overrides: Partial<AuditContext> = {}): AuditContext => ({
    startedAt: '2026-11-23T16:04:12.377Z',
    startHr: 0n,
    correlationId: 'corr-1',
    route: '/players/:id',
    handler: 'PlayerController.findOne',
    pathParams: { id: 'abc' },
    skip: false,
    skipMetrics: false,
    adminKey: false,
    written: false,
    ...overrides,
  });

  const input = (overrides: Partial<AuditEntryInput> = {}): AuditEntryInput => ({
    method: 'GET',
    path: '/players/abc',
    context: context(),
    user: undefined,
    status: 200,
    finished: true,
    durationMs: 14.237,
    params: { path: { id: 'abc' }, query: {}, body: null },
    ...overrides,
  });

  it('arma la entrada completa de un pedido exitoso', () => {
    const { level, entry } = buildAuditEntry(input());
    expect(level).toBe('info');
    expect(entry).toEqual({
      event: 'audit',
      timestamp: '2026-11-23T16:04:12.377Z',
      correlationId: 'corr-1',
      actor: { type: 'anonymous' },
      operation: { method: 'GET', route: '/players/:id', handler: 'PlayerController.findOne', path: '/players/abc' },
      params: { path: { id: 'abc' }, query: {}, body: null },
      status: 200,
      outcome: 'success',
      durationMs: 14.2,
    });
  });

  describe('actor', () => {
    it('usuario con sesión', () => {
      const { entry } = buildAuditEntry(input({ user: { id: 'u-1', username: 'lauti' } }));
      expect(entry.actor).toEqual({ type: 'user', userId: 'u-1', username: 'lauti' });
    });

    it('usuario con sesión y clave válida informa ambos', () => {
      const { entry } = buildAuditEntry(input({ user: { id: 'u-1', username: 'lauti' }, context: context({ adminKey: true }) }));
      expect(entry.actor).toEqual({ type: 'user', userId: 'u-1', username: 'lauti', adminKey: true });
    });

    it('clave administrativa', () => {
      const { entry } = buildAuditEntry(input({ context: context({ adminKey: true }) }));
      expect(entry.actor).toEqual({ type: 'admin-key' });
    });

    it('anónimo si no hay sesión ni clave', () => {
      expect(buildAuditEntry(input()).entry.actor).toEqual({ type: 'anonymous' });
    });
  });

  describe('resultado y nivel', () => {
    it.each([
      [201, 'success', 'info'],
      [304, 'success', 'info'],
      [401, 'error', 'info'],
      [422, 'error', 'info'],
      [499, 'error', 'info'],
      [500, 'error', 'error'],
      [503, 'error', 'error'],
    ])('status %i → %s con nivel %s', (status, outcome, level) => {
      const result = buildAuditEntry(input({ status }));
      expect(result.entry.outcome).toBe(outcome);
      expect(result.level).toBe(level);
    });

    it('abortado: status null, nivel info', () => {
      const { level, entry } = buildAuditEntry(input({ finished: false, status: 200 }));
      expect(entry.outcome).toBe('aborted');
      expect(entry.status).toBeNull();
      expect(level).toBe('info');
    });

    it('incluye errorCode solo cuando lo hay', () => {
      expect(buildAuditEntry(input({ status: 401, context: context({ errorCode: 'UNAUTHENTICATED' }) })).entry.errorCode).toBe(
        'UNAUTHENTICATED',
      );
      expect(buildAuditEntry(input({ status: 401 })).entry).not.toHaveProperty('errorCode');
    });
  });

  describe('operación', () => {
    it('404 de ruteo: sin ruta ni handler, path sin query', () => {
      const { entry } = buildAuditEntry(
        input({ path: '/no-existe?x=1', status: 404, context: context({ route: null, handler: null, pathParams: {} }) }),
      );
      expect(entry.operation).toEqual({ method: 'GET', route: null, handler: null, path: '/no-existe' });
    });

    it('trunca un path de más de 256 caracteres', () => {
      const long = `/${'a'.repeat(299)}`;
      const { entry } = buildAuditEntry(input({ path: long, context: context({ route: null, handler: null }) }));
      expect(entry.operation.path).toBe(`${long.slice(0, 256)}…[truncated 44 chars]`);
    });
  });

  it('duración con un decimal y nunca negativa', () => {
    expect(buildAuditEntry(input({ durationMs: 0.04 })).entry.durationMs).toBe(0);
    expect(buildAuditEntry(input({ durationMs: -3 })).entry.durationMs).toBe(0);
    expect(buildAuditEntry(input({ durationMs: 118.66 })).entry.durationMs).toBe(118.7);
  });
});
