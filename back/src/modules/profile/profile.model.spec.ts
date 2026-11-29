import {
  buildProfileStats,
  byPosition,
  byRarity,
  mostValuable,
  percentOf,
  realized,
  summarize,
  topGainers,
  topLosers,
  total,
  unrealized,
} from './profile.model';
import type { HoldingRow, Position, ProfileSnapshot, SaleRow } from './profile.model';
import type { Rarity } from '../player/player.model';

let seq = 0;
function holding(overrides: Partial<HoldingRow> = {}): HoldingRow {
  seq += 1;
  return {
    tokenId: `t-${String(seq).padStart(4, '0')}`,
    serial: seq,
    playerId: `p-${seq}`,
    playerName: `Jugador ${seq}`,
    position: 'MF',
    rarity: 'common',
    currentPrice: 100,
    acquisitionValue: 100,
    listed: false,
    ...overrides,
  };
}

function snapshot(overrides: Partial<ProfileSnapshot> = {}): ProfileSnapshot {
  return {
    computedAt: new Date('2026-11-29T12:00:00Z'),
    balance: 0,
    initialGrant: 2000,
    holdings: [],
    sales: [],
    packs: { count: 0, spent: 0, zeroMomentValue: 0 },
    purchases: { count: 0, spent: 0 },
    salesTotals: { count: 0, earned: 0 },
    firstOperationAt: null,
    ...overrides,
  };
}

describe('percentOf', () => {
  it.each([
    [0, 0, null],
    [5, 0, null],
    [60, 200, 30],
    [-60, 300, -20],
    [1, 3, 33.3],
    [-1, 3, -33.3],
    [1, 16, 6.3],
    [-1, 16, -6.3],
    [0, 50, 0],
  ])('percentOf(%d, %d) = %s', (result, base, expected) => {
    expect(percentOf(result, base)).toBe(expected);
  });

  it('nunca devuelve -0', () => {
    expect(Object.is(percentOf(-1, 100_000), 0)).toBe(true);
  });
});

describe('summarize (US1)', () => {
  it('US1-1: 3 cartas a 100, 250 y 400 con saldo 500', () => {
    const holdings = [holding({ currentPrice: 100 }), holding({ currentPrice: 250 }), holding({ currentPrice: 400 })];
    expect(summarize({ balance: 500, holdings })).toEqual({
      balance: 500,
      portfolioValue: 750,
      netWorth: 1250,
      cards: 3,
      distinctPlayers: 3,
      listedCards: 0,
      unquotedCards: 0,
    });
  });

  it('dos cartas del mismo jugador cuentan como un jugador distinto', () => {
    const holdings = [holding({ playerId: 'p-x' }), holding({ playerId: 'p-x' })];
    expect(summarize({ balance: 0, holdings }).distinctPlayers).toBe(1);
  });

  it('US1-2: una carta publicada sigue en el portfolio y cuenta como publicada', () => {
    const summary = summarize({ balance: 0, holdings: [holding({ currentPrice: 300, listed: true })] });
    expect(summary.portfolioValue).toBe(300);
    expect(summary.listedCards).toBe(1);
  });

  it('US1-3: una carta sin cotización cuenta pero no suma valor', () => {
    const summary = summarize({ balance: 0, holdings: [holding({ currentPrice: 0 }), holding({ currentPrice: 200 })] });
    expect(summary).toMatchObject({ cards: 2, unquotedCards: 1, portfolioValue: 200 });
  });

  it('US1-4: sin cartas, el patrimonio es el saldo', () => {
    expect(summarize({ balance: 2000, holdings: [] })).toMatchObject({ portfolioValue: 0, netWorth: 2000, cards: 0 });
  });
});

describe('resultados (US2)', () => {
  it('US2-1: de sobre a 200, vigente 260 → +60 (+30 %)', () => {
    expect(unrealized([holding({ acquisitionValue: 200, currentPrice: 260 })])).toEqual({
      credits: 60,
      percent: 30,
      includedCards: 1,
      excludedCards: 0,
    });
  });

  it('US2-2: comprada a 300, vigente 240 → −60 (−20 %)', () => {
    expect(unrealized([holding({ acquisitionValue: 300, currentPrice: 240 })])).toMatchObject({ credits: -60, percent: -20 });
  });

  it('el porcentaje no realizado es sobre la suma de los valores de adquisición', () => {
    const result = unrealized([
      holding({ acquisitionValue: 200, currentPrice: 260 }),
      holding({ acquisitionValue: 300, currentPrice: 240 }),
    ]);
    expect(result).toMatchObject({ credits: 0, percent: 0, includedCards: 2 });
  });

  it('sin valor de adquisición queda fuera y se informa; sin cotización ni entra ni se excluye', () => {
    const result = unrealized([
      holding({ acquisitionValue: null, currentPrice: 500 }),
      holding({ acquisitionValue: 100, currentPrice: 0 }),
      holding({ acquisitionValue: 100, currentPrice: 150 }),
    ]);
    expect(result).toEqual({ credits: 50, percent: 50, includedCards: 1, excludedCards: 1 });
  });

  it('sin cartas incluidas, el porcentaje es nulo', () => {
    expect(unrealized([holding({ acquisitionValue: null })])).toMatchObject({ credits: 0, percent: null, includedCards: 0 });
  });

  it('US2-3: obtenida a 200 y vendida a 350 → +150', () => {
    expect(realized([{ tokenId: 't', price: 350, acquisitionValue: 200 }])).toEqual({
      credits: 150,
      percent: 75,
      includedSales: 1,
      excludedSales: 0,
    });
  });

  it('una venta sin valor de adquisición queda fuera del realizado', () => {
    const sales: SaleRow[] = [
      { tokenId: 'a', price: 350, acquisitionValue: null },
      { tokenId: 'b', price: 100, acquisitionValue: 150 },
    ];
    expect(realized(sales)).toEqual({ credits: -50, percent: -33.3, includedSales: 1, excludedSales: 1 });
  });

  it('US2-4: entrega 2.000, patrimonio 900 + 1.400 → +300 (+15 %)', () => {
    expect(total(2300, 2000)).toEqual({ credits: 300, percent: 15, initialGrant: 2000 });
  });

  it('con entrega inicial 0, el porcentaje del total es nulo', () => {
    expect(total(500, 0).percent).toBeNull();
  });

  it('US2-5: informa lo gastado en sobres y el valor en momento cero de lo obtenido', () => {
    const stats = buildProfileStats(snapshot({ packs: { count: 4, spent: 1000, zeroMomentValue: 1200 } }));
    expect(stats.results.packs).toEqual({ spent: 1000, zeroMomentValue: 1200 });
  });
});

describe('colección (US3)', () => {
  it('US3-1 y US3-2: las cuatro rarezas y las cinco posiciones siempre, con ceros', () => {
    const holdings = [
      holding({ rarity: 'epic', position: 'FW', currentPrice: 800 }),
      holding({ rarity: 'epic', position: 'DF', currentPrice: 200 }),
      holding({ rarity: 'common', position: 'FW', currentPrice: 0 }),
    ];
    expect(byRarity(holdings)).toEqual([
      { rarity: 'legendary', cards: 0, value: 0 },
      { rarity: 'epic', cards: 2, value: 1000 },
      { rarity: 'rare', cards: 0, value: 0 },
      { rarity: 'common', cards: 1, value: 0 },
    ]);
    expect(byPosition(holdings)).toEqual([
      { position: 'GK', cards: 0, value: 0 },
      { position: 'DF', cards: 1, value: 200 },
      { position: 'MF', cards: 0, value: 0 },
      { position: 'FW', cards: 2, value: 800 },
      { position: 'UNKNOWN', cards: 0, value: 0 },
    ]);
  });

  it('US3-3: las 5 más valiosas, con desempate por nombre y número, sin las que no cotizan', () => {
    const holdings = [
      holding({ tokenId: 'a', playerName: 'Bruno', serial: 2, currentPrice: 500 }),
      holding({ tokenId: 'b', playerName: 'Ana', serial: 9, currentPrice: 500 }),
      holding({ tokenId: 'c', playerName: 'Bruno', serial: 1, currentPrice: 500 }),
      holding({ tokenId: 'd', currentPrice: 900 }),
      holding({ tokenId: 'e', currentPrice: 100 }),
      holding({ tokenId: 'f', currentPrice: 50 }),
      holding({ tokenId: 'g', currentPrice: 0 }),
    ];
    expect(mostValuable(holdings).map((h) => h.tokenId)).toEqual(['d', 'b', 'c', 'a', 'e']);
  });

  it('US3-4: subas y bajas con desempate estable; sin cambio 0, sin cotización ni adquisición', () => {
    const holdings = [
      holding({ tokenId: 'up-big', acquisitionValue: 100, currentPrice: 300 }),
      holding({ tokenId: 'up-a', acquisitionValue: 100, currentPrice: 150 }),
      holding({ tokenId: 'up-b', acquisitionValue: 200, currentPrice: 250 }),
      holding({ tokenId: 'up-c', acquisitionValue: 400, currentPrice: 450 }),
      holding({ tokenId: 'flat', acquisitionValue: 100, currentPrice: 100 }),
      holding({ tokenId: 'down-a', acquisitionValue: 300, currentPrice: 240 }),
      holding({ tokenId: 'down-b', acquisitionValue: 120, currentPrice: 60 }),
      holding({ tokenId: 'unquoted', acquisitionValue: 500, currentPrice: 0 }),
      holding({ tokenId: 'no-cost', acquisitionValue: null, currentPrice: 999 }),
    ];
    expect(topGainers(holdings).map((h) => h.tokenId)).toEqual(['up-big', 'up-a', 'up-b']);
    expect(topLosers(holdings).map((h) => h.tokenId)).toEqual(['down-b', 'down-a']);
    expect(topGainers(holdings)[0]).toMatchObject({ change: 200, changePercent: 200, currentValue: 300, acquisitionValue: 100 });
  });

  it('FR-012: el orden de entrada no cambia los tops', () => {
    const holdings = Array.from({ length: 12 }, (_, i) =>
      holding({ tokenId: `t${i}`, playerName: `J${i % 3}`, serial: i, acquisitionValue: 100, currentPrice: 50 + (i % 4) * 50 }),
    );
    const reversed = [...holdings].reverse();
    for (const fn of [mostValuable, topGainers, topLosers]) {
      expect(fn(reversed)).toEqual(fn(holdings));
    }
  });
});

describe('actividad (US4)', () => {
  it('copia conteos, créditos y la primera operación', () => {
    const first = new Date('2026-11-02T18:20:00Z');
    const stats = buildProfileStats(
      snapshot({
        packs: { count: 4, spent: 1000, zeroMomentValue: 0 },
        purchases: { count: 2, spent: 600 },
        salesTotals: { count: 1, earned: 350 },
        firstOperationAt: first,
      }),
    );
    expect(stats.activity).toEqual({
      packs: { count: 4, credits: 1000 },
      purchases: { count: 2, credits: 600 },
      sales: { count: 1, credits: 350 },
      firstOperationAt: first,
    });
  });

  it('US4-2: sin operaciones, todo en 0 y sin fecha', () => {
    const { activity } = buildProfileStats(snapshot());
    expect(activity).toEqual({
      packs: { count: 0, credits: 0 },
      purchases: { count: 0, credits: 0 },
      sales: { count: 0, credits: 0 },
      firstOperationAt: null,
    });
  });
});

describe('invariantes (FR-014)', () => {
  /** Generador congruencial con semilla fija: los mismos 200 casos en cada corrida. */
  function rng(seed: number) {
    let state = seed;
    return (max: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state % max;
    };
  }

  const RARITY_LIST: Rarity[] = ['common', 'rare', 'epic', 'legendary'];
  const POSITION_LIST: Position[] = ['GK', 'DF', 'MF', 'FW', 'UNKNOWN'];

  it('se cumplen sobre 200 fotos generadas', () => {
    const next = rng(21);
    for (let i = 0; i < 200; i++) {
      const holdings = Array.from({ length: next(40) }, () =>
        holding({
          playerId: `p-${next(8)}`,
          rarity: RARITY_LIST[next(4)],
          position: POSITION_LIST[next(5)],
          currentPrice: next(4) === 0 ? 0 : next(1000),
          acquisitionValue: next(5) === 0 ? null : next(1000),
          listed: next(3) === 0,
        }),
      );
      const sales = Array.from({ length: next(10) }, (_, k) => ({
        tokenId: `s-${k}`,
        price: next(1000),
        acquisitionValue: next(4) === 0 ? null : next(1000),
      }));
      const spent = next(5000);
      const snap = snapshot({
        balance: next(5000),
        initialGrant: next(3) === 0 ? 0 : 2000,
        holdings,
        sales,
        packs: { count: next(10), spent, zeroMomentValue: next(5000) },
        salesTotals: { count: sales.length, earned: sales.reduce((t, s) => t + s.price, 0) },
      });
      const stats = buildProfileStats(snap);
      const { summary, results, collection, activity } = stats;
      const sumOf = (xs: { cards: number; value: number }[], key: 'cards' | 'value') => xs.reduce((t, x) => t + x[key], 0);

      expect(summary.netWorth).toBe(summary.balance + summary.portfolioValue);
      expect(sumOf(collection.byRarity, 'value')).toBe(summary.portfolioValue);
      expect(sumOf(collection.byPosition, 'value')).toBe(summary.portfolioValue);
      expect(sumOf(collection.byRarity, 'cards')).toBe(summary.cards);
      expect(sumOf(collection.byPosition, 'cards')).toBe(summary.cards);
      expect(results.unrealized.includedCards + results.unrealized.excludedCards + summary.unquotedCards).toBe(summary.cards);
      expect(results.realized.includedSales + results.realized.excludedSales).toBe(activity.sales.count);
      expect(results.total.credits).toBe(summary.netWorth - snap.initialGrant);
      expect(results.packs.spent).toBe(activity.packs.credits);
      expect(collection.mostValuable.length).toBeLessThanOrEqual(5);
      expect(collection.topGainers.length).toBeLessThanOrEqual(3);
      expect(collection.topLosers.length).toBeLessThanOrEqual(3);
    }
  });
});
