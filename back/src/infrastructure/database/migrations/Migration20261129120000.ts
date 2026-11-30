import { Migration } from '@mikro-orm/migrations';

/**
 * Top preparado por corrida (20-ranking-alta-frecuencia, data-model §1): `quote_run_top` guarda los
 * jugadores más caros de cada corrida completada para que el ranking no ordene la corrida en cada
 * pedido. El `id` tiene default para que el ranking lo llene con un solo `insert … select`
 * (research #7); el índice único `(run_id, rank)` es el que usa su `on conflict do nothing`.
 *
 * El generador también propone borrar los índices, CHECK y triggers de migraciones anteriores que
 * no están declarados en las entidades: esas líneas no se incluyen a propósito, igual que en
 * `Migration20261031120000`. `.snapshot.json` se ajustó a mano solo con esta tabla.
 */
export class Migration20261129120000 extends Migration {

  override name = 'Migration20261129120000';

  override up(): void | Promise<void> {
    this.addSql(`create table "quote_run_top" ("id" uuid not null default gen_random_uuid(), "run_id" uuid not null, "rank" smallint not null, "player_id" uuid not null, "price" int not null, constraint "quote_run_top_pkey" primary key ("id"));`);
    this.addSql(`alter table "quote_run_top" add constraint "quote_run_top_rank_check" check ("rank" >= 1);`);
    this.addSql(`alter table "quote_run_top" add constraint "quote_run_top_run_rank_unique" unique ("run_id", "rank");`);
    this.addSql(`alter table "quote_run_top" add constraint "quote_run_top_run_player_unique" unique ("run_id", "player_id");`);
    this.addSql(`alter table "quote_run_top" add constraint "quote_run_top_run_id_foreign" foreign key ("run_id") references "quote_run" ("id") on delete cascade;`);
    this.addSql(`alter table "quote_run_top" add constraint "quote_run_top_player_id_foreign" foreign key ("player_id") references "player" ("id");`);
  }

  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "quote_run_top" cascade;`);
  }

}
