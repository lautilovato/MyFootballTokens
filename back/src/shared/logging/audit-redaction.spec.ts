import {
  MAX_PARAMS_BYTES,
  REDACTED,
  maskEmail,
  sanitizeParams,
  summarizeBody,
  truncateText,
} from './audit-redaction';

/** Saneamiento de los parámetros de la entrada de auditoría (18 data-model.md §4, reglas R1 a R6). */
describe('audit-redaction', () => {
  const sanitize = (body: unknown, extra: { path?: Record<string, unknown>; query?: Record<string, unknown> } = {}) =>
    sanitizeParams({ path: extra.path ?? {}, query: extra.query ?? {}, body });

  describe('R1 claves secretas', () => {
    it.each([
      'password',
      'Password',
      'new_password',
      'currentPassword',
      'x-api-key',
      'apiKey',
      'clientSecret',
      'token',
      'accessToken',
      'resetToken',
      'sessionToken',
      'bearer_token',
      'authorization',
      'jwt',
    ])('redacta %s', (key) => {
      expect(sanitize({ [key]: 'valor-secreto' }).body).toEqual({ [key]: REDACTED });
    });

    it('redacta en cualquier nivel y aunque el valor sea un objeto', () => {
      const result = sanitize({ a: { b: [{ password: 'x' }] }, credentials: { user: 'u', pass: 'p' } });
      expect(result.body).toEqual({ a: { b: [{ password: REDACTED }] }, credentials: REDACTED });
    });

    it('redacta también en la query y en los parámetros de ruta', () => {
      const result = sanitizeParams({ path: { token: 't' }, query: { apiKey: 'k', page: '2' }, body: null });
      expect(result).toEqual({ path: { token: REDACTED }, query: { apiKey: REDACTED, page: '2' }, body: null });
    });

    it.each(['tokenId', 'tokenCount', 'tokens', 'emittedTokens', 'key', 'strategyKey', 'keyPasses', 'username'])(
      'no redacta %s',
      (key) => {
        expect(sanitize({ [key]: 'visible' }).body).toEqual({ [key]: 'visible' });
      },
    );
  });

  describe('R2 emails', () => {
    it('enmascara un email', () => {
      expect(maskEmail('lauti@example.com')).toBe('l***@example.com');
    });

    it('enmascara emails en cualquier campo, también dentro de arreglos', () => {
      const result = sanitize({ email: 'lauti@example.com', invitados: ['ana@club.com.ar', 'no es email'] });
      expect(result.body).toEqual({ email: 'l***@example.com', invitados: ['a***@club.com.ar', 'no es email'] });
    });
  });

  describe('R3 textos largos', () => {
    it('corta a 256 caracteres con marca', () => {
      const text = 'x'.repeat(300);
      expect(truncateText(text)).toBe(`${'x'.repeat(256)}…[truncated 44 chars]`);
      expect(sanitize({ nota: text }).body).toEqual({ nota: `${'x'.repeat(256)}…[truncated 44 chars]` });
    });

    it('deja igual un texto de hasta 256 caracteres', () => {
      expect(truncateText('y'.repeat(256))).toBe('y'.repeat(256));
    });
  });

  describe('R4 arreglos largos', () => {
    it('deja 20 elementos y una marca con el resto', () => {
      const items = Array.from({ length: 25 }, (_, i) => i);
      expect(sanitize({ items }).body).toEqual({ items: [...items.slice(0, 20), '[+5 more]'] });
    });
  });

  describe('R5 profundidad', () => {
    it('corta lo que pasa de 6 niveles', () => {
      const deep = { l1: { l2: { l3: { l4: { l5: { l6: { l7: 'hondo' } } } } } } };
      expect(sanitize(deep).body).toEqual({ l1: { l2: { l3: { l4: { l5: { l6: '[depth limit]' } } } } } });
    });
  });

  describe('R6 tamaño total', () => {
    it('reemplaza el cuerpo si los parámetros saneados superan 8 KiB', () => {
      const body = { items: Array.from({ length: 20 }, () => 'z'.repeat(256)), mas: Array.from({ length: 20 }, () => 'w'.repeat(256)) };
      const result = sanitize(body);
      expect(result.body).toEqual({ '[truncated]': true, originalBytes: expect.any(Number) });
      expect((result.body as { originalBytes: number }).originalBytes).toBeGreaterThan(MAX_PARAMS_BYTES);
      expect(JSON.stringify(result).length).toBeLessThanOrEqual(MAX_PARAMS_BYTES);
    });
  });

  describe('cuerpo no JSON', () => {
    it('resume tipo y tamaño', () => {
      expect(summarizeBody(Buffer.from('abc'), 'application/octet-stream', '3')).toEqual({
        contentType: 'application/octet-stream',
        bytes: 3,
      });
    });

    it('deja pasar un cuerpo JSON y trata un cuerpo vacío como null', () => {
      expect(summarizeBody({ a: 1 }, 'application/json; charset=utf-8', '7')).toEqual({ a: 1 });
      expect(summarizeBody(undefined, undefined, undefined)).toBeNull();
      expect(summarizeBody({}, undefined, undefined)).toBeNull();
    });

    it('sin content-length informa bytes null', () => {
      expect(summarizeBody('texto', 'text/plain', undefined)).toEqual({ contentType: 'text/plain', bytes: null });
    });
  });

  it('no muta la entrada', () => {
    const body = { password: 'p', items: Array.from({ length: 25 }, (_, i) => i) };
    const copy = structuredClone(body);
    sanitize(body);
    expect(body).toEqual(copy);
  });

  it('tolera referencias circulares', () => {
    const body: Record<string, unknown> = { a: 1 };
    body.self = body;
    expect(() => sanitize(body)).not.toThrow();
  });
});
