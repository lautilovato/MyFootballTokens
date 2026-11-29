import { randomUUID } from 'node:crypto';
import { Entity, ManyToOne, PrimaryKey, Property, Unique } from '@mikro-orm/decorators/legacy';
import { Player } from './player.entity';
import { QuoteRun } from './quote-run.entity';

/**
 * Top preparado de una corrida completada (20-ranking-alta-frecuencia, data-model §1): los
 * jugadores más caros de la corrida, en orden, con el precio de esa corrida.
 *
 * Inmutable: se inserta una vez por corrida —al cerrarla o en el primer pedido que la necesita— y
 * nunca se actualiza. Los dos índices únicos garantizan a lo sumo un top por corrida y un jugador
 * por posición. Se borra solo en cascada con su corrida.
 */
@Entity()
@Unique({ name: 'quote_run_top_run_rank_unique', properties: ['run', 'rank'] })
@Unique({ name: 'quote_run_top_run_player_unique', properties: ['run', 'player'] })
export class QuoteRunTop {
  @PrimaryKey({ type: 'uuid' })
  id: string = randomUUID();

  @ManyToOne(() => QuoteRun, { deleteRule: 'cascade' })
  run!: QuoteRun;

  /** Posición en el ranking, desde 1. */
  @Property({ type: 'smallint' })
  rank!: number;

  @ManyToOne(() => Player)
  player!: Player;

  /** Copia de `player_quote.price` de esta corrida: el `marketValue` de la respuesta. */
  @Property({ type: 'integer' })
  price!: number;
}
