import type { PlayerCardDto } from '../player/dto/player-response.dto';
import type { RankingEntryDto } from './dto/ranking-response.dto';

/**
 * Lógica pura del ranking (20-ranking-alta-frecuencia, research #6 y #10; data-model §2).
 * Sin NestJS, sin base ni caché (§7).
 */

/** Ranking vigente: estrategia activa y su última corrida completada (data-model §2.1). */
export const CURRENT_RANKING_KEY = 'ranking:current';

/** Entradas armadas de una corrida: cartas y cartas en circulación (data-model §2.2). */
export function entriesCacheKey(runId: string): string {
  return `ranking:entries:${runId}`;
}

/**
 * Vencimiento de las dos entradas. Para el ranking vigente es la red de seguridad ante una
 * actualización perdida (clarificación 1); para las entradas, el atraso máximo de las cartas en
 * circulación (FR-007). Las dos: a lo sumo 60 segundos, como hoy.
 */
export const RANKING_TTL_MS = 60_000;

/** Lo que hoy se averigua en la base en cada pedido, ya resuelto. */
export interface CurrentRanking {
  /** Versión de la corrida si hay corrida; si no, la vigente de la estrategia. */
  strategy: { key: string; name: string; version: number };
  /** `null`: la estrategia activa no tiene corridas completadas (13-ranking FR-007). */
  runId: string | null;
  /** `finishedAt` de la corrida, ISO 8601. */
  calculatedAt: string | null;
}

/** Una fila del top preparado de una corrida (`quote_run_top`). */
export interface PreparedTopRow {
  playerId: string;
  price: number;
  rank: number;
}

/**
 * Entradas de la respuesta a partir del top preparado, las cartas y el conteo de circulación. El
 * orden y el precio salen del top: `marketValue` es el precio de esa corrida (13-ranking FR-002).
 * Un jugador sin cartas de usuarios no aparece en el conteo: tiene 0 en circulación.
 */
export function buildEntries(
  top: PreparedTopRow[],
  cards: Map<string, PlayerCardDto>,
  circulation: Map<string, number>,
): RankingEntryDto[] {
  return top.map(({ playerId, price, rank }) => ({
    rank,
    inCirculation: circulation.get(playerId) ?? 0,
    player: { ...cards.get(playerId)!, marketValue: price },
  }));
}
