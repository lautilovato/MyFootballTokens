import { Injectable } from '@nestjs/common';
import { EntityManager } from '@mikro-orm/postgresql';
import { QuoteRun, QuoteRunStatus } from '../../infrastructure/database/entities/quote-run.entity';
import { TokenStatus } from '../../infrastructure/database/entities/token.entity';
import type { PreparedTopRow } from './ranking.model';

/**
 * Persistencia del ranking (13-ranking). Las cotizaciones y los tokens se leen, nunca se modifican;
 * la única tabla que escribe es el top preparado de cada corrida, `quote_run_top`
 * (20-ranking-alta-frecuencia research #7), que es inmutable.
 */
@Injectable()
export class RankingRepository {
  constructor(private readonly em: EntityManager) {}

  /** Última corrida completada de la estrategia, con cualquiera de sus versiones. */
  async findLatestCompletedRun(strategyId: string): Promise<QuoteRun | null> {
    return this.em.fork().findOne(
      QuoteRun,
      { status: QuoteRunStatus.COMPLETED, strategyVersion: { strategy: strategyId } },
      { orderBy: { finishedAt: 'desc' }, populate: ['strategyVersion'] },
    );
  }

  /**
   * Prepara el top de una corrida con una sola sentencia y devuelve cuántas filas insertó
   * (20-ranking-alta-frecuencia FR-012, FR-017). Son los más caros de una corrida, que cotiza a
   * todo el catálogo con estadísticas: no depende de que el jugador tenga cartas en circulación.
   * Los desempates dejan el orden estable y son los mismos de siempre (13-ranking FR-001).
   *
   * `on conflict do nothing` sobre `(run_id, rank)`: si el top ya existía —otro pedido u otra
   * instancia lo preparó antes— no inserta nada. Queda a lo sumo un top por corrida.
   */
  async prepareTop(runId: string, limit: number): Promise<number> {
    const rows = await this.em.execute<{ rank: number }[]>(
      `insert into "quote_run_top" ("run_id", "rank", "player_id", "price")
       select q."run_id",
              row_number() over (order by q."price" desc, q."score" desc, p."full_name" asc, p."id" asc),
              q."player_id",
              q."price"
         from "player_quote" q
         join "player" p on p."id" = q."player_id"
        where q."run_id" = ?
        order by q."price" desc, q."score" desc, p."full_name" asc, p."id" asc
        limit ?
       on conflict do nothing
       returning "rank"`,
      [runId, limit],
    );
    return rows.length;
  }

  /** El top preparado de una corrida, en orden. Vacío si todavía no se preparó. */
  async findPreparedTop(runId: string): Promise<PreparedTopRow[]> {
    const rows = await this.em.execute<{ player_id: string; price: number; rank: number }[]>(
      `select "player_id", "price", "rank" from "quote_run_top" where "run_id" = ? order by "rank"`,
      [runId],
    );
    return rows.map((row) => ({ playerId: row.player_id, price: Number(row.price), rank: Number(row.rank) }));
  }

  /** Mismo criterio que `cards.inCirculation` del panel de administración: tokens de usuarios. */
  async countInCirculation(playerIds: string[]): Promise<Map<string, number>> {
    if (playerIds.length === 0) return new Map();

    const rows = await this.em.execute<{ player_id: string; count: number }[]>(
      `select "player_id", count(*)::int as "count"
         from "token"
        where "status" = ? and "player_id" in (${playerIds.map(() => '?').join(', ')})
        group by "player_id"`,
      [TokenStatus.OWNED, ...playerIds],
    );
    return new Map(rows.map((row) => [row.player_id, Number(row.count)]));
  }
}
