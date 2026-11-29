import type { HighlightCardView, ProfileStatsView } from '../components/ProfileStats';
import type { HighlightCard, ProfileStats, StatsPosition, StatsRarity } from './profile.service';

/**
 * Respuesta de `GET /profile/stats` → la forma que declara `components/ProfileStats.tsx`.
 *
 * La traducción vive en `services/` porque es la única capa que conoce la forma de las respuestas
 * del backend (constitución §7), igual que `player-card.mapper.ts`. Los números y los nulos pasan
 * tal cual: el componente decide cómo mostrarlos.
 */

export const RARITY_LABELS: Record<StatsRarity, string> = {
  legendary: 'Legendario',
  epic: 'Épico',
  rare: 'Raro',
  common: 'Común',
};

export const POSITION_LABELS: Record<StatsPosition, string> = {
  GK: 'Arquero',
  DF: 'Defensor',
  MF: 'Mediocampista',
  FW: 'Delantero',
  UNKNOWN: 'Sin posición',
};

function toHighlight(card: HighlightCard): HighlightCardView {
  return {
    id: card.tokenId,
    playerName: card.player.name,
    rarity: card.rarity,
    rarityLabel: RARITY_LABELS[card.rarity],
    serial: card.serial,
    currentValue: card.currentValue,
    change: card.change,
    changePercent: card.changePercent,
  };
}

export function toProfileStatsView(stats: ProfileStats): ProfileStatsView {
  const { summary, results, collection, activity } = stats;
  return {
    computedAt: stats.computedAt,
    summary: { ...summary },
    results: {
      total: { ...results.total },
      unrealized: { credits: results.unrealized.credits, percent: results.unrealized.percent, excluded: results.unrealized.excludedCards },
      realized: { credits: results.realized.credits, percent: results.realized.percent, excluded: results.realized.excludedSales },
      packs: { ...results.packs },
    },
    collection: {
      byRarity: collection.byRarity.map((b) => ({ key: b.rarity, label: RARITY_LABELS[b.rarity], cards: b.cards, value: b.value })),
      byPosition: collection.byPosition.map((b) => ({ key: b.position, label: POSITION_LABELS[b.position], cards: b.cards, value: b.value })),
      mostValuable: collection.mostValuable.map(toHighlight),
      topGainers: collection.topGainers.map(toHighlight),
      topLosers: collection.topLosers.map(toHighlight),
    },
    activity: {
      packs: { ...activity.packs },
      purchases: { ...activity.purchases },
      sales: { ...activity.sales },
      firstOperationAt: activity.firstOperationAt,
    },
  };
}
