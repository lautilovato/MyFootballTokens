import { jest } from '@jest/globals';
import { CURRENT_RANKING_KEY, RANKING_TTL_MS, entriesCacheKey, type CurrentRanking } from './ranking.model';
import { RANKING_SIZE, RankingService } from './ranking.service';

const CURRENT: CurrentRanking = {
  strategy: { key: 'performance', name: 'Rendimiento', version: 2 },
  runId: 'run-1',
  calculatedAt: '2026-11-28T12:00:00.000Z',
};
const ENTRIES = [{ rank: 1, inCirculation: 3, player: { id: 'p1', marketValue: 900 } }];

function setup(cached: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(cached));
  const cache = {
    get: jest.fn(async (_area: string, key: string) => store.get(key)),
    set: jest.fn(async (key: string, value: unknown) => {
      store.set(key, value);
    }),
    del: jest.fn(async (key: string) => {
      store.delete(key);
    }),
  };
  const repository = {
    findLatestCompletedRun: jest.fn(async () => ({
      id: 'run-1',
      finishedAt: new Date(CURRENT.calculatedAt!),
      strategyVersion: { version: 2 },
    })),
    findPreparedTop: jest.fn(async () => [{ playerId: 'p1', price: 900, rank: 1 }]),
    prepareTop: jest.fn(async () => 1),
    countInCirculation: jest.fn(async () => new Map([['p1', 3]])),
  };
  let activated: (() => Promise<void> | void) | undefined;
  const strategies = {
    getActiveVersion: jest.fn(async () => ({
      strategy: { id: 's1', key: 'performance', name: 'Rendimiento' },
      version: { version: 3 },
    })),
    onActivated: jest.fn((listener: () => Promise<void> | void) => {
      activated = listener;
    }),
  };
  const players = { findCardsByIds: jest.fn(async () => new Map([['p1', { id: 'p1', marketValue: 1 }]])) };
  const logger = { event: jest.fn(), warn: jest.fn() };

  const service = new RankingService(
    repository as never,
    strategies as never,
    players as never,
    logger as never,
    cache as never,
  );
  service.onModuleInit();
  return { service, cache, repository, strategies, players, logger, store, activate: () => activated!() };
}

describe('RankingService (20-ranking-alta-frecuencia)', () => {
  it('con el ranking vigente y las entradas en caché no consulta nada más (FR-008)', async () => {
    const { service, repository, strategies, players } = setup({
      [CURRENT_RANKING_KEY]: CURRENT,
      [entriesCacheKey('run-1')]: ENTRIES,
    });

    await expect(service.getTopPlayers()).resolves.toEqual({
      strategy: CURRENT.strategy,
      calculatedAt: CURRENT.calculatedAt,
      data: ENTRIES,
    });
    expect(strategies.getActiveVersion).not.toHaveBeenCalled();
    expect(repository.findLatestCompletedRun).not.toHaveBeenCalled();
    expect(repository.findPreparedTop).not.toHaveBeenCalled();
    expect(players.findCardsByIds).not.toHaveBeenCalled();
  });

  it('sin el ranking vigente lo resuelve con la versión de la corrida y lo guarda 60 s', async () => {
    const { service, cache } = setup({ [entriesCacheKey('run-1')]: ENTRIES });

    const result = await service.getTopPlayers();

    expect(result.strategy.version).toBe(2);
    expect(cache.set).toHaveBeenCalledWith(CURRENT_RANKING_KEY, CURRENT, RANKING_TTL_MS);
  });

  it('sin corridas guarda el vigente sin corrida y responde vacío (13-ranking FR-007)', async () => {
    const { service, repository, cache } = setup();
    repository.findLatestCompletedRun.mockResolvedValue(null as never);

    await expect(service.getTopPlayers()).resolves.toEqual({
      strategy: { key: 'performance', name: 'Rendimiento', version: 3 },
      calculatedAt: null,
      data: [],
    });
    expect(cache.set).toHaveBeenCalledWith(
      CURRENT_RANKING_KEY,
      { strategy: { key: 'performance', name: 'Rendimiento', version: 3 }, runId: null, calculatedAt: null },
      RANKING_TTL_MS,
    );
  });

  it('una corrida sin top preparado lo prepara y lo vuelve a leer (FR-017)', async () => {
    const { service, repository } = setup({ [CURRENT_RANKING_KEY]: CURRENT });
    repository.findPreparedTop.mockResolvedValueOnce([]);

    const result = await service.getTopPlayers();

    expect(repository.prepareTop).toHaveBeenCalledWith('run-1', RANKING_SIZE);
    expect(repository.findPreparedTop).toHaveBeenCalledTimes(2);
    expect(result.data).toEqual([{ rank: 1, inCirculation: 3, player: { id: 'p1', marketValue: 900 } }]);
  });

  it('onRunCompleted prepara el top y refresca el ranking vigente aunque estuviera en caché', async () => {
    const { service, repository, store } = setup({ [CURRENT_RANKING_KEY]: { ...CURRENT, runId: 'viejo' } });

    await service.onRunCompleted('run-1');

    expect(repository.prepareTop).toHaveBeenCalledWith('run-1', RANKING_SIZE);
    expect(store.get(CURRENT_RANKING_KEY)).toEqual(CURRENT);
  });

  it('onRunCompleted no lanza aunque fallen la preparación y el refresco (FR-014)', async () => {
    const { service, repository, strategies, logger } = setup();
    repository.prepareTop.mockRejectedValue(new Error('base caída') as never);
    strategies.getActiveVersion.mockRejectedValue(new Error('base caída') as never);

    await expect(service.onRunCompleted('run-1')).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('la activación de una estrategia refresca el ranking vigente (FR-010)', async () => {
    const { activate, store } = setup({ [CURRENT_RANKING_KEY]: { ...CURRENT, runId: 'viejo' } });

    await activate();

    expect(store.get(CURRENT_RANKING_KEY)).toEqual(CURRENT);
  });

  it('invalidateCurrent borra el ranking vigente', async () => {
    const { service, store } = setup({ [CURRENT_RANKING_KEY]: CURRENT });

    await service.invalidateCurrent();

    expect(store.has(CURRENT_RANKING_KEY)).toBe(false);
  });
});
