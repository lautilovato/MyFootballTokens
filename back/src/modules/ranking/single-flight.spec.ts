import { jest } from '@jest/globals';
import { SingleFlight } from './single-flight';

/** Promesa que se resuelve o rechaza a mano. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('SingleFlight (20-ranking-alta-frecuencia FR-009)', () => {
  it('llamadas simultáneas con la misma clave ejecutan una vez y reciben el mismo valor', async () => {
    const flight = new SingleFlight();
    const gate = deferred<string>();
    const fn = jest.fn(() => gate.promise);

    const calls = Array.from({ length: 100 }, () => flight.run('current', fn));
    gate.resolve('ranking');

    await expect(Promise.all(calls)).resolves.toEqual(Array(100).fill('ranking'));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('un error llega a todos los que esperaban y no se recuerda', async () => {
    const flight = new SingleFlight();
    const gate = deferred<string>();
    const fn = jest.fn(() => gate.promise);

    const first = flight.run('current', fn);
    const second = flight.run('current', fn);
    gate.reject(new Error('base caída'));

    await expect(first).rejects.toThrow('base caída');
    await expect(second).rejects.toThrow('base caída');

    fn.mockResolvedValueOnce('de nuevo');
    await expect(flight.run('current', fn)).resolves.toBe('de nuevo');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('claves distintas corren en paralelo', async () => {
    const flight = new SingleFlight();
    const a = jest.fn(async () => 'a');
    const b = jest.fn(async () => 'b');

    await expect(Promise.all([flight.run('entries:1', a), flight.run('entries:2', b)])).resolves.toEqual(['a', 'b']);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('terminada la promesa, otra llamada vuelve a ejecutar (no guarda resultados)', async () => {
    const flight = new SingleFlight();
    const fn = jest.fn(async () => 'valor');

    await flight.run('current', fn);
    await flight.run('current', fn);

    expect(fn).toHaveBeenCalledTimes(2);
  });
});
