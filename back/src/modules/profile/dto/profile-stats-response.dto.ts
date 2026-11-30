import { ApiProperty } from '@nestjs/swagger';
import { PlayerPosition } from '../../../infrastructure/database/entities/player.entity';
import { PlayerCardDto } from '../../player/dto/player-response.dto';
import type { Rarity } from '../../player/player.model';
import type { Position } from '../profile.model';

/**
 * Respuesta de `GET /profile/stats` (21-metricas-avanzadas, contracts/profile-stats.openapi.yaml).
 * Los créditos son enteros; los porcentajes tienen un decimal y son nulos cuando la base es 0.
 */

const RARITY_ENUM = ['common', 'rare', 'epic', 'legendary'];
const PERCENT = { type: Number, nullable: true, description: 'Un decimal; nulo si la base es 0' } as const;
const COUNT = { type: 'integer', minimum: 0 } as const;

/** FR-004. `netWorth = balance + portfolioValue`. */
export class ProfileSummaryDto {
  @ApiProperty({ ...COUNT, description: 'Saldo de créditos' })
  balance!: number;

  @ApiProperty({ ...COUNT, description: 'Suma de la cotización vigente de cada carta' })
  portfolioValue!: number;

  @ApiProperty({ ...COUNT, description: 'Saldo + portfolio' })
  netWorth!: number;

  @ApiProperty({ ...COUNT, description: 'Cartas del usuario (las del inventario)' })
  cards!: number;

  @ApiProperty({ ...COUNT })
  distinctPlayers!: number;

  @ApiProperty({ ...COUNT, description: 'Cartas con publicación activa; siguen contando en el portfolio' })
  listedCards!: number;

  @ApiProperty({ ...COUNT, description: 'Cartas de jugadores sin cotización vigente; no suman valor' })
  unquotedCards!: number;
}

/** FR-006. Cartas actuales con cotización y valor de adquisición. */
export class UnrealizedResultDto {
  @ApiProperty({ type: 'integer', description: 'Σ (cotización vigente − valor de adquisición)' })
  credits!: number;

  @ApiProperty(PERCENT)
  percent!: number | null;

  @ApiProperty({ ...COUNT })
  includedCards!: number;

  @ApiProperty({ ...COUNT, description: 'Con cotización pero sin valor de adquisición' })
  excludedCards!: number;
}

/** FR-007. Ventas del usuario. */
export class RealizedResultDto {
  @ApiProperty({ type: 'integer', description: 'Σ (precio cobrado − valor de adquisición)' })
  credits!: number;

  @ApiProperty(PERCENT)
  percent!: number | null;

  @ApiProperty({ ...COUNT })
  includedSales!: number;

  @ApiProperty({ ...COUNT, description: 'Ventas de cartas sin valor de adquisición' })
  excludedSales!: number;
}

/** FR-008. `credits = netWorth − initialGrant`. */
export class TotalResultDto {
  @ApiProperty({ type: 'integer' })
  credits!: number;

  @ApiProperty(PERCENT)
  percent!: number | null;

  @ApiProperty({ ...COUNT, description: 'Créditos de la entrega inicial' })
  initialGrant!: number;
}

/** FR-009. */
export class PacksResultDto {
  @ApiProperty({ ...COUNT, description: 'Créditos gastados en sobres' })
  spent!: number;

  @ApiProperty({ ...COUNT, description: 'Cotización en el momento cero de las cartas obtenidas de sobres' })
  zeroMomentValue!: number;
}

export class ProfileResultsDto {
  @ApiProperty({ type: UnrealizedResultDto })
  unrealized!: UnrealizedResultDto;

  @ApiProperty({ type: RealizedResultDto })
  realized!: RealizedResultDto;

  @ApiProperty({ type: TotalResultDto })
  total!: TotalResultDto;

  @ApiProperty({ type: PacksResultDto })
  packs!: PacksResultDto;
}

export class RarityBucketDto {
  @ApiProperty({ enum: RARITY_ENUM })
  rarity!: Rarity;

  @ApiProperty({ ...COUNT })
  cards!: number;

  @ApiProperty({ ...COUNT })
  value!: number;
}

export class PositionBucketDto {
  @ApiProperty({ enum: PlayerPosition })
  position!: Position;

  @ApiProperty({ ...COUNT })
  cards!: number;

  @ApiProperty({ ...COUNT })
  value!: number;
}

/** Una carta destacada de la colección (FR-012). */
export class HighlightCardDto {
  @ApiProperty({ format: 'uuid' })
  tokenId!: string;

  @ApiProperty({ minimum: 1, maximum: 100, description: 'Número de carta (15)' })
  serial!: number;

  @ApiProperty({ enum: RARITY_ENUM, description: 'Rareza vigente' })
  rarity!: Rarity;

  @ApiProperty({ type: PlayerCardDto })
  player!: PlayerCardDto;

  @ApiProperty({ ...COUNT })
  currentValue!: number;

  @ApiProperty({ type: Number, nullable: true })
  acquisitionValue!: number | null;

  @ApiProperty({ type: Number, nullable: true, description: 'currentValue − acquisitionValue' })
  change!: number | null;

  @ApiProperty(PERCENT)
  changePercent!: number | null;
}

export class ProfileCollectionDto {
  @ApiProperty({
    type: [RarityBucketDto],
    description: 'FR-011. Siempre las cuatro, en orden legendary, epic, rare, common.',
  })
  byRarity!: RarityBucketDto[];

  @ApiProperty({
    type: [PositionBucketDto],
    description: 'FR-011. Siempre las cinco, en orden GK, DF, MF, FW, UNKNOWN.',
  })
  byPosition!: PositionBucketDto[];

  @ApiProperty({ type: [HighlightCardDto], description: 'Hasta 5; cotización vigente desc, nombre asc, número asc.' })
  mostValuable!: HighlightCardDto[];

  @ApiProperty({ type: [HighlightCardDto], description: 'Hasta 3 con diferencia > 0; diferencia desc, porcentaje desc, tokenId asc.' })
  topGainers!: HighlightCardDto[];

  @ApiProperty({ type: [HighlightCardDto], description: 'Hasta 3 con diferencia < 0; diferencia asc, porcentaje asc, tokenId asc.' })
  topLosers!: HighlightCardDto[];
}

export class CountAndCreditsDto {
  @ApiProperty({ ...COUNT })
  count!: number;

  @ApiProperty({ ...COUNT, description: 'Gastados (sobres, compras) o cobrados (ventas)' })
  credits!: number;
}

/** FR-013. */
export class ProfileActivityDto {
  @ApiProperty({ type: CountAndCreditsDto })
  packs!: CountAndCreditsDto;

  @ApiProperty({ type: CountAndCreditsDto })
  purchases!: CountAndCreditsDto;

  @ApiProperty({ type: CountAndCreditsDto })
  sales!: CountAndCreditsDto;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Primera apertura, compra o venta; nula si no operó' })
  firstOperationAt!: Date | null;
}

export class ProfileStatsDto {
  @ApiProperty({ type: String, format: 'date-time', description: 'Momento de la lectura (FR-016)' })
  computedAt!: Date;

  @ApiProperty({ type: ProfileSummaryDto })
  summary!: ProfileSummaryDto;

  @ApiProperty({ type: ProfileResultsDto })
  results!: ProfileResultsDto;

  @ApiProperty({ type: ProfileCollectionDto })
  collection!: ProfileCollectionDto;

  @ApiProperty({ type: ProfileActivityDto })
  activity!: ProfileActivityDto;
}
