/**
 * Cálculo compartido por clave (20-ranking-alta-frecuencia FR-009, research #8).
 *
 * El primero que pide una clave ejecuta la función; los que llegan mientras sigue en curso reciben
 * la misma promesa. Al terminar —bien o mal— la clave se olvida: no es una caché (la spec descarta
 * una caché en memoria como sustituto de Redis), solo agrupa los pedidos de un mismo instante. Un
 * error llega a todos los que esperaban y la llamada siguiente vuelve a intentar.
 *
 * Utilidad pura (§7): sin NestJS ni dependencias; vale por proceso.
 */
export class SingleFlight {
  private readonly inFlight = new Map<string, Promise<unknown>>();

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const pending = this.inFlight.get(key);
    if (pending) return pending as Promise<T>;

    const started = (async () => {
      try {
        return await fn();
      } finally {
        this.inFlight.delete(key);
      }
    })();
    this.inFlight.set(key, started);
    return started;
  }
}
