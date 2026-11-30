import { BadRequestException, Injectable } from '@nestjs/common';
import { AppCache } from '../../shared/cache/app-cache.service';
import {
  DEFAULT_TIMEZONE,
  METRICS_TTL_MS,
  metricsCacheKey,
  metricsFromSnapshot,
  validatePeriod,
  type AdminPeriod,
} from './admin.model';
import { AdminRepository } from './admin.repository';
import type { AdminMetricsQueryDto } from './dto/admin-metrics-query.dto';
import type { AdminMetricsDto } from './dto/admin-metrics-response.dto';

@Injectable()
export class AdminService {
  constructor(
    private readonly adminRepository: AdminRepository,
    private readonly cache: AppCache,
  ) {}

  async getMetrics(query: AdminMetricsQueryDto): Promise<AdminMetricsDto> {
    const timezone = query.timezone ?? DEFAULT_TIMEZONE;
    const invalid = validatePeriod(query.from, query.to, timezone);
    if (invalid) throw new BadRequestException(invalid);

    const period: AdminPeriod = { from: query.from ?? null, to: query.to ?? null, timezone };
    const key = metricsCacheKey(period);

    if (query.refresh !== 'true') {
      const cached = await this.cache.get<AdminMetricsDto>('admin', key);
      if (cached) return cached;
    }

    const metrics = await this.compute(period);
    await this.cache.set(key, metrics, METRICS_TTL_MS);
    return metrics;
  }

  private async compute(period: AdminPeriod): Promise<AdminMetricsDto> {
    const snapshot = await this.adminRepository.loadSnapshot(period);
    return metricsFromSnapshot(snapshot, period, new Date());
  }
}
