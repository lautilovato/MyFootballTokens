import type { ApiPlayerCard } from '../players.service';
import type { HighlightCard, ProfileStats } from '../profile.service';

/** Respuesta de ejemplo de `GET /profile/stats`, la del contrato de la spec 21. */
export function playerCard(name: string): ApiPlayerCard {
  return {
    id: `p-${name}`,
    name,
    position: 'FW',
    ovr: 80,
    rarity: 'rare',
    club: { name: 'E2E FC', crestUrl: null },
    nationality: { name: 'Argentina', code: 'ar' },
    imageUrl: null,
    goals: 1,
    assists: 0,
    marketValue: 300,
    changePct: 0,
    supply: { minted: 100, total: 100 },
    forSaleCount: 0,
    firstListedSerial: null,
    priceHistory: [],
  };
}

export function highlight(name: string, overrides: Partial<HighlightCard> = {}): HighlightCard {
  return {
    tokenId: `t-${name}`,
    serial: 7,
    rarity: 'epic',
    player: playerCard(name),
    currentValue: 800,
    acquisitionValue: 600,
    change: 200,
    changePercent: 33.3,
    ...overrides,
  };
}

export function sampleStats(overrides: Partial<ProfileStats> = {}): ProfileStats {
  return {
    computedAt: '2026-11-29T15:04:05.000Z',
    summary: { balance: 900, portfolioValue: 1400, netWorth: 2300, cards: 3, distinctPlayers: 3, listedCards: 1, unquotedCards: 0 },
    results: {
      unrealized: { credits: 0, percent: 0, includedCards: 3, excludedCards: 0 },
      realized: { credits: 150, percent: 75, includedSales: 1, excludedSales: 0 },
      total: { credits: 300, percent: 15, initialGrant: 2000 },
      packs: { spent: 1000, zeroMomentValue: 1200 },
    },
    collection: {
      byRarity: [
        { rarity: 'legendary', cards: 0, value: 0 },
        { rarity: 'epic', cards: 1, value: 800 },
        { rarity: 'rare', cards: 1, value: 400 },
        { rarity: 'common', cards: 1, value: 200 },
      ],
      byPosition: [
        { position: 'GK', cards: 0, value: 0 },
        { position: 'DF', cards: 1, value: 200 },
        { position: 'MF', cards: 1, value: 400 },
        { position: 'FW', cards: 1, value: 800 },
        { position: 'UNKNOWN', cards: 0, value: 0 },
      ],
      mostValuable: [
        highlight('Ezequiel Epico'),
        highlight('Raul Raro', { tokenId: 't-raro', serial: 12, rarity: 'rare', currentValue: 400, acquisitionValue: 500, change: -100, changePercent: -20 }),
        highlight('Carlos Comun', { tokenId: 't-comun', serial: 3, rarity: 'common', currentValue: 200, acquisitionValue: 100, change: 100, changePercent: 100 }),
      ],
      topGainers: [highlight('Ezequiel Epico')],
      topLosers: [highlight('Raul Raro', { tokenId: 't-raro', serial: 12, rarity: 'rare', currentValue: 400, acquisitionValue: 500, change: -100, changePercent: -20 })],
    },
    activity: {
      packs: { count: 4, credits: 1000 },
      purchases: { count: 2, credits: 600 },
      sales: { count: 1, credits: 350 },
      firstOperationAt: '2026-11-02T18:20:00.000Z',
    },
    ...overrides,
  };
}
