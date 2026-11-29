import { performance } from 'node:perf_hooks';
import { jest } from '@jest/globals';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { EntityManager } from '@mikro-orm/postgresql';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { TokensService } from '../src/modules/tokens/tokens.service';
import {
  type PlayerFixture,
  cleanAll,
  openPack,
  registerUser,
  resetCaches,
  seedPlayers,
  setCredits,
  syncStock,
} from './support/packs-fixtures';
import { grantTokens, operationsHistory, publish, purchase, withdraw } from './support/market-fixtures';
import { seedQuote } from './support/quote-fixtures';

jest.setTimeout(180_000);

/**
 * Jugadores sin reputación: quedan `reservado`, fuera de los sobres (08 FR-011), y `grantTokens`
 * se los da a un usuario de forma determinista con su precio de hoy como momento cero. «Pedro
 * Paquete» es el único elegible para los sobres.
 */
const PLAYERS: PlayerFixture[] = [
  { name: 'Cien', reputation: null, price: 100 },
  { name: 'Doscientos Cincuenta', reputation: null, price: 250 },
  { name: 'Cuatrocientos', reputation: null, price: 400 },
  { name: 'Sin Cotizar', reputation: null, price: 0 },
  { name: 'Pedro Paquete', reputation: 75, price: 400 },
  // SC-003: 5 × 100 cartas para el caso de rendimiento.
  ...Array.from({ length: 5 }, (_, i) => ({ name: `Volumen ${i + 1}`, reputation: null, price: 100 + i * 10 })),
];

const INITIAL_CREDITS = 2000;

/** 21-metricas-avanzadas — estadísticas del perfil (`GET /profile/stats`). */
describe('Profile stats (e2e)', () => {
  let app: INestApplication;
  let em: EntityManager;
  let ids: Map<string, string>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.init();
    em = app.get(EntityManager);
  });

  beforeEach(async () => {
    await cleanAll(em);
    ids = await seedPlayers(em, PLAYERS);
    await resetCaches(app);
    await app.get(TokensService).emitMissing();
  });

  afterAll(async () => {
    await cleanAll(em);
    await app.close();
  });

  const player = (name: string) => ids.get(name)!;

  function statsRequest(jwt?: string) {
    const req = request(app.getHttpServer()).get('/profile/stats');
    return jwt ? req.set('Authorization', `Bearer ${jwt}`) : req;
  }

  async function stats(jwt: string): Promise<any> {
    return (await statsRequest(jwt).expect(200)).body;
  }

  /** Cambia la cotización vigente del jugador, como una corrida nueva (espeja `base_value`). */
  async function quote(name: string, price: number) {
    await seedQuote(em, player(name), { price });
  }

  async function listAndSell(sellerJwt: string, buyerJwt: string, tokenId: string, price: number) {
    const { body: listing } = await publish(app, sellerJwt, { tokenId }).expect(201);
    return (await purchase(app, buyerJwt, { listingId: listing.id, acceptedPrice: price }).expect(201)).body;
  }

  // ------------------------------------------------------------ acceso (FR-001, FR-002)

  describe('acceso', () => {
    it('sin sesión responde 401 con ApiError (FR-001)', async () => {
      const res = await statsRequest().expect(401);
      expect(res.body).toMatchObject({ code: 'UNAUTHENTICATED' });
      expect(typeof res.body.correlationId).toBe('string');
    });

    it('con sesión responde 200 con el momento del cálculo (FR-016)', async () => {
      const ana = await registerUser(app, 'ana-acceso@profile.test');
      const body = await stats(ana.token);
      expect(new Date(body.computedAt).toISOString()).toBe(body.computedAt);
      expect(Math.abs(Date.now() - Date.parse(body.computedAt))).toBeLessThan(60_000);
    });
  });

  // ------------------------------------------------------------ US1 — resumen

  describe('US1 resumen', () => {
    it('usuario recién registrado: saldo inicial, portfolio 0 y todo en cero (US1-4, US4-2)', async () => {
      const ana = await registerUser(app, 'nueva@profile.test');
      const body = await stats(ana.token);

      expect(body.summary).toEqual({
        balance: INITIAL_CREDITS,
        portfolioValue: 0,
        netWorth: INITIAL_CREDITS,
        cards: 0,
        distinctPlayers: 0,
        listedCards: 0,
        unquotedCards: 0,
      });
      expect(body.results.total).toEqual({ credits: 0, percent: 0, initialGrant: INITIAL_CREDITS });
      expect(body.results.unrealized).toEqual({ credits: 0, percent: null, includedCards: 0, excludedCards: 0 });
      expect(body.collection.byRarity.map((b: any) => b.rarity)).toEqual(['legendary', 'epic', 'rare', 'common']);
      expect(body.collection.byPosition.map((b: any) => b.position)).toEqual(['GK', 'DF', 'MF', 'FW', 'UNKNOWN']);
      expect(body.collection.mostValuable).toEqual([]);
      expect(body.activity).toEqual({
        packs: { count: 0, credits: 0 },
        purchases: { count: 0, credits: 0 },
        sales: { count: 0, credits: 0 },
        firstOperationAt: null,
      });
    });

    it('cartas a 100, 250 y 400 más una sin cotización, saldo 500 (US1-1, US1-3)', async () => {
      const ana = await registerUser(app, 'ana-resumen@profile.test');
      for (const name of ['Cien', 'Doscientos Cincuenta', 'Cuatrocientos', 'Sin Cotizar']) {
        await grantTokens(em, ana.userId, player(name), 1);
      }
      await setCredits(em, ana.userId, 500);

      const body = await stats(ana.token);

      expect(body.summary).toEqual({
        balance: 500,
        portfolioValue: 750,
        netWorth: 1250,
        cards: 4,
        distinctPlayers: 4,
        listedCards: 0,
        unquotedCards: 1,
      });
    });

    it('cantidad de cartas y saldo coinciden con el inventario y el saldo (SC-002)', async () => {
      const ana = await registerUser(app, 'ana-sc2@profile.test');
      await grantTokens(em, ana.userId, player('Cien'), 3);
      await grantTokens(em, ana.userId, player('Cuatrocientos'), 2);

      const body = await stats(ana.token);
      const inventory = await request(app.getHttpServer()).get('/inventory').set('Authorization', `Bearer ${ana.token}`).expect(200);
      const credits = await request(app.getHttpServer()).get('/credits').set('Authorization', `Bearer ${ana.token}`).expect(200);

      expect(body.summary.cards).toBe(inventory.body.data.reduce((total: number, item: any) => total + item.count, 0));
      expect(body.summary.balance).toBe(credits.body.credits);
    });

    it('una carta publicada sigue en el portfolio; publicar y retirar no cambia su costo (US1-2, research #2)', async () => {
      const ana = await registerUser(app, 'ana-publica@profile.test');
      const [tokenId] = await grantTokens(em, ana.userId, player('Cien'), 1);
      await quote('Cien', 160);

      const { body: listing } = await publish(app, ana.token, { tokenId }).expect(201);
      const listed = await stats(ana.token);
      expect(listed.summary).toMatchObject({ listedCards: 1, portfolioValue: 160 });
      expect(listed.results.unrealized).toMatchObject({ credits: 60, percent: 60 });

      await withdraw(app, ana.token, listing.id).expect(200);
      const withdrawn = await stats(ana.token);
      expect(withdrawn.summary).toMatchObject({ listedCards: 0, portfolioValue: 160 });
      expect(withdrawn.results.unrealized).toMatchObject({ credits: 60, percent: 60 });
    });

    it('cada usuario ve solo lo suyo (FR-002, SC-005)', async () => {
      const ana = await registerUser(app, 'ana-solo@profile.test');
      const beto = await registerUser(app, 'beto-solo@profile.test');
      await grantTokens(em, ana.userId, player('Cuatrocientos'), 2);
      await grantTokens(em, beto.userId, player('Cien'), 1);

      const [forAna, forBeto] = await Promise.all([stats(ana.token), stats(beto.token)]);

      expect(forAna.summary).toMatchObject({ cards: 2, portfolioValue: 800 });
      expect(forBeto.summary).toMatchObject({ cards: 1, portfolioValue: 100 });
    });
  });

  // ------------------------------------------------------------ US2 — resultados

  describe('US2 resultados', () => {
    it('no realizado de una carta de sobre: 100 → 130 = +30 (+30 %) (US2-1)', async () => {
      const ana = await registerUser(app, 'ana-nr@profile.test');
      await grantTokens(em, ana.userId, player('Cien'), 1);
      await quote('Cien', 130);

      const body = await stats(ana.token);

      expect(body.results.unrealized).toEqual({ credits: 30, percent: 30, includedCards: 1, excludedCards: 0 });
    });

    it('compra, venta y recompra: no realizado, realizado y total cuadran (US2-2, US2-3, US2-4, Edge Cases)', async () => {
      const ana = await registerUser(app, 'ana-ciclo@profile.test');
      const beto = await registerUser(app, 'beto-ciclo@profile.test');
      const [tokenId] = await grantTokens(em, ana.userId, player('Doscientos Cincuenta'), 1);

      // Ana la obtuvo a 250 y se la vende a Beto a 350: +100 realizado.
      await quote('Doscientos Cincuenta', 350);
      await listAndSell(ana.token, beto.token, tokenId, 350);

      // Baja a 280: Beto, que pagó 350, pierde 70 (−20 %).
      await quote('Doscientos Cincuenta', 280);
      const betoAfterDrop = await stats(beto.token);
      expect(betoAfterDrop.results.unrealized).toEqual({ credits: -70, percent: -20, includedCards: 1, excludedCards: 0 });

      // Ana la recompra a 300 (el precio siempre es la cotización vigente): nueva adquisición.
      await quote('Doscientos Cincuenta', 300);
      await listAndSell(beto.token, ana.token, tokenId, 300);

      const forAna = await stats(ana.token);
      expect(forAna.results.realized).toEqual({ credits: 100, percent: 40, includedSales: 1, excludedSales: 0 });
      expect(forAna.results.unrealized).toEqual({ credits: 0, percent: 0, includedCards: 1, excludedCards: 0 });

      const forBeto = await stats(beto.token);
      expect(forBeto.results.realized).toEqual({ credits: -50, percent: -14.3, includedSales: 1, excludedSales: 0 });

      for (const body of [forAna, forBeto]) {
        expect(body.results.total.initialGrant).toBe(INITIAL_CREDITS);
        expect(body.results.total.credits).toBe(body.summary.netWorth - INITIAL_CREDITS);
      }
      // Ana: 2000 + 350 − 300 de saldo y la carta a 300 → +350.
      expect(forAna.summary).toMatchObject({ balance: 2050, portfolioValue: 300, netWorth: 2350 });
      expect(forAna.results.total).toEqual({ credits: 350, percent: 17.5, initialGrant: INITIAL_CREDITS });
    });

    it('una carta que salió sin cotización queda fuera del no realizado y de la venta (Edge Cases)', async () => {
      const ana = await registerUser(app, 'ana-sincosto@profile.test');
      const beto = await registerUser(app, 'beto-sincosto@profile.test');
      const [kept, sold] = await grantTokens(em, ana.userId, player('Sin Cotizar'), 2);
      await quote('Sin Cotizar', 500);
      await listAndSell(ana.token, beto.token, sold, 500);

      const body = await stats(ana.token);

      expect(kept).toBeDefined();
      expect(body.summary).toMatchObject({ cards: 1, portfolioValue: 500, unquotedCards: 0 });
      expect(body.results.unrealized).toEqual({ credits: 0, percent: null, includedCards: 0, excludedCards: 1 });
      expect(body.results.realized).toEqual({ credits: 0, percent: null, includedSales: 0, excludedSales: 1 });
    });

    it('lo gastado en sobres y el valor en momento cero de lo obtenido (US2-5, FR-009)', async () => {
      await syncStock(app);
      const carla = await registerUser(app, 'carla-sobre@profile.test');
      const { body: opening } = await openPack(app, carla.token, { type: 'common' }).expect(201);

      const body = await stats(carla.token);

      expect(body.results.packs).toEqual({
        spent: opening.price,
        zeroMomentValue: opening.cards.reduce((total: number, card: any) => total + card.quotePrice, 0),
      });
      expect(body.activity.packs).toEqual({ count: 1, credits: opening.price });
      expect(body.results.total.credits).toBe(body.summary.netWorth - INITIAL_CREDITS);
    });
  });

  // ------------------------------------------------------------ US3 — colección

  describe('US3 colección', () => {
    it('distribución por rareza y posición, valiosas, subas y bajas (US3-1 a US3-4, FR-014)', async () => {
      const fork = em.fork();
      const setPlayer = (name: string, reputation: number | null, position: string) =>
        fork.execute(`update "player" set "world_reputation" = ?, "position" = ? where "id" = ?`, [reputation, position, player(name)]);
      await setPlayer('Cien', 91, 'GK');
      await setPlayer('Doscientos Cincuenta', 85, 'DF');
      await setPlayer('Cuatrocientos', 72, 'FW');
      await setPlayer('Sin Cotizar', null, 'MF');

      const ana = await registerUser(app, 'ana-coleccion@profile.test');
      for (const name of ['Cien', 'Doscientos Cincuenta', 'Cuatrocientos', 'Sin Cotizar']) {
        await grantTokens(em, ana.userId, player(name), 1);
      }
      await quote('Cien', 150);
      await quote('Cuatrocientos', 300);

      const body = await stats(ana.token);
      const { collection, summary } = body;

      expect(collection.byRarity).toEqual([
        { rarity: 'legendary', cards: 1, value: 150 },
        { rarity: 'epic', cards: 1, value: 250 },
        { rarity: 'rare', cards: 1, value: 300 },
        { rarity: 'common', cards: 1, value: 0 },
      ]);
      expect(collection.byPosition).toEqual([
        { position: 'GK', cards: 1, value: 150 },
        { position: 'DF', cards: 1, value: 250 },
        { position: 'MF', cards: 1, value: 0 },
        { position: 'FW', cards: 1, value: 300 },
        { position: 'UNKNOWN', cards: 0, value: 0 },
      ]);
      expect(collection.byRarity.reduce((t: number, b: any) => t + b.value, 0)).toBe(summary.portfolioValue);

      expect(collection.mostValuable.map((c: any) => c.player.name)).toEqual(['Cuatrocientos', 'Doscientos Cincuenta', 'Cien']);
      expect(collection.mostValuable[0]).toMatchObject({ rarity: 'rare', currentValue: 300, acquisitionValue: 400 });
      expect(typeof collection.mostValuable[0].serial).toBe('number');

      expect(collection.topGainers).toHaveLength(1);
      expect(collection.topGainers[0]).toMatchObject({ change: 50, changePercent: 50, player: { name: 'Cien' } });
      expect(collection.topLosers).toHaveLength(1);
      expect(collection.topLosers[0]).toMatchObject({ change: -100, changePercent: -25, player: { name: 'Cuatrocientos' } });
    });
  });

  // ------------------------------------------------------------ US4 — actividad

  describe('US4 actividad', () => {
    it('sobres, compras y ventas coinciden con el historial (US4-1, SC-001)', async () => {
      await syncStock(app);
      const seller = await registerUser(app, 'vende@profile.test');
      const ana = await registerUser(app, 'ana-actividad@profile.test');
      const beto = await registerUser(app, 'beto-actividad@profile.test');

      const [first, second] = await grantTokens(em, seller.userId, player('Cien'), 2);
      await listAndSell(seller.token, ana.token, first, 100);
      await listAndSell(seller.token, ana.token, second, 100);
      await listAndSell(ana.token, beto.token, first, 100);
      const { body: opening } = await openPack(app, ana.token, { type: 'common' }).expect(201);

      const body = await stats(ana.token);
      const history = (await operationsHistory(app, ana.token, '?limit=100').expect(200)).body;
      const kinds = (kind: string) => history.data.filter((e: any) => e.kind === kind);

      expect(body.activity.packs).toEqual({ count: 1, credits: opening.price });
      expect(body.activity.purchases).toEqual({ count: kinds('compra').length, credits: 200 });
      expect(body.activity.sales).toEqual({ count: kinds('venta').length, credits: 100 });
      expect(body.activity.purchases.count).toBe(2);
      expect(body.activity.sales.count).toBe(1);
      const earliest = Math.min(...history.data.map((e: any) => Date.parse(e.at)));
      expect(Date.parse(body.activity.firstOperationAt)).toBe(earliest);
    });
  });

  // ------------------------------------------------------------ FR-015 — frescura

  describe('FR-015 frescura', () => {
    it('una operación propia o una cotización nueva se ven en la consulta siguiente', async () => {
      const ana = await registerUser(app, 'ana-fresca@profile.test');
      const beto = await registerUser(app, 'beto-fresca@profile.test');
      const [tokenId] = await grantTokens(em, ana.userId, player('Cien'), 1);
      expect((await stats(ana.token)).summary.portfolioValue).toBe(100);

      await quote('Cien', 170);
      expect((await stats(ana.token)).summary.portfolioValue).toBe(170);

      const { body: listing } = await publish(app, ana.token, { tokenId }).expect(201);
      expect((await stats(ana.token)).summary.listedCards).toBe(1);

      await withdraw(app, ana.token, listing.id).expect(200);
      expect((await stats(ana.token)).summary.listedCards).toBe(0);

      await listAndSell(ana.token, beto.token, tokenId, 170);
      const afterSale = await stats(ana.token);
      expect(afterSale.summary).toMatchObject({ cards: 0, balance: INITIAL_CREDITS + 170 });
      expect(afterSale.activity.sales.count).toBe(1);
      expect((await stats(beto.token)).activity.purchases.count).toBe(1);

      await syncStock(app);
      await openPack(app, ana.token, { type: 'common' }).expect(201);
      expect((await stats(ana.token)).activity.packs.count).toBe(1);
    });
  });

  // ------------------------------------------------------------ SC-003 — rendimiento

  describe('SC-003 rendimiento', () => {
    it('500 cartas: p95 de 20 pedidos < 1 s', async () => {
      const ana = await registerUser(app, 'ana-volumen@profile.test');
      for (let i = 1; i <= 5; i++) await grantTokens(em, ana.userId, player(`Volumen ${i}`), 100);

      const warmup = await stats(ana.token);
      expect(warmup.summary.cards).toBe(500);

      const times: number[] = [];
      for (let i = 0; i < 20; i++) {
        const started = performance.now();
        await stats(ana.token);
        times.push(performance.now() - started);
      }
      times.sort((a, b) => a - b);
      expect(times[18]).toBeLessThan(1000);
    });
  });
});
