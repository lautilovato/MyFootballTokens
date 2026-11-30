import { Module } from '@nestjs/common';
import { AuthSharedModule } from '../../shared/auth/auth-shared.module';
import { HealthController, MetricsController } from './monitoring.controller';
import { MonitoringRepository } from './monitoring.repository';
import { MonitoringService } from './monitoring.service';

/**
 * 19-monitoreo-actuator-prometheus: sondas de salud y `/metrics`. `AppCache` y `MetricsService`
 * llegan por sus módulos globales; `AuthSharedModule` da el `ApiKeyGuard` de `/metrics`.
 */
@Module({
  imports: [AuthSharedModule],
  controllers: [HealthController, MetricsController],
  providers: [MonitoringService, MonitoringRepository],
})
export class MonitoringModule {}
