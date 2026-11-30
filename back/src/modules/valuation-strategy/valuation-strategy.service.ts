import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { instanceToPlain } from 'class-transformer';
import type { StrategyWeights } from '../../infrastructure/database/entities/valuation-strategy-version.entity';
import { PinoLoggerService } from '../../shared/logging/pino-logger.service';
import { StrategyConfigDto } from './dto/strategy-config.dto';
import { StrategyResponseDto, StrategyVersionDto } from './dto/strategy-response.dto';
import { validateStrategyConfig } from './valuation-strategy.model';
import { StrategyWithVersion, ValuationStrategyRepository } from './valuation-strategy.repository';

const LOG_CONTEXT = 'ValuationStrategyService';

/** Aviso que corre después de confirmar la activación de una estrategia. */
export type StrategyActivatedListener = (strategyKey: string) => Promise<void> | void;

@Injectable()
export class ValuationStrategyService {
  /**
   * Quiénes quieren enterarse de una activación (20-ranking-alta-frecuencia, research #5). El
   * ranking ya depende de este módulo: llamarlo desde acá formaría un ciclo, así que se suscribe.
   */
  private readonly activatedListeners: StrategyActivatedListener[] = [];

  constructor(
    private readonly repository: ValuationStrategyRepository,
    private readonly logger: PinoLoggerService,
  ) {}

  onActivated(listener: StrategyActivatedListener): void {
    this.activatedListeners.push(listener);
  }

  async getActiveVersion(): Promise<StrategyWithVersion> {
    const active = await this.repository.findActive();
    if (!active) {
      throw new ConflictException({
        code: 'NO_ACTIVE_STRATEGY',
        message: 'No hay ninguna estrategia de valuación activa',
      });
    }
    return active;
  }

  async getVersionByKey(key: string): Promise<StrategyWithVersion> {
    const found = await this.repository.findByKey(key);
    if (!found) throw this.notFound(key);
    return found;
  }

  async list(): Promise<StrategyResponseDto[]> {
    const strategies = await this.repository.findAllWithCurrentVersion();
    return strategies.map(({ strategy, version }) => StrategyResponseDto.fromEntity(strategy, version));
  }

  async listVersions(key: string): Promise<StrategyVersionDto[]> {
    const versions = await this.repository.findVersions(key);
    if (!versions) throw this.notFound(key);
    return versions.map((version) => StrategyVersionDto.fromEntity(version));
  }

  async createVersion(key: string, dto: StrategyConfigDto): Promise<StrategyVersionDto> {
    const weights = instanceToPlain(dto.weights, { exposeUnsetFields: false }) as StrategyWeights;
    const config = { ...dto, weights };

    const errors = validateStrategyConfig(config);
    if (errors.length > 0) throw new BadRequestException(errors);

    const version = await this.repository.createVersion(key, config);
    if (!version) throw this.notFound(key);

    this.logger.event(LOG_CONTEXT, 'strategy version created', { strategy: key, version: version.version });
    return StrategyVersionDto.fromEntity(version);
  }

  async activate(key: string): Promise<StrategyResponseDto> {
    const activated = await this.repository.activate(key);
    if (!activated) throw this.notFound(key);

    this.logger.event(LOG_CONTEXT, 'strategy activated', {
      strategy: key,
      version: activated.version.version,
    });
    await this.notifyActivated(key);
    return StrategyResponseDto.fromEntity(activated.strategy, activated.version);
  }

  /** La activación ya está confirmada: un aviso que falla se loguea y no cambia la respuesta. */
  private async notifyActivated(key: string): Promise<void> {
    for (const listener of this.activatedListeners) {
      try {
        await listener(key);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.warn(`strategy activated listener failed: ${reason}`, LOG_CONTEXT);
      }
    }
  }

  private notFound(key: string): NotFoundException {
    return new NotFoundException(`Strategy ${key} not found`);
  }
}
