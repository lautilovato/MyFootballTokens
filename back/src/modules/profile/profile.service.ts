import { performance } from 'node:perf_hooks';
import { Injectable } from '@nestjs/common';
import { PinoLoggerService } from '../../shared/logging/pino-logger.service';
import { PlayerService } from '../player/player.service';
import { HighlightCardDto, ProfileStatsDto } from './dto/profile-stats-response.dto';
import { buildProfileStats } from './profile.model';
import type { HighlightRow } from './profile.model';
import { ProfileRepository } from './profile.repository';

const LOG_CONTEXT = 'ProfileService';

type PlayerCards = Awaited<ReturnType<PlayerService['findCardsByIds']>>;

/**
 * Estadísticas del usuario de la sesión (21-metricas-avanzadas). Lee una foto con el repositorio,
 * delega todas las cuentas en `profile.model.ts` y solo agrega los datos de los jugadores de las
 * cartas destacadas. Sin caché: la consulta siguiente ya refleja cualquier operación (FR-015,
 * research #7).
 */
@Injectable()
export class ProfileService {
  constructor(
    private readonly profileRepository: ProfileRepository,
    private readonly playerService: PlayerService,
    private readonly logger: PinoLoggerService,
  ) {}

  async getStats(userId: string): Promise<ProfileStatsDto> {
    const startedAt = performance.now();
    const snapshot = await this.profileRepository.loadSnapshot(userId);
    const stats = buildProfileStats(snapshot);

    const { mostValuable, topGainers, topLosers } = stats.collection;
    const playerIds = [...new Set([...mostValuable, ...topGainers, ...topLosers].map((h) => h.playerId))];
    const players = playerIds.length === 0 ? (new Map() as PlayerCards) : await this.playerService.findCardsByIds(playerIds);
    const highlight = (rows: HighlightRow[]) => rows.map((row) => this.toHighlight(row, players));

    const dto = new ProfileStatsDto();
    dto.computedAt = stats.computedAt;
    dto.summary = stats.summary;
    dto.results = stats.results;
    dto.collection = {
      byRarity: stats.collection.byRarity,
      byPosition: stats.collection.byPosition,
      mostValuable: highlight(mostValuable),
      topGainers: highlight(topGainers),
      topLosers: highlight(topLosers),
    };
    dto.activity = stats.activity;

    this.logger.event(LOG_CONTEXT, 'profile stats computed', {
      userId,
      cards: snapshot.holdings.length,
      sales: snapshot.sales.length,
      durationMs: Math.round(performance.now() - startedAt),
    });
    return dto;
  }

  private toHighlight(row: HighlightRow, players: PlayerCards): HighlightCardDto {
    const card = new HighlightCardDto();
    card.tokenId = row.tokenId;
    card.serial = row.serial;
    card.rarity = row.rarity;
    card.player = players.get(row.playerId)!;
    card.currentValue = row.currentValue;
    card.acquisitionValue = row.acquisitionValue;
    card.change = row.change;
    card.changePercent = row.changePercent;
    return card;
  }
}
