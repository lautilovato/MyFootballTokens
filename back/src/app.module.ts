import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { createObserveModule } from '@nestjs/observe';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from './infrastructure/database/database.module';
import {
  DEFAULT_RATE_LIMIT_MAX,
  DEFAULT_RATE_LIMIT_TTL_SECONDS,
} from './shared/auth/auth.constants';
import { AppCacheModule } from './shared/cache/app-cache.module';
import { LoggingModule } from './shared/logging/logging.module';
import { MetricsModule } from './shared/metrics/metrics.module';
import { AdminModule } from './modules/admin/admin.module';
import { AuthModule } from './modules/auth/auth.module';
import { CreditsModule } from './modules/credits/credits.module';
import { HistoryModule } from './modules/history/history.module';
import { MarketModule } from './modules/market/market.module';
import { MonitoringModule } from './modules/monitoring/monitoring.module';
import { PacksModule } from './modules/packs/packs.module';
import { TokensModule } from './modules/tokens/tokens.module';
import { IngestionModule } from './modules/ingestion/ingestion.module';
import { LeagueModule } from './modules/league/league.module';
import { PlayerImagesModule } from './modules/player-images/player-images.module';
import { PlayerModule } from './modules/player/player.module';
import { ProfileModule } from './modules/profile/profile.module';
import { PlayerStatsModule } from './modules/player-stats/player-stats.module';
import { QuotesModule } from './modules/quotes/quotes.module';
import { RankingModule } from './modules/ranking/ranking.module';
import { ValuationStrategyModule } from './modules/valuation-strategy/valuation-strategy.module';
import { TeamWhoScoredMatchingModule } from './modules/team-whoscored-matching/team-whoscored-matching.module';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

// Telemetría de https://observe.nestjs.com (tracing, métricas, errores). Solo se activa con
// credenciales reales: con las de ejemplo el agente recibía 401 en cada envío y lo logueaba
// como error. Sin OBSERVE_APP_KEY / OBSERVE_APP_SECRET la app arranca sin telemetría.
const observeAppKey = process.env.OBSERVE_APP_KEY;
const observeAppSecret = process.env.OBSERVE_APP_SECRET;
const observeImports =
  observeAppKey && observeAppSecret
    ? [ObserveModule.forRoot({ appKey: observeAppKey, appSecret: observeAppSecret, serviceId: 'back' })]
    : [];

@Module({
  imports: [
    ...observeImports,
    LoggingModule,
    // 19-monitoreo-actuator-prometheus: métricas Prometheus y la caché Redis medida (research #2, #5).
    MetricsModule,
    AppCacheModule,
    DatabaseModule,
    // Job scheduler de la constitución §4: el recálculo semanal de cotizaciones (07-cotizacion).
    ScheduleModule.forRoot(),
    // Limite de intentos para /auth (FR-013, research #7). Almacenamiento en
    // memoria: correcto mientras haya una sola instancia.
    ThrottlerModule.forRoot([
      {
        ttl:
          Number(process.env.AUTH_RATE_LIMIT_TTL ?? DEFAULT_RATE_LIMIT_TTL_SECONDS) * 1000,
        limit: Number(process.env.AUTH_RATE_LIMIT_MAX ?? DEFAULT_RATE_LIMIT_MAX),
      },
    ]),
    AuthModule,
    PlayerModule,
    LeagueModule,
    IngestionModule,
    PlayerStatsModule,
    PlayerImagesModule,
    TeamWhoScoredMatchingModule,
    ValuationStrategyModule,
    QuotesModule,
    // 08-sobres: créditos, tokens y sobres.
    CreditsModule,
    TokensModule,
    PacksModule,
    // 09-mercado: publicar, retirar y comprar cartas.
    MarketModule,
    // 10-historial-operaciones: cartas adquiridas y vendidas del usuario.
    HistoryModule,
    // 21-metricas-avanzadas: estadísticas del perfil.
    ProfileModule,
    // 11-admin-panel: métricas de la plataforma para administradores.
    AdminModule,
    // 13-ranking: los jugadores más caros según la estrategia activa.
    RankingModule,
    // 19-monitoreo-actuator-prometheus: sondas de salud y /metrics.
    MonitoringModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
