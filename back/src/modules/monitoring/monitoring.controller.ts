import { Controller, Get, Res, UseFilters, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiProduces, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiKeyGuard } from '../../shared/auth/api-key.guard';
import { SWAGGER_API_KEY_SCHEME } from '../../shared/auth/auth.constants';
import { ApiErrorFilter } from '../../shared/http/api-error.filter';
import { SkipAudit } from '../../shared/logging/skip-audit.decorator';
import { SkipHttpMetrics } from '../../shared/metrics/skip-http-metrics.decorator';
import { HealthReportDto, LivenessReportDto } from './dto/health-response.dto';
import { httpStatusOf } from './monitoring.model';
import { MonitoringService } from './monitoring.service';

const SKIP_REASON = 'sondas y recolector de Prometheus, consultados cada pocos segundos (spec 19 FR-016)';

/*
 * Sondas de salud (equivalente a Actuator health) y métricas Prometheus
 * (19-monitoreo-actuator-prometheus), en la raíz como las sondas habituales.
 *
 * Los orquestadores y Prometheus las consultan cada pocos segundos: no se auditan ni se miden
 * (FR-016) y no tienen límite de frecuencia (FR-017). Son dos clases en el mismo archivo para que
 * cada una tenga su etiqueta de Swagger a nivel de clase: sin ella, Swagger agrega otra con el
 * nombre del controller y los endpoints aparecen dos veces.
 */

/** Sondas públicas: vida, disponibilidad y estado agregado. */
@ApiTags('Health')
@Controller('health')
@SkipAudit(SKIP_REASON)
@SkipHttpMetrics(SKIP_REASON)
export class HealthController {
  constructor(private readonly monitoringService: MonitoringService) {}

  @Get('live')
  @ApiOperation({
    summary: 'Sonda de vida',
    description: 'Responde si el proceso atiende. No consulta la base de datos ni la caché.',
  })
  @ApiResponse({ status: 200, description: 'El proceso está en pie', type: LivenessReportDto })
  live(): LivenessReportDto {
    return this.monitoringService.liveness();
  }

  @Get('ready')
  @ApiOperation({
    summary: 'Sonda de disponibilidad',
    description:
      'Verifica PostgreSQL (crítica) y Redis (no crítica) en cada consulta, con un tope por verificación ' +
      '(`HEALTH_CHECK_TIMEOUT_MS`, 1000 ms por defecto). Caché caída con la base en pie: 200 `degraded`. ' +
      'Base caída: 503 `down`.',
  })
  @ApiResponse({ status: 200, description: '`up` o `degraded` (sin caché, atiende desde la base)', type: HealthReportDto })
  @ApiResponse({ status: 503, description: '`down`: la base de datos no responde', type: HealthReportDto })
  ready(@Res({ passthrough: true }) res: Response): Promise<HealthReportDto> {
    return this.readinessWithStatus(res);
  }

  @Get()
  @ApiOperation({
    summary: 'Estado agregado',
    description: 'Idéntico a `GET /health/ready` (mismo cuerpo y mismo código), como el estado agregado de Actuator.',
  })
  @ApiResponse({ status: 200, description: 'Igual que `/health/ready`', type: HealthReportDto })
  @ApiResponse({ status: 503, description: 'Igual que `/health/ready`', type: HealthReportDto })
  health(@Res({ passthrough: true }) res: Response): Promise<HealthReportDto> {
    return this.readinessWithStatus(res);
  }

  private async readinessWithStatus(res: Response): Promise<HealthReportDto> {
    const report = await this.monitoringService.readiness();
    // 503 con el mismo cuerpo: una excepción pasaría por el formato de error y perdería el detalle.
    res.status(httpStatusOf(report.status));
    return report;
  }
}

/** `/metrics` en el formato de exposición de Prometheus; exige la clave administrativa. */
@ApiTags('Metrics')
@Controller('metrics')
@UseGuards(ApiKeyGuard)
@UseFilters(ApiErrorFilter)
@ApiSecurity(SWAGGER_API_KEY_SCHEME)
@SkipAudit(SKIP_REASON)
@SkipHttpMetrics(SKIP_REASON)
export class MetricsController {
  constructor(private readonly monitoringService: MonitoringService) {}

  @Get()
  @ApiProduces('text/plain')
  @ApiOperation({
    summary: 'Métricas en formato Prometheus',
    description:
      'Latencia y errores HTTP por ruta, lecturas de caché por área, estado de dependencias y métricas del proceso, ' +
      'en el formato de exposición de texto de Prometheus. Exige `x-api-key`. ' +
      'No confundir con `GET /admin/metrics`, el panel de negocio para administradores (spec 11).',
  })
  @ApiResponse({ status: 200, description: 'Métricas en formato de texto de Prometheus', type: String })
  @ApiResponse({ status: 401, description: 'UNAUTHENTICATED: falta la clave administrativa o es incorrecta' })
  async metrics(@Res({ passthrough: true }) res: Response): Promise<string> {
    const { contentType, body } = await this.monitoringService.renderMetrics();
    res.setHeader('Content-Type', contentType);
    return body;
  }
}
