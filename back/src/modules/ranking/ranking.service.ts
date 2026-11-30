import { Injectable, OnModuleInit } from '@nestjs/common';
import { AppCache } from '../../shared/cache/app-cache.service';
import { PinoLoggerService } from '../../shared/logging/pino-logger.service';
import { PlayerService } from '../player/player.service';
import { ValuationStrategyService } from '../valuation-strategy/valuation-strategy.service';
import type { PlayerRankingDto, RankingEntryDto } from './dto/ranking-response.dto';
import {
  CURRENT_RANKING_KEY,
  RANKING_TTL_MS,
  buildEntries,
  entriesCacheKey,
  type CurrentRanking,
} from './ranking.model';
import { RankingRepository } from './ranking.repository';
import { SingleFlight } from './single-flight';

const LOG_CONTEXT = 'RankingService';

/** Cantidad de jugadores del ranking (13-ranking FR-001). */
export const RANKING_SIZE = 10;

/** Por qué se reescribió el ranking vigente (contracts/ranking-cache.md §5). */
type RefreshReason = 'miss' | 'run-completed' | 'strategy-activated';

/**
 * Ranking de jugadores (13-ranking), preparado para consultas de alta frecuencia
 * (20-ranking-alta-frecuencia):
 *
 * - El ranking vigente —estrategia activa y su última corrida— vive en `ranking:current`, así que
 *   un acierto no consulta la base (FR-008). Se reescribe al completar una corrida y al activar una
 *   estrategia (FR-010); su vencimiento de 60 s es solo la red de seguridad.
 * - Las entradas de cada corrida (cartas y cartas en circulación) viven aparte, en
 *   `ranking:entries:{runId}`, y se rearman desde el top preparado sin reordenar la corrida
 *   (FR-011, FR-013).
 * - Los pedidos simultáneos que no encuentran algo en caché comparten un único cálculo (FR-009).
 *
 * Redis es solo caché (§3): con Redis caído todo se resuelve desde la base, y nada de lo que corre
 * después de una corrida o una activación lanza.
 */
@Injectable()
export class RankingService implements OnModuleInit {
  private readonly singleFlight = new SingleFlight();

  constructor(
    private readonly rankingRepository: RankingRepository,
    private readonly valuationStrategyService: ValuationStrategyService,
    private readonly playerService: PlayerService,
    private readonly logger: PinoLoggerService,
    private readonly cache: AppCache,
  ) {}

  /** Activar otra estrategia cambia el ranking en el pedido siguiente (13-ranking FR-002). */
  onModuleInit(): void {
    this.valuationStrategyService.onActivated(() => this.refreshCurrent('strategy-activated'));
  }

  /**
   * Top de jugadores de la estrategia activa (FR-001, FR-002). Se resuelve desde su última corrida
   * y no desde `player.base_value`: ese espejo guarda la última corrida de cualquier estrategia, y
   * activar otra no recalcula nada (07-cotizacion FR-014).
   */
  async getTopPlayers(): Promise<PlayerRankingDto> {
    const current = await this.resolveCurrent();
    return {
      strategy: current.strategy,
      calculatedAt: current.calculatedAt,
      data: current.runId ? await this.resolveEntries(current.runId) : [],
    };
  }

  /**
   * Después de confirmar una corrida (la llama `QuotesService`): prepara su top —sea o no de la
   * estrategia activa, clarificación 2— y reescribe el ranking vigente. Nunca lanza: la corrida ya
   * está COMPLETED (FR-014) y un Redis caído no debe convertirla en un error (§3).
   */
  async onRunCompleted(runId: string): Promise<void> {
    try {
      const prepared = await this.rankingRepository.prepareTop(runId, RANKING_SIZE);
      this.logger.event(LOG_CONTEXT, 'ranking top prepared', { runId, players: prepared, trigger: 'run-completed' });
    } catch (error) {
      this.logger.warn(`ranking top preparation failed: ${describeError(error)}`, LOG_CONTEXT);
    }
    await this.refreshCurrent('run-completed');
  }

  /** Borra el ranking vigente de la caché (soporte de e2e, contracts/ranking-cache.md §2). */
  async invalidateCurrent(): Promise<void> {
    await this.cache.del(CURRENT_RANKING_KEY);
  }

  private async resolveCurrent(): Promise<CurrentRanking> {
    const cached = await this.cache.get<CurrentRanking>('ranking', CURRENT_RANKING_KEY);
    if (cached) return cached;

    return this.singleFlight.run('current', async () => {
      const current = await this.loadCurrent();
      await this.storeCurrent(current, 'miss');
      return current;
    });
  }

  /**
   * Re-resuelve el ranking vigente desde la base, sin mirar la caché, y lo escribe. Si falla, la
   * entrada anterior vence sola a los 60 s (Edge Case "invalidación perdida").
   */
  private async refreshCurrent(reason: RefreshReason): Promise<void> {
    try {
      await this.storeCurrent(await this.loadCurrent(), reason);
    } catch (error) {
      this.logger.warn(`ranking refresh after ${reason} failed: ${describeError(error)}`, LOG_CONTEXT);
    }
  }

  private async storeCurrent(current: CurrentRanking, reason: RefreshReason): Promise<void> {
    await this.cache.set(CURRENT_RANKING_KEY, current, RANKING_TTL_MS);
    this.logger.event(LOG_CONTEXT, 'ranking current refreshed', {
      strategy: current.strategy.key,
      runId: current.runId,
      reason,
    });
  }

  /** Lo que antes se consultaba en cada pedido. Sin estrategia activa, el 409 se propaga. */
  private async loadCurrent(): Promise<CurrentRanking> {
    const { strategy, version } = await this.valuationStrategyService.getActiveVersion();
    const strategyRef = { key: strategy.key, name: strategy.name, version: version.version };

    const run = await this.rankingRepository.findLatestCompletedRun(strategy.id);
    if (!run) return { strategy: strategyRef, runId: null, calculatedAt: null };

    return {
      strategy: { ...strategyRef, version: run.strategyVersion!.version },
      runId: run.id,
      calculatedAt: run.finishedAt!.toISOString(),
    };
  }

  /** Entradas de la corrida desde la caché o, si faltan, armadas una sola vez por instancia. */
  private async resolveEntries(runId: string): Promise<RankingEntryDto[]> {
    const cacheKey = entriesCacheKey(runId);
    const cached = await this.cache.get<RankingEntryDto[]>('ranking', cacheKey);
    if (cached) return cached;

    return this.singleFlight.run(`entries:${runId}`, async () => {
      const entries = await this.loadEntries(runId);
      await this.cache.set(cacheKey, entries, RANKING_TTL_MS);
      return entries;
    });
  }

  /**
   * Arma las entradas leyendo el top preparado (FR-013): nunca ordena las cotizaciones de la
   * corrida en el pedido. Una corrida anterior a la feature, o cuya preparación falló, se prepara
   * acá y queda lista para los siguientes (FR-017).
   */
  private async loadEntries(runId: string): Promise<RankingEntryDto[]> {
    let top = await this.rankingRepository.findPreparedTop(runId);
    if (top.length === 0) {
      const prepared = await this.rankingRepository.prepareTop(runId, RANKING_SIZE);
      if (prepared > 0) {
        this.logger.event(LOG_CONTEXT, 'ranking top prepared', { runId, players: prepared, trigger: 'on-read' });
      }
      top = await this.rankingRepository.findPreparedTop(runId);
    }

    const playerIds = top.map((row) => row.playerId);
    const [cards, circulation] = await Promise.all([
      this.playerService.findCardsByIds(playerIds),
      this.rankingRepository.countInCirculation(playerIds),
    ]);

    const entries = buildEntries(top, cards, circulation);
    this.logger.event(LOG_CONTEXT, 'ranking entries built', { runId, players: entries.length });
    return entries;
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
