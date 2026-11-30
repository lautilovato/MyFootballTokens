import { jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { ValuationStrategyService, type StrategyActivatedListener } from './valuation-strategy.service';

function setup() {
  const repository = {
    activate: jest.fn(async (key: string) =>
      key === 'no-existe'
        ? null
        : {
            strategy: { id: 's1', key, name: 'Rendimiento', active: true, currentVersion: 1 },
            version: { id: 'v1', version: 1, weights: { general: {} } },
          },
    ),
  };
  const logger = { event: jest.fn(), warn: jest.fn() };
  const service = new ValuationStrategyService(repository as never, logger as never);
  return { service, logger };
}

describe('ValuationStrategyService.onActivated (20-ranking-alta-frecuencia, research #5)', () => {
  it('avisa a los listeners con la clave después de activar', async () => {
    const { service } = setup();
    const listener = jest.fn<StrategyActivatedListener>();
    service.onActivated(listener);

    await service.activate('prestige');

    expect(listener).toHaveBeenCalledWith('prestige');
  });

  it('no avisa si la estrategia no existe', async () => {
    const { service } = setup();
    const listener = jest.fn<StrategyActivatedListener>();
    service.onActivated(listener);

    await expect(service.activate('no-existe')).rejects.toBeInstanceOf(NotFoundException);
    expect(listener).not.toHaveBeenCalled();
  });

  it('un listener que falla no hace fallar la activación ni frena a los siguientes', async () => {
    const { service, logger } = setup();
    const next = jest.fn<StrategyActivatedListener>();
    service.onActivated(async () => {
      throw new Error('Redis caído');
    });
    service.onActivated(next);

    await expect(service.activate('prestige')).resolves.toMatchObject({ key: 'prestige' });
    expect(next).toHaveBeenCalledWith('prestige');
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
