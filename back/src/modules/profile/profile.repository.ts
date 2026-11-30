import { Injectable } from '@nestjs/common';
import { IsolationLevel } from '@mikro-orm/core';
import { EntityManager } from '@mikro-orm/postgresql';
import { currentPriceSql, raritySqlCase } from '../player/player.model';
import type { Rarity } from '../player/player.model';
import type { HoldingRow, Position, ProfileSnapshot, SaleRow } from './profile.model';

type Tx = EntityManager;

/** Rareza vigente del jugador, con el mismo criterio que el mercado y el inventario. */
const RARITY = raritySqlCase('p."world_reputation"', 'common');

/**
 * Último evento de adquisición de un token hacia un usuario: la entrega en un sobre (con la
 * cotización del momento cero) o la compra (con el precio pagado) (research #2).
 *
 * El filtro por `type` es obligatorio: `puesta_en_venta` y `retiro_de_venta` también tienen
 * `to_owner_id` = el vendedor, porque el token no cambia de dueño. Sin el filtro, publicar y retirar
 * una carta reemplazaría su costo por la cotización de ese día.
 */
const ACQUISITION_TYPES = `('entrega_en_sobre', 'venta')`;

/**
 * Lectura de las estadísticas del perfil (21-metricas-avanzadas). Solo lee: saldo, cartas,
 * eventos de token, compras, aperturas y la entrega inicial. No escribe nada.
 */
@Injectable()
export class ProfileRepository {
  constructor(private readonly em: EntityManager) {}

  /**
   * Una sola foto de la base (FR-014, research #5): si no, una compra en el medio desarmaría la
   * cuenta del patrimonio o de la distribución. Mismo criterio que `AdminRepository.loadSnapshot`.
   */
  async loadSnapshot(userId: string): Promise<ProfileSnapshot> {
    return this.em.transactional(
      async (tx) => ({
        ...(await this.loadAccount(tx, userId)),
        holdings: await this.loadHoldings(tx, userId),
        sales: await this.loadSales(tx, userId),
        ...(await this.loadActivity(tx, userId)),
      }),
      { isolationLevel: IsolationLevel.REPEATABLE_READ, readOnly: true },
    );
  }

  private async loadAccount(tx: Tx, userId: string): Promise<Pick<ProfileSnapshot, 'computedAt' | 'balance' | 'initialGrant'>> {
    const [row] = await tx.execute<{ credits: number; computed_at: Date; initial_grant: number }[]>(
      `select u."credits", now() as "computed_at",
              coalesce((select sum(m."amount") from "credit_movement" m
                         where m."user_id" = u."id" and m."type" = 'entrega_inicial'), 0)::int as "initial_grant"
         from "user" u
        where u."id" = ?`,
      [userId],
    );
    return {
      computedAt: new Date(row.computed_at),
      balance: Number(row.credits),
      initialGrant: Number(row.initial_grant),
    };
  }

  /** Cartas actuales (las del inventario, 14-detalle-inventario) con precio y costo. */
  private async loadHoldings(tx: Tx, userId: string): Promise<HoldingRow[]> {
    const rows = await tx.execute<
      {
        id: string;
        serial: number;
        player_id: string;
        full_name: string;
        position: Position;
        rarity: Rarity;
        current_price: number;
        acquisition_value: number | null;
        listed: boolean;
      }[]
    >(
      `select t."id", t."serial", t."player_id", p."full_name", p."position",
              ${RARITY.sql} as "rarity", ${currentPriceSql('p')} as "current_price",
              acq."quote_price" as "acquisition_value", (l."id" is not null) as "listed"
         from "token" t
         join "player" p on p."id" = t."player_id"
         left join "listing" l on l."token_id" = t."id" and l."status" = 'activa'
         left join lateral (
           select e."quote_price" from "token_event" e
            where e."token_id" = t."id" and e."to_owner_id" = ? and e."type" in ${ACQUISITION_TYPES}
            order by e."created_at" desc, e."id" desc
            limit 1
         ) acq on true
        where t."owner_id" = ? and t."status" = 'de_usuario'`,
      [...RARITY.params, userId, userId],
    );
    return rows.map((r) => ({
      tokenId: r.id,
      serial: Number(r.serial),
      playerId: r.player_id,
      playerName: r.full_name,
      position: r.position,
      rarity: r.rarity,
      currentPrice: Number(r.current_price),
      acquisitionValue: r.acquisition_value === null ? null : Number(r.acquisition_value),
      listed: Boolean(r.listed),
    }));
  }

  /** Ventas del usuario con la adquisición que precedió a cada una (Edge Case «vuelta a comprar»). */
  private async loadSales(tx: Tx, userId: string): Promise<SaleRow[]> {
    const rows = await tx.execute<{ token_id: string; price: number; acquisition_value: number | null }[]>(
      `select tp."token_id", tp."price", acq."quote_price" as "acquisition_value"
         from "token_purchase" tp
         left join lateral (
           select e."quote_price" from "token_event" e
            where e."token_id" = tp."token_id" and e."to_owner_id" = ? and e."type" in ${ACQUISITION_TYPES}
              and e."created_at" < tp."created_at"
            order by e."created_at" desc, e."id" desc
            limit 1
         ) acq on true
        where tp."seller_id" = ?`,
      [userId, userId],
    );
    return rows.map((r) => ({
      tokenId: r.token_id,
      price: Number(r.price),
      acquisitionValue: r.acquisition_value === null ? null : Number(r.acquisition_value),
    }));
  }

  /** Sobres, compras y ventas (US4) y el valor en momento cero de lo obtenido en sobres (FR-009). */
  private async loadActivity(
    tx: Tx,
    userId: string,
  ): Promise<Pick<ProfileSnapshot, 'packs' | 'purchases' | 'salesTotals' | 'firstOperationAt'>> {
    const [row] = await tx.execute<
      {
        packs: number;
        packs_spent: number;
        zero_moment: number;
        packs_first: Date | null;
        purchases: number;
        purchases_spent: number;
        purchases_first: Date | null;
        sales: number;
        sales_earned: number;
        sales_first: Date | null;
      }[]
    >(
      `select po."packs", po."packs_spent", po."packs_first",
              (select coalesce(sum(poc."quote_price"), 0)::int
                 from "pack_opening_card" poc
                 join "pack_opening" o on o."id" = poc."opening_id"
                where o."user_id" = ?) as "zero_moment",
              b."purchases", b."purchases_spent", b."purchases_first",
              s."sales", s."sales_earned", s."sales_first"
         from (select count(*)::int as "packs", coalesce(sum("price"), 0)::int as "packs_spent", min("created_at") as "packs_first"
                 from "pack_opening" where "user_id" = ?) po,
              (select count(*)::int as "purchases", coalesce(sum("price"), 0)::int as "purchases_spent", min("created_at") as "purchases_first"
                 from "token_purchase" where "buyer_id" = ?) b,
              (select count(*)::int as "sales", coalesce(sum("price"), 0)::int as "sales_earned", min("created_at") as "sales_first"
                 from "token_purchase" where "seller_id" = ?) s`,
      [userId, userId, userId, userId],
    );
    const firsts = [row.packs_first, row.purchases_first, row.sales_first]
      .filter((d): d is Date => d !== null)
      .map((d) => new Date(d));
    return {
      packs: { count: Number(row.packs), spent: Number(row.packs_spent), zeroMomentValue: Number(row.zero_moment) },
      purchases: { count: Number(row.purchases), spent: Number(row.purchases_spent) },
      salesTotals: { count: Number(row.sales), earned: Number(row.sales_earned) },
      firstOperationAt: firsts.length === 0 ? null : new Date(Math.min(...firsts.map((d) => d.getTime()))),
    };
  }
}
