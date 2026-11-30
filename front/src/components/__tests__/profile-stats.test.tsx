import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileStats, type ProfileStatsView } from '../ProfileStats';
import { toProfileStatsView } from '../../services/profile-stats.mapper';
import { sampleStats } from '../../services/__tests__/profile-stats.fixture';
import type { ProfileStats as ApiProfileStats } from '../../services/profile.service';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const view = (overrides: Partial<ApiProfileStats> = {}): ProfileStatsView => toProfileStatsView(sampleStats(overrides));

type Props = Parameters<typeof ProfileStats>[0];

function render(props: Partial<Props> = {}) {
  const onRetry = props.onRetry ?? vi.fn();
  act(() =>
    root.render(
      <MemoryRouter>
        <ProfileStats stats={view()} loading={false} error={null} {...props} onRetry={onRetry} />
      </MemoryRouter>,
    ),
  );
  return onRetry;
}

const block = (title: string) => container.querySelector(`section[aria-label="${title}"]`);
const blockText = (title: string) => block(title)?.textContent ?? '';
const text = () => container.textContent ?? '';
const link = (label: string) => [...container.querySelectorAll('a')].find((a) => a.textContent === label);

/** 21-metricas-avanzadas: sección «Mis estadísticas» del perfil. */
describe('ProfileStats', () => {
  describe('estados (FR-020)', () => {
    it('mientras carga muestra el esqueleto y ningún número', () => {
      render({ stats: null, loading: true });
      expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
      expect(block('Resumen')).toBeNull();
    });

    it('si falla muestra el error y «Reintentar» vuelve a pedir', () => {
      const onRetry = render({ stats: null, error: 'No pudimos cargar tus estadísticas.' });
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('No pudimos cargar tus estadísticas.');
      const retry = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Reintentar')!;
      act(() => retry.click());
      expect(onRetry).toHaveBeenCalledTimes(1);
    });
  });

  describe('US1 resumen', () => {
    it('muestra patrimonio, resultado total, portfolio y saldo, en ese orden (SC-004)', () => {
      render();
      const labels = [...block('Resumen')!.querySelectorAll('dt')].map((dt) => dt.textContent);
      expect(labels).toEqual(['Patrimonio', 'Resultado total', 'Portfolio', 'Saldo']);
      expect(blockText('Resumen')).toContain('2.300 créditos');
      expect(blockText('Resumen')).toContain('1.400 créditos');
      expect(blockText('Resumen')).toContain('900 créditos');
      expect(blockText('Resumen')).toContain('3 cartas de 3 jugadores');
      expect(blockText('Resumen')).toContain('1 publicada a la venta');
    });

    it('la leyenda de cartas sin cotización solo aparece cuando hay', () => {
      render();
      expect(text()).not.toContain('sin cotización');
      render({ stats: view({ summary: { ...sampleStats().summary, unquotedCards: 2 } }) });
      expect(text()).toContain('2 cartas sin cotización (no suman valor)');
    });
  });

  describe('US2 resultados', () => {
    it('muestra el total sobre la entrega inicial, el no realizado y el realizado con signo', () => {
      render();
      expect(blockText('Resumen')).toContain('ganancia de 300 créditos (15,0 %)');
      expect(blockText('Resumen')).toContain('Sobre 2.000 créditos iniciales');
      expect(blockText('Ganancias y pérdidas')).toContain('sin cambios');
      expect(blockText('Ganancias y pérdidas')).toContain('ganancia de 150 créditos (75,0 %)');
    });

    it('un porcentaje nulo no muestra paréntesis', () => {
      const base = sampleStats().results;
      render({ stats: view({ results: { ...base, unrealized: { credits: -40, percent: null, includedCards: 1, excludedCards: 0 } } }) });
      expect(blockText('Ganancias y pérdidas')).toContain('pérdida de 40 créditos');
      expect(blockText('Ganancias y pérdidas')).not.toContain('pérdida de 40 créditos (');
    });

    it('avisa de las cartas o ventas sin valor de compra solo cuando las hay', () => {
      render();
      expect(text()).not.toContain('sin valor de compra');
      const base = sampleStats().results;
      render({
        stats: view({
          results: {
            ...base,
            unrealized: { ...base.unrealized, excludedCards: 2 },
            realized: { ...base.realized, excludedSales: 1 },
          },
        }),
      });
      expect(text()).toContain('No se cuentan 2 cartas ni 1 venta sin valor de compra');
    });

    it('informa lo gastado en sobres y lo que valían sus cartas (US2-5)', () => {
      render();
      expect(text()).toContain('Gastaste 1.000 créditos en sobres; sus cartas valían 1.200 créditos al abrirlos.');
    });
  });

  describe('US3 colección', () => {
    const rowsOf = (figureIndex: number) =>
      [...block('Mi colección')!.querySelectorAll('figure')[figureIndex].querySelectorAll('tbody tr')].map((tr) =>
        [...tr.children].map((cell) => cell.textContent),
      );

    it('la tabla de rareza tiene las cuatro filas con sus valores (FR-019)', () => {
      render();
      expect(rowsOf(0)).toEqual([
        ['Legendario (0)', '0'],
        ['Épico (1)', '800'],
        ['Raro (1)', '400'],
        ['Común (1)', '200'],
      ]);
    });

    it('la tabla de posición tiene las cinco filas', () => {
      render();
      expect(rowsOf(1)).toEqual([
        ['Arquero', '0', '0'],
        ['Defensor', '1', '200'],
        ['Mediocampista', '1', '400'],
        ['Delantero', '1', '800'],
        ['Sin posición', '0', '0'],
      ]);
    });

    it('lista las más valiosas con jugador, número, rareza y valor, y enlaza al inventario (FR-017)', () => {
      render();
      const valuable = [...block('Mi colección')!.querySelectorAll('ol')[0].querySelectorAll('li')];
      expect(valuable).toHaveLength(3);
      expect(valuable[0].textContent).toContain('Ezequiel Epico');
      expect(valuable[0].textContent).toContain('#7');
      expect(valuable[0].textContent).toContain('Épico');
      expect(valuable[0].textContent).toContain('800 créditos');
      expect(link('Ver inventario completo')?.getAttribute('href')).toBe('/inventory');
    });

    it('muestra subas y bajas con su signo', () => {
      render();
      const [, gainers, losers] = block('Mi colección')!.querySelectorAll('ol');
      expect(gainers.textContent).toContain('ganancia de 200 créditos (33,3 %)');
      expect(losers.textContent).toContain('pérdida de 100 créditos (20,0 %)');
    });

    it('sin cartas invita a abrir un sobre y no dibuja gráficos (FR-020)', () => {
      render({ stats: view({ summary: { ...sampleStats().summary, cards: 0 } }) });
      expect(blockText('Mi colección')).toContain('Todavía no tenés cartas.');
      expect(link('Abrir un sobre')?.getAttribute('href')).toBe('/packs');
      expect(block('Mi colección')!.querySelector('figure')).toBeNull();
    });
  });

  describe('US4 actividad', () => {
    it('muestra los tres conteos con sus créditos y desde cuándo opera', () => {
      render();
      const tiles = [...block('Actividad')!.querySelectorAll('dl > div')].map((tile) =>
        [...tile.children].map((cell) => cell.textContent),
      );
      expect(tiles).toEqual([
        ['Sobres abiertos', '4', '1.000 créditos gastados'],
        ['Cartas compradas', '2', '600 créditos gastados'],
        ['Cartas vendidas', '1', '350 créditos cobrados'],
      ]);
      expect(blockText('Actividad')).toContain('Operás desde el 2 de noviembre de 2026');
    });

    it('sin operaciones no muestra la fecha', () => {
      render({ stats: view({ activity: { ...sampleStats().activity, firstOperationAt: null } }) });
      expect(blockText('Actividad')).not.toContain('Operás desde');
    });
  });
});
