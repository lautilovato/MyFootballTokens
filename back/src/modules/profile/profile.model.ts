import { RARITIES } from '../player/player.model';
import type { Rarity } from '../player/player.model';

/**
 * Modelo de las estadísticas del perfil (21-metricas-avanzadas, data-model §3). Lógica pura: sin
 * Nest, sin base y sin caché. El service le pasa la foto que lee el repositorio y copia el
 * resultado al DTO; todos los bloques salen de las mismas filas, así que cuadran entre sí
 * (FR-014).
 */

export type Position = 'GK' | 'DF' | 'MF' | 'FW' | 'UNKNOWN';

/** Orden fijo de la distribución por posición (data-model §3). */
export const POSITIONS: Position[] = ['GK', 'DF', 'MF', 'FW', 'UNKNOWN'];

export const MOST_VALUABLE_SIZE = 5;
export const MOVERS_SIZE = 3;

/** Una carta actual del usuario (data-model §2). */
export interface HoldingRow {
  tokenId: string;
  serial: number;
  playerId: string;
  /** Solo para el desempate del top de valiosas. */
  playerName: string;
  position: Position;
  /** Rareza vigente del jugador. */
  rarity: Rarity;
  /** Cotización vigente; 0 = sin cotización. */
  currentPrice: number;
  /** Momento cero (sobre) o precio pagado (compra); null = sin valor (research #3). */
  acquisitionValue: number | null;
  listed: boolean;
}

/** Una venta del usuario, con la adquisición que la precedió (research #2). */
export interface SaleRow {
  tokenId: string;
  price: number;
  acquisitionValue: number | null;
}

export interface CountAndCredits {
  count: number;
  credits: number;
}

/** La foto de `ProfileRepository.loadSnapshot`, leída en una sola transacción (research #5). */
export interface ProfileSnapshot {
  computedAt: Date;
  balance: number;
  /** Monto de la entrega inicial; 0 si todavía no existe. */
  initialGrant: number;
  holdings: HoldingRow[];
  sales: SaleRow[];
  packs: { count: number; spent: number; zeroMomentValue: number };
  purchases: { count: number; spent: number };
  salesTotals: { count: number; earned: number };
  firstOperationAt: Date | null;
}

export interface ProfileSummary {
  balance: number;
  portfolioValue: number;
  netWorth: number;
  cards: number;
  distinctPlayers: number;
  listedCards: number;
  unquotedCards: number;
}

export interface UnrealizedResult {
  credits: number;
  percent: number | null;
  includedCards: number;
  excludedCards: number;
}

export interface RealizedResult {
  credits: number;
  percent: number | null;
  includedSales: number;
  excludedSales: number;
}

export interface TotalResult {
  credits: number;
  percent: number | null;
  initialGrant: number;
}

export interface ProfileResults {
  unrealized: UnrealizedResult;
  realized: RealizedResult;
  total: TotalResult;
  packs: { spent: number; zeroMomentValue: number };
}

export interface RarityBucket {
  rarity: Rarity;
  cards: number;
  value: number;
}

export interface PositionBucket {
  position: Position;
  cards: number;
  value: number;
}

/** Una carta destacada, antes de sumarle los datos del jugador (`PlayerService`). */
export interface HighlightRow {
  tokenId: string;
  serial: number;
  playerId: string;
  rarity: Rarity;
  currentValue: number;
  acquisitionValue: number | null;
  change: number | null;
  changePercent: number | null;
}

export interface ProfileCollection {
  byRarity: RarityBucket[];
  byPosition: PositionBucket[];
  mostValuable: HighlightRow[];
  topGainers: HighlightRow[];
  topLosers: HighlightRow[];
}

export interface ProfileActivity {
  packs: CountAndCredits;
  purchases: CountAndCredits;
  sales: CountAndCredits;
  firstOperationAt: Date | null;
}

export interface ProfileStats {
  computedAt: Date;
  summary: ProfileSummary;
  results: ProfileResults;
  collection: ProfileCollection;
  activity: ProfileActivity;
}

/**
 * `100 × result / base` con un decimal, redondeando la mitad hacia afuera del cero (research #8).
 * Nulo si la base es 0: un porcentaje infinito no se informa (Edge Cases).
 */
export function percentOf(result: number, base: number): number | null {
  if (base === 0) return null;
  const raw = (100 * result) / base;
  // El épsilon cubre cocientes como 1,05 que en binario quedan apenas por debajo de la mitad.
  const rounded = Math.sign(raw) * Math.round(Math.abs(raw) * 10 + 1e-9) / 10;
  return rounded === 0 ? 0 : rounded;
}

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

/** FR-004. */
export function summarize(snapshot: Pick<ProfileSnapshot, 'balance' | 'holdings'>): ProfileSummary {
  const { balance, holdings } = snapshot;
  const portfolioValue = sum(holdings.map((h) => h.currentPrice));
  return {
    balance,
    portfolioValue,
    netWorth: balance + portfolioValue,
    cards: holdings.length,
    distinctPlayers: new Set(holdings.map((h) => h.playerId)).size,
    listedCards: holdings.filter((h) => h.listed).length,
    unquotedCards: holdings.filter((h) => h.currentPrice === 0).length,
  };
}

/** Con cotización y con valor de adquisición: las únicas que entran en el resultado no realizado. */
function isMeasurable(holding: HoldingRow): holding is HoldingRow & { acquisitionValue: number } {
  return holding.currentPrice > 0 && holding.acquisitionValue !== null;
}

/** FR-006. */
export function unrealized(holdings: HoldingRow[]): UnrealizedResult {
  const included = holdings.filter(isMeasurable);
  const credits = sum(included.map((h) => h.currentPrice - h.acquisitionValue));
  return {
    credits,
    percent: percentOf(credits, sum(included.map((h) => h.acquisitionValue))),
    includedCards: included.length,
    excludedCards: holdings.filter((h) => h.currentPrice > 0 && h.acquisitionValue === null).length,
  };
}

/** FR-007. */
export function realized(sales: SaleRow[]): RealizedResult {
  const included = sales.filter((s): s is SaleRow & { acquisitionValue: number } => s.acquisitionValue !== null);
  const credits = sum(included.map((s) => s.price - s.acquisitionValue));
  return {
    credits,
    percent: percentOf(credits, sum(included.map((s) => s.acquisitionValue))),
    includedSales: included.length,
    excludedSales: sales.length - included.length,
  };
}

/** FR-008: todo lo ganado o perdido contra la entrega inicial. */
export function total(netWorth: number, initialGrant: number): TotalResult {
  const credits = netWorth - initialGrant;
  return { credits, percent: percentOf(credits, initialGrant), initialGrant };
}

/** FR-011: las cuatro rarezas siempre, de la más alta a la más baja. */
export function byRarity(holdings: HoldingRow[]): RarityBucket[] {
  return RARITIES.map((rarity) => {
    const cards = holdings.filter((h) => h.rarity === rarity);
    return { rarity, cards: cards.length, value: sum(cards.map((h) => h.currentPrice)) };
  });
}

/** FR-011: las cinco posiciones siempre. */
export function byPosition(holdings: HoldingRow[]): PositionBucket[] {
  return POSITIONS.map((position) => {
    const cards = holdings.filter((h) => h.position === position);
    return { position, cards: cards.length, value: sum(cards.map((h) => h.currentPrice)) };
  });
}

function toHighlight(holding: HoldingRow): HighlightRow {
  const measurable = isMeasurable(holding);
  return {
    tokenId: holding.tokenId,
    serial: holding.serial,
    playerId: holding.playerId,
    rarity: holding.rarity,
    currentValue: holding.currentPrice,
    acquisitionValue: holding.acquisitionValue,
    change: measurable ? holding.currentPrice - holding.acquisitionValue! : null,
    changePercent: measurable ? percentOf(holding.currentPrice - holding.acquisitionValue!, holding.acquisitionValue!) : null,
  };
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** FR-012: cotización desc, nombre del jugador asc, número asc. Solo cartas con cotización. */
export function mostValuable(holdings: HoldingRow[], size = MOST_VALUABLE_SIZE): HighlightRow[] {
  return holdings
    .filter((h) => h.currentPrice > 0)
    .sort(
      (a, b) =>
        b.currentPrice - a.currentPrice ||
        compareText(a.playerName, b.playerName) ||
        a.serial - b.serial ||
        compareText(a.tokenId, b.tokenId),
    )
    .slice(0, size)
    .map(toHighlight);
}

type Mover = HighlightRow & { change: number; changePercent: number };

function movers(holdings: HoldingRow[]): Mover[] {
  return holdings.filter(isMeasurable).map(toHighlight) as Mover[];
}

/** FR-012: diferencia desc, porcentaje desc, tokenId asc; solo diferencias positivas. */
export function topGainers(holdings: HoldingRow[], size = MOVERS_SIZE): HighlightRow[] {
  return movers(holdings)
    .filter((m) => m.change > 0)
    .sort((a, b) => b.change - a.change || b.changePercent - a.changePercent || compareText(a.tokenId, b.tokenId))
    .slice(0, size);
}

/** FR-012: diferencia asc, porcentaje asc, tokenId asc; solo diferencias negativas. */
export function topLosers(holdings: HoldingRow[], size = MOVERS_SIZE): HighlightRow[] {
  return movers(holdings)
    .filter((m) => m.change < 0)
    .sort((a, b) => a.change - b.change || a.changePercent - b.changePercent || compareText(a.tokenId, b.tokenId))
    .slice(0, size);
}

/** Todas las estadísticas de una foto. El service solo agrega los datos de los jugadores. */
export function buildProfileStats(snapshot: ProfileSnapshot): ProfileStats {
  const summary = summarize(snapshot);
  return {
    computedAt: snapshot.computedAt,
    summary,
    results: {
      unrealized: unrealized(snapshot.holdings),
      realized: realized(snapshot.sales),
      total: total(summary.netWorth, snapshot.initialGrant),
      packs: { spent: snapshot.packs.spent, zeroMomentValue: snapshot.packs.zeroMomentValue },
    },
    collection: {
      byRarity: byRarity(snapshot.holdings),
      byPosition: byPosition(snapshot.holdings),
      mostValuable: mostValuable(snapshot.holdings),
      topGainers: topGainers(snapshot.holdings),
      topLosers: topLosers(snapshot.holdings),
    },
    activity: {
      packs: { count: snapshot.packs.count, credits: snapshot.packs.spent },
      purchases: { count: snapshot.purchases.count, credits: snapshot.purchases.spent },
      sales: { count: snapshot.salesTotals.count, credits: snapshot.salesTotals.earned },
      firstOperationAt: snapshot.firstOperationAt,
    },
  };
}
