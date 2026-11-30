import { httpClient } from './http-client';
import type { ApiPlayerCard } from './players.service';

/**
 * Estadísticas del usuario de la sesión (21-metricas-avanzadas).
 * Contrato en .specify/specs/21-metricas-avanzadas/contracts/profile-stats.openapi.yaml.
 * Los créditos son enteros; los porcentajes tienen un decimal y son nulos cuando la base es 0.
 */

export type StatsRarity = 'common' | 'rare' | 'epic' | 'legendary';
export type StatsPosition = 'GK' | 'DF' | 'MF' | 'FW' | 'UNKNOWN';

export interface ProfileSummary {
  balance: number;
  portfolioValue: number;
  netWorth: number;
  cards: number;
  distinctPlayers: number;
  listedCards: number;
  unquotedCards: number;
}

export interface ProfileResults {
  unrealized: { credits: number; percent: number | null; includedCards: number; excludedCards: number };
  realized: { credits: number; percent: number | null; includedSales: number; excludedSales: number };
  total: { credits: number; percent: number | null; initialGrant: number };
  packs: { spent: number; zeroMomentValue: number };
}

export interface HighlightCard {
  tokenId: string;
  serial: number;
  rarity: StatsRarity;
  player: ApiPlayerCard;
  currentValue: number;
  acquisitionValue: number | null;
  change: number | null;
  changePercent: number | null;
}

export interface ProfileCollection {
  byRarity: { rarity: StatsRarity; cards: number; value: number }[];
  byPosition: { position: StatsPosition; cards: number; value: number }[];
  mostValuable: HighlightCard[];
  topGainers: HighlightCard[];
  topLosers: HighlightCard[];
}

export interface CountAndCredits {
  count: number;
  credits: number;
}

export interface ProfileActivity {
  packs: CountAndCredits;
  purchases: CountAndCredits;
  sales: CountAndCredits;
  firstOperationAt: string | null;
}

export interface ProfileStats {
  computedAt: string;
  summary: ProfileSummary;
  results: ProfileResults;
  collection: ProfileCollection;
  activity: ProfileActivity;
}

export async function getProfileStats(): Promise<ProfileStats> {
  const { data } = await httpClient.get<ProfileStats>('/profile/stats');
  return data;
}

const STATS_MESSAGES: Record<string, string> = {
  UNAUTHENTICATED: 'Tu sesión venció. Volvé a iniciar sesión.',
};

/** Mensaje para cada código de error de las estadísticas; cualquier otro, o un corte de red, es genérico. */
export function profileStatsErrorMessage(code: string | null): string {
  if (code && code in STATS_MESSAGES) return STATS_MESSAGES[code];
  return 'No pudimos cargar tus estadísticas.';
}
