import { httpMetricLabels } from './http-metric-labels';

/** Etiquetas de las métricas HTTP (19 FR-009 a FR-011, FR-015; data-model §6). */
describe('httpMetricLabels', () => {
  const base = { method: 'get', route: '/players/:id', status: 200, finished: true };

  it('usa la plantilla de ruta, el método en mayúsculas y el código como texto', () => {
    expect(httpMetricLabels(base)).toEqual({
      method: 'GET',
      route: '/players/:id',
      status_code: '200',
      error_code: 'none',
      observeDuration: true,
      isError: false,
    });
  });

  it('un pedido sin ruta (404 de ruteo) cae en unmatched', () => {
    expect(httpMetricLabels({ ...base, route: null, status: 404 })).toMatchObject({
      route: 'unmatched',
      status_code: '404',
      isError: true,
    });
  });

  it('un pedido cortado por el cliente es aborted, no es error y no mide duración', () => {
    expect(httpMetricLabels({ ...base, status: 200, finished: false })).toMatchObject({
      status_code: 'aborted',
      observeDuration: false,
      isError: false,
    });
  });

  it('un error lleva el código del dominio si la respuesta lo trae', () => {
    expect(httpMetricLabels({ ...base, status: 409, errorCode: 'INSUFFICIENT_CREDITS' })).toMatchObject({
      status_code: '409',
      error_code: 'INSUFFICIENT_CREDITS',
      isError: true,
    });
    expect(httpMetricLabels({ ...base, status: 500 })).toMatchObject({ error_code: 'none', isError: true });
  });

  it('un status menor a 400 no es error', () => {
    expect(httpMetricLabels({ ...base, status: 304 }).isError).toBe(false);
  });
});
