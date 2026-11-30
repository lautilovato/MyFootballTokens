import type { PlayerCardDto } from '../player/dto/player-response.dto';
import { CURRENT_RANKING_KEY, RANKING_TTL_MS, buildEntries, entriesCacheKey } from './ranking.model';

const card = (id: string, name: string) => ({ id, name, marketValue: 1 }) as unknown as PlayerCardDto;

describe('ranking.model (20-ranking-alta-frecuencia)', () => {
  it('claves y vencimiento de las entradas de caché (data-model §2)', () => {
    expect(CURRENT_RANKING_KEY).toBe('ranking:current');
    expect(entriesCacheKey('run-1')).toBe('ranking:entries:run-1');
    expect(RANKING_TTL_MS).toBe(60_000);
  });

  describe('buildEntries', () => {
    const cards = new Map([
      ['a', card('a', 'Ana Alta')],
      ['b', card('b', 'Beto Bajo')],
    ]);

    it('respeta el orden del top y usa su precio como marketValue (13-ranking FR-002)', () => {
      const entries = buildEntries(
        [
          { playerId: 'b', price: 900, rank: 1 },
          { playerId: 'a', price: 100, rank: 2 },
        ],
        cards,
        new Map([['b', 3]]),
      );

      expect(entries.map((entry) => [entry.rank, entry.player.name, entry.player.marketValue, entry.inCirculation])).toEqual([
        [1, 'Beto Bajo', 900, 3],
        [2, 'Ana Alta', 100, 0],
      ]);
    });

    it('un top vacío da entradas vacías', () => {
      expect(buildEntries([], cards, new Map())).toEqual([]);
    });
  });
});
