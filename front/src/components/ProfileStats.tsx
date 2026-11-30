import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AdminBarChart } from './AdminBarChart';
import { Button } from './Button';
import { SignedCredits } from './SignedCredits';

/**
 * Forma de los datos que dibuja la sección de estadísticas del perfil (21-metricas-avanzadas).
 * La declara el componente: `services/profile-stats.mapper.ts` traduce la respuesta del backend a
 * esta forma (constitución §7), así el componente no conoce la API.
 */
export interface SummaryView {
  balance: number;
  portfolioValue: number;
  netWorth: number;
  cards: number;
  distinctPlayers: number;
  listedCards: number;
  unquotedCards: number;
}

export interface SignedResultView {
  credits: number;
  percent: number | null;
  /** Cartas o ventas que quedaron fuera por no tener valor de adquisición. */
  excluded: number;
}

export interface ResultsView {
  total: { credits: number; percent: number | null; initialGrant: number };
  unrealized: SignedResultView;
  realized: SignedResultView;
  packs: { spent: number; zeroMomentValue: number };
}

export interface BucketView {
  key: string;
  label: string;
  cards: number;
  value: number;
}

export interface HighlightCardView {
  id: string;
  playerName: string;
  rarity: 'common' | 'rare' | 'epic' | 'legendary';
  rarityLabel: string;
  serial: number;
  currentValue: number;
  change: number | null;
  changePercent: number | null;
}

export interface CollectionView {
  byRarity: BucketView[];
  byPosition: BucketView[];
  mostValuable: HighlightCardView[];
  topGainers: HighlightCardView[];
  topLosers: HighlightCardView[];
}

export interface CountAndCreditsView {
  count: number;
  credits: number;
}

export interface ActivityView {
  packs: CountAndCreditsView;
  purchases: CountAndCreditsView;
  sales: CountAndCreditsView;
  firstOperationAt: string | null;
}

export interface ProfileStatsView {
  computedAt: string;
  summary: SummaryView;
  results: ResultsView;
  collection: CollectionView;
  activity: ActivityView;
}

interface ProfileStatsProps {
  stats: ProfileStatsView | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

/** Mismos colores de rareza que el panel de administración. */
const RARITY_COLORS: Record<string, string> = {
  common: '#94a3b8',
  rare: 'var(--color-neon-blue)',
  epic: '#c084fc',
  legendary: 'var(--color-gold-bright)',
};

const credits = (value: number) => `${value.toLocaleString('es-AR')} créditos`;
const count = (value: number, one: string, many: string) => `${value.toLocaleString('es-AR')} ${value === 1 ? one : many}`;

function Tile({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="bevel flex min-w-0 flex-col gap-1 bg-navy-card p-4">
      <dt className="text-xs text-slate-400">{label}</dt>
      <dd className="title-display break-words text-2xl text-slate-100">{children}</dd>
      {hint && <dd className="text-xs text-slate-400">{hint}</dd>}
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3" aria-label={title}>
      <h3 className="title-display text-base text-slate-200">{title}</h3>
      {children}
    </section>
  );
}

function CardList({ title, cards, signed, empty }: { title: string; cards: HighlightCardView[]; signed: boolean; empty: string }) {
  return (
    <div className="bevel flex min-w-0 flex-col gap-2 bg-navy-card p-4">
      <h4 className="title-display text-sm text-slate-200">{title}</h4>
      {cards.length === 0 ? (
        <p className="text-sm text-slate-400">{empty}</p>
      ) : (
        <ol className="flex flex-col gap-1 text-sm">
          {cards.map((card) => (
            <li key={card.id} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-white/5 pt-1 first:border-0 first:pt-0">
              <span className="text-slate-100">
                {card.playerName} <span className="text-slate-400">#{card.serial}</span>{' '}
                <span className="text-xs text-slate-400">{card.rarityLabel}</span>
              </span>
              {signed ? (
                <SignedCredits value={card.change} percent={card.changePercent} />
              ) : (
                <span className="text-gold-bright">{credits(card.currentValue)}</span>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Summary({ summary, total }: { summary: SummaryView; total: ResultsView['total'] }) {
  return (
    <Block title="Resumen">
      {/* Patrimonio, resultado total, portfolio y saldo primero: se ven sin desplazarse (SC-004). */}
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Patrimonio" hint="Saldo + portfolio">
          {credits(summary.netWorth)}
        </Tile>
        <Tile label="Resultado total" hint={`Sobre ${credits(total.initialGrant)} iniciales`}>
          <SignedCredits value={total.credits} percent={total.percent} />
        </Tile>
        <Tile label="Portfolio" hint="Tus cartas a la cotización vigente">
          {credits(summary.portfolioValue)}
        </Tile>
        <Tile label="Saldo">{credits(summary.balance)}</Tile>
      </dl>
      <p className="text-sm text-slate-300">
        {count(summary.cards, 'carta', 'cartas')} de {count(summary.distinctPlayers, 'jugador', 'jugadores')} ·{' '}
        {count(summary.listedCards, 'publicada', 'publicadas')} a la venta
        {summary.unquotedCards > 0 && (
          <span className="text-slate-400"> · {count(summary.unquotedCards, 'carta sin cotización', 'cartas sin cotización')} (no suman valor)</span>
        )}
      </p>
    </Block>
  );
}

function Results({ results }: { results: ResultsView }) {
  const { unrealized, realized, packs } = results;
  const excludedNotes = [
    unrealized.excluded > 0 && count(unrealized.excluded, 'carta', 'cartas'),
    realized.excluded > 0 && count(realized.excluded, 'venta', 'ventas'),
  ].filter(Boolean);

  return (
    <Block title="Ganancias y pérdidas">
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Tile label="De las cartas que tenés" hint="Cotización vigente contra lo que te costaron">
          <SignedCredits value={unrealized.credits} percent={unrealized.percent} />
        </Tile>
        <Tile label="De las cartas que vendiste" hint="Lo que cobraste contra lo que te costaron">
          <SignedCredits value={realized.credits} percent={realized.percent} />
        </Tile>
      </dl>
      {excludedNotes.length > 0 && (
        <p className="text-xs text-slate-400">
          No se cuentan {excludedNotes.join(' ni ')} sin valor de compra: el jugador no tenía cotización cuando la carta salió del sobre.
        </p>
      )}
      <p className="text-sm text-slate-300">
        Gastaste {credits(packs.spent)} en sobres; sus cartas valían {credits(packs.zeroMomentValue)} al abrirlos.
      </p>
    </Block>
  );
}

function Collection({ collection, cards }: { collection: CollectionView; cards: number }) {
  if (cards === 0) {
    return (
      <Block title="Mi colección">
        <div className="bevel flex flex-col items-start gap-2 bg-navy-card p-4">
          <p className="text-sm text-slate-300">Todavía no tenés cartas.</p>
          <Link to="/packs" className="text-sm text-neon-blue underline-offset-2 hover:underline">
            Abrir un sobre
          </Link>
        </div>
      </Block>
    );
  }

  const rarityData = collection.byRarity.map((bucket) => ({
    label: `${bucket.label} (${bucket.cards})`,
    value: bucket.value,
    color: RARITY_COLORS[bucket.key],
  }));

  return (
    <Block title="Mi colección">
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <AdminBarChart title="Valor por rareza" data={rarityData} valueLabel="Créditos" empty="Tus cartas no tienen cotización." />
        <figure className="bevel flex min-w-0 flex-col gap-3 bg-navy-card p-4">
          <figcaption className="title-display text-sm text-slate-200">Por posición</figcaption>
          <table className="w-full text-sm">
            <caption className="sr-only">Cartas y valor por posición</caption>
            <thead>
              <tr className="text-left text-xs text-slate-400">
                <th scope="col" className="font-normal">Posición</th>
                <th scope="col" className="text-right font-normal">Cartas</th>
                <th scope="col" className="text-right font-normal">Créditos</th>
              </tr>
            </thead>
            <tbody>
              {collection.byPosition.map((bucket) => (
                <tr key={bucket.key} className="border-t border-white/5">
                  <th scope="row" className="py-1 text-left font-normal text-slate-300">{bucket.label}</th>
                  <td className="py-1 text-right text-slate-100">{bucket.cards.toLocaleString('es-AR')}</td>
                  <td className="py-1 text-right text-slate-100">{bucket.value.toLocaleString('es-AR')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </figure>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <CardList title="Mis cartas más valiosas" cards={collection.mostValuable} signed={false} empty="Ninguna carta tiene cotización." />
        <CardList title="Las que más subieron" cards={collection.topGainers} signed empty="Ninguna subió desde que la tenés." />
        <CardList title="Las que más bajaron" cards={collection.topLosers} signed empty="Ninguna bajó desde que la tenés." />
      </div>
      <Link to="/inventory" className="self-start text-sm text-neon-blue underline-offset-2 hover:underline">
        Ver inventario completo
      </Link>
    </Block>
  );
}

function Activity({ activity }: { activity: ActivityView }) {
  return (
    <Block title="Actividad">
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Tile label="Sobres abiertos" hint={`${credits(activity.packs.credits)} gastados`}>
          {activity.packs.count.toLocaleString('es-AR')}
        </Tile>
        <Tile label="Cartas compradas" hint={`${credits(activity.purchases.credits)} gastados`}>
          {activity.purchases.count.toLocaleString('es-AR')}
        </Tile>
        <Tile label="Cartas vendidas" hint={`${credits(activity.sales.credits)} cobrados`}>
          {activity.sales.count.toLocaleString('es-AR')}
        </Tile>
      </dl>
      {activity.firstOperationAt && (
        <p className="text-sm text-slate-300">
          Operás desde el {new Date(activity.firstOperationAt).toLocaleDateString('es-AR', { dateStyle: 'long' })}.
        </p>
      )}
    </Block>
  );
}

/**
 * «Mis estadísticas» en el perfil (21-metricas-avanzadas FR-017 a FR-020): resumen, ganancias y
 * pérdidas, colección y actividad. Presentacional: sin red. Mientras carga o si falla, muestra su
 * propio estado sin afectar al resto del perfil.
 */
export function ProfileStats({ stats, loading, error, onRetry }: ProfileStatsProps) {
  return (
    <section aria-labelledby="profile-stats-title" className="mb-10 flex flex-col gap-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="profile-stats-title" className="title-display text-xl text-slate-100">
          Mis estadísticas
        </h2>
        {stats && !loading && (
          <p className="text-xs text-slate-400">
            Calculadas el {new Date(stats.computedAt).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}
          </p>
        )}
      </header>

      {loading ? (
        <div aria-busy="true" aria-label="Cargando estadísticas" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="bevel h-24 bg-navy-card motion-safe:animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div role="alert" className="bevel flex flex-col items-start gap-3 bg-navy-card p-4">
          <p className="text-sm text-error-red">{error}</p>
          <Button type="button" onClick={onRetry}>
            Reintentar
          </Button>
        </div>
      ) : stats ? (
        <>
          <Summary summary={stats.summary} total={stats.results.total} />
          <Results results={stats.results} />
          <Collection collection={stats.collection} cards={stats.summary.cards} />
          <Activity activity={stats.activity} />
        </>
      ) : null}
    </section>
  );
}
