import { describe, expect, it } from 'vitest';
import { toProfileStatsView } from '../profile-stats.mapper';
import { sampleStats } from './profile-stats.fixture';

/** 21-metricas-avanzadas: respuesta → forma del componente (constitución §7). */
describe('toProfileStatsView', () => {
  it('copia resumen, resultados y actividad sin tocar números ni nulos', () => {
    const view = toProfileStatsView(
      sampleStats({
        results: {
          unrealized: { credits: 40, percent: null, includedCards: 0, excludedCards: 2 },
          realized: { credits: -50, percent: -14.3, includedSales: 1, excludedSales: 1 },
          total: { credits: 300, percent: 15, initialGrant: 2000 },
          packs: { spent: 1000, zeroMomentValue: 1200 },
        },
      }),
    );

    expect(view.summary).toEqual({ balance: 900, portfolioValue: 1400, netWorth: 2300, cards: 3, distinctPlayers: 3, listedCards: 1, unquotedCards: 0 });
    expect(view.results).toEqual({
      total: { credits: 300, percent: 15, initialGrant: 2000 },
      unrealized: { credits: 40, percent: null, excluded: 2 },
      realized: { credits: -50, percent: -14.3, excluded: 1 },
      packs: { spent: 1000, zeroMomentValue: 1200 },
    });
    expect(view.activity).toEqual({
      packs: { count: 4, credits: 1000 },
      purchases: { count: 2, credits: 600 },
      sales: { count: 1, credits: 350 },
      firstOperationAt: '2026-11-02T18:20:00.000Z',
    });
  });

  it('traduce rarezas y posiciones a etiquetas en español, en el mismo orden', () => {
    const { collection } = toProfileStatsView(sampleStats());
    expect(collection.byRarity.map((b) => b.label)).toEqual(['Legendario', 'Épico', 'Raro', 'Común']);
    expect(collection.byRarity[1]).toEqual({ key: 'epic', label: 'Épico', cards: 1, value: 800 });
    expect(collection.byPosition.map((b) => b.label)).toEqual(['Arquero', 'Defensor', 'Mediocampista', 'Delantero', 'Sin posición']);
  });

  it('de cada carta destacada deja solo lo que se muestra', () => {
    const { collection } = toProfileStatsView(sampleStats());
    expect(collection.topLosers[0]).toEqual({
      id: 't-raro',
      playerName: 'Raul Raro',
      rarity: 'rare',
      rarityLabel: 'Raro',
      serial: 12,
      currentValue: 400,
      change: -100,
      changePercent: -20,
    });
    expect(collection.mostValuable.map((c) => c.playerName)).toEqual(['Ezequiel Epico', 'Raul Raro', 'Carlos Comun']);
  });
});
