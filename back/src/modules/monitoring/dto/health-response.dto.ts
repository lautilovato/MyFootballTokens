import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
  DependencyCheck,
  DependencyFailureReason,
  DependencyName,
  DependencyStatus,
  HealthReport,
  HealthStatus,
} from '../monitoring.model';

/** Contrato en `.specify/specs/19-monitoreo-actuator-prometheus/contracts/monitoring.openapi.yaml`. */
export class DependencyCheckDto implements DependencyCheck {
  @ApiProperty({ enum: ['database', 'cache'], example: 'database' })
  name!: DependencyName;

  @ApiProperty({ description: 'Si está caída, el servicio queda `down` (base de datos) o `degraded` (caché)', example: true })
  critical!: boolean;

  @ApiProperty({ enum: ['up', 'down'], example: 'up' })
  status!: DependencyStatus;

  @ApiProperty({ minimum: 0, example: 2.1, description: 'Duración de la verificación, en milisegundos' })
  durationMs!: number;

  @ApiPropertyOptional({
    enum: ['timeout', 'unreachable', 'error'],
    description: 'Solo si `status` es `down`. Nunca mensajes internos, hosts ni puertos',
  })
  reason?: DependencyFailureReason;
}

export class HealthReportDto implements HealthReport {
  @ApiProperty({
    enum: ['up', 'degraded', 'down'],
    example: 'up',
    description: '`degraded`: la caché no responde y el servicio atiende desde la base de datos',
  })
  status!: HealthStatus;

  @ApiProperty({ type: String, format: 'date-time', example: '2026-11-25T18:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ type: [DependencyCheckDto], description: 'Base de datos y caché, en ese orden' })
  checks!: DependencyCheckDto[];
}

export class LivenessReportDto {
  @ApiProperty({ enum: ['up'], example: 'up' })
  status!: 'up';

  @ApiProperty({ type: String, format: 'date-time', example: '2026-11-25T18:00:00.000Z' })
  timestamp!: string;
}
