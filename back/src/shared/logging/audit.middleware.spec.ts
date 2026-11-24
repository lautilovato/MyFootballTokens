import { EventEmitter } from 'node:events';
import { jest } from '@jest/globals';
import { getAuditContext } from './audit-context';
import { AuditMiddleware } from './audit.middleware';
import { CorrelationIdStore } from './correlation-id.store';

/** Escritura de la entrada y tolerancia a fallos del middleware de auditoría (18 FR-014). */
describe('AuditMiddleware', () => {
  type Written = { level: string; bindings: Record<string, unknown>; obj: Record<string, unknown>; msg: string };

  function setup(options: { childThrows?: boolean } = {}) {
    const written: Written[] = [];
    const warnings: { obj: Record<string, unknown>; msg: string }[] = [];
    const child = (bindings: Record<string, unknown>) => {
      if (options.childThrows) throw new Error('pino roto');
      const write = (level: string) => (obj: Record<string, unknown>, msg: string) => written.push({ level, bindings, obj, msg });
      return { info: write('info'), error: write('error') };
    };
    const logger = {
      pino: { child, warn: (obj: Record<string, unknown>, msg: string) => warnings.push({ obj, msg }) },
    };
    const middleware = new AuditMiddleware(logger as never);

    const req = {
      method: 'POST',
      originalUrl: '/market/listings?x=1',
      path: '/market/listings',
      query: { x: '1' },
      body: { tokenId: 't-1', password: 'secreto' },
      headers: { 'content-type': 'application/json', 'content-length': '40' },
    };
    const res = Object.assign(new EventEmitter(), {
      statusCode: 201,
      locals: {} as Record<string, unknown>,
      writableFinished: true,
      setHeader: jest.fn(),
      status: jest.fn(),
      write: jest.fn(),
    });
    const next = jest.fn();

    CorrelationIdStore.run('corr-9', () => middleware.use(req as never, res as never, next));
    return { req, res, next, written, warnings };
  }

  it('llama a next una sola vez y sin argumentos', () => {
    const { next } = setup();
    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith();
  });

  it('escribe la entrada en finish con el correlation id y los parámetros redactados', () => {
    const { res, written } = setup();
    res.emit('finish');

    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({
      level: 'info',
      msg: 'audit',
      bindings: { context: 'Audit', correlationId: 'corr-9' },
      obj: {
        event: 'audit',
        correlationId: 'corr-9',
        operation: { method: 'POST', path: '/market/listings' },
        params: { query: { x: '1' }, body: { tokenId: 't-1', password: '[REDACTED]' } },
        status: 201,
        outcome: 'success',
      },
    });
  });

  it('finish seguido de close escribe una sola entrada', () => {
    const { res, written } = setup();
    res.emit('finish');
    res.emit('close');
    expect(written).toHaveLength(1);
  });

  it('close sin terminar la respuesta escribe un abortado', () => {
    const { res, written } = setup();
    res.writableFinished = false;
    res.emit('close');
    expect(written).toHaveLength(1);
    expect(written[0].obj).toMatchObject({ outcome: 'aborted', status: null });
  });

  it('un fallo al escribir no se propaga y queda como advertencia', () => {
    const { res, warnings } = setup({ childThrows: true });
    expect(() => res.emit('finish')).not.toThrow();
    expect(warnings).toEqual([{ obj: { correlationId: 'corr-9', err: 'pino roto' }, msg: 'audit entry failed' }]);
  });

  it('no escribe si el handler está excluido', () => {
    const { res, written } = setup();
    getAuditContext(res as never)!.skip = true;
    res.emit('finish');
    expect(written).toHaveLength(0);
  });

  it('no toca la respuesta', () => {
    const { res } = setup();
    res.emit('finish');
    expect(res.setHeader).not.toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
    expect(res.write).not.toHaveBeenCalled();
  });

  it('no audita la documentación de la API', () => {
    const written: unknown[] = [];
    const logger = { pino: { child: () => ({ info: () => written.push(1), error: () => written.push(1) }), warn: () => undefined } };
    const res = Object.assign(new EventEmitter(), { statusCode: 200, locals: {}, writableFinished: true });
    const next = jest.fn();
    new AuditMiddleware(logger as never).use({ method: 'GET', originalUrl: '/api', path: '/api', headers: {} } as never, res as never, next);
    res.emit('finish');
    expect(next).toHaveBeenCalledTimes(1);
    expect(written).toHaveLength(0);
    expect(getAuditContext(res as never)).toBeUndefined();
  });
});
