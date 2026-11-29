import { Module } from '@nestjs/common';
import { AuthSharedModule } from '../../shared/auth/auth-shared.module';
import { PlayerModule } from '../player/player.module';
import { ProfileController } from './profile.controller';
import { ProfileRepository } from './profile.repository';
import { ProfileService } from './profile.service';

/**
 * Estadísticas del perfil del usuario (21-metricas-avanzadas). Lee con SQL propio, de solo
 * lectura, las tablas de sobres (08), mercado (09), créditos y tokens, como `HistoryModule`, y usa
 * `PlayerService` para las cartas destacadas.
 */
@Module({
  imports: [AuthSharedModule, PlayerModule],
  controllers: [ProfileController],
  providers: [ProfileService, ProfileRepository],
})
export class ProfileModule {}
