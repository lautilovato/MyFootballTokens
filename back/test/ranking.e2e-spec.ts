import { jest } from '@jest/globals';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { EntityManager } from '@mikro-orm/postgresql';
import type { Keyv } from 'keyv';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { RankingRepository } from '../src/modules/ranking/ranking.repository';
import { RANKING_SIZE, RankingService } from '../src/modules/ranking/ranking.service';
import { TokensService } from '../src/modules/tokens/tokens.service';
import { ValuationStrategyService } from '../src/modules/valuation-strategy/valuation-strategy.service';
import { APP_CACHE_KEYV, AppCache } from '../src/shared/cache/app-cache.service';
import { MetricsService } from '../src/shared/metrics/metrics.service';
import { type PlayerFixture, cleanAll, registerUser, resetCaches, seedPlayers } from './support/packs-fixtures';
import { grantTokens, insertPlatformListing, publish } from './support/market-fixtures';
import { seedQuote } from './support/quote-fixtures';

jest.setTimeout(180_000);

const STRATEGY = 'performance';
const OTHER_STRATEGY = 'prestige';

/** Más jugadores de los que entran en el top, todos con el mismo precio en su test. */
const TIED_NAMES = Array.from({ length: RANKING_SIZE + 2 }, (_, i) => `Jugador ${String(i).padStart(2, '0')}`);

/** Sin reputación quedan `reservado`, y `grantTokens` puede dárselos a un usuario. */
const PLAYERS: PlayerFixture[] = ['Ana Alta', 'Beto Bajo', 'Ciro Medio', ...TIED_NAMES].map((name) => ({
  name,
  reputation: null,
  price: 0,
}));

/** 13-ranking — top de jugadores según la estrategia activa. */
describe('Ranking (e2e)', () => {
  let app: INestApplication;
  let em: EntityManager;
  let ids: Map<string, string>;
  let token: string;
  let userId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.init();
    // Escuchando de antemano: si no, supertest abre y cierra un servidor por pedido y, con 100 pedidos
    // simultáneos, el cierre del primero corta las conexiones de los demás (ECONNRESET).
    await app.listen(0);
    em = app.get(EntityManager);
  });

  beforeEach(async () => {
    await cleanAll(em);
    ids = await seedPlayers(em, PLAYERS);
    await resetCaches(app);
    await app.get(TokensService).emitMissing();
    await app.get(ValuationStrategyService).activate(STRATEGY);
    ({ token, userId } = await registerUser(app, 'ranking@e2e.test'));
  });

  afterAll(async () => {
    await app.get(ValuationStrategyService).activate(STRATEGY);
    await cleanAll(em);
    await app.close();
  });

  const player = (name: string) => ids.get(name)!;
  const getRanking = () => request(app.getHttpServer()).get('/ranking/players').set('Authorization', `Bearer ${token}`);

  /**
   * Una corrida de la estrategia con un precio por jugador. Se siembra directo en la base, sin
   * pasar por QuotesService: por eso borra el ranking vigente, como haría el aviso de una corrida
   * real (20-ranking-alta-frecuencia). El top queda sin preparar, como una corrida anterior a la
   * feature (FR-017).
   */
  async function seedRun(strategyKey: string, prices: Record<string, number>, calculatedAt = new Date(), mirror = true) {
    let runId: string | undefined;
    for (const [name, price] of Object.entries(prices)) {
      ({ runId } = await seedQuote(em, player(name), { price, strategyKey, calculatedAt, runId, mirror }));
    }
    await app.get(RankingService).invalidateCurrent();
  }

  it('exige sesión', async () => {
    await request(app.getHttpServer()).get('/ranking/players').expect(401);
  });

  it('ordena del más caro al más barato, tengan o no cartas en circulación (FR-001, FR-003)', async () => {
    await seedRun(STRATEGY, { 'Beto Bajo': 100, 'Ana Alta': 900, 'Ciro Medio': 500 });

    const { body } = await getRanking().expect(200);

    expect(body.strategy).toMatchObject({ key: STRATEGY, version: 1 });
    expect(body.calculatedAt).toEqual(expect.any(String));
    expect(body.data.map((entry: { rank: number; player: { name: string; marketValue: number } }) => [entry.rank, entry.player.name, entry.player.marketValue])).toEqual([
      [1, 'Ana Alta', 900],
      [2, 'Ciro Medio', 500],
      [3, 'Beto Bajo', 100],
    ]);
    expect(body.data.every((entry: { inCirculation: number }) => entry.inCirculation === 0)).toBe(true);
  });

  it('corta el top y desempata de forma estable (FR-001)', async () => {
    await seedRun(STRATEGY, Object.fromEntries(TIED_NAMES.map((name) => [name, 700])));

    const { body } = await getRanking().expect(200);
    expect(body.data.map((entry: { player: { name: string } }) => entry.player.name)).toEqual(TIED_NAMES.slice(0, RANKING_SIZE));
  });

  it('el detalle del jugador usa el mismo conteo que el ranking (15-numero-de-carta FR-005)', async () => {
    const detail = (name: string) =>
      request(app.getHttpServer()).get(`/players/${player(name)}`).set('Authorization', `Bearer ${token}`).expect(200);
    await grantTokens(em, userId, player('Ana Alta'), 3);

    expect((await detail('Ana Alta')).body.inCirculation).toBe(3);
    expect((await detail('Beto Bajo')).body.inCirculation).toBe(0);
  });

  it('cuenta las cartas de usuarios, a la venta o no, y solo esas (FR-005)', async () => {
    await seedRun(STRATEGY, { 'Ana Alta': 900, 'Beto Bajo': 100 });
    const [listed] = await grantTokens(em, userId, player('Ana Alta'), 3);
    await publish(app, token, { tokenId: listed }).expect(201);

    const [, , , platformToken] = await em.fork().execute<{ id: string }[]>(
      `select "id" from "token" where "player_id" = ? order by "serial" limit 4`,
      [player('Beto Bajo')],
    );
    await insertPlatformListing(em, platformToken.id);

    const { body } = await getRanking().expect(200);
    expect(body.data.map((entry: { inCirculation: number }) => entry.inCirculation)).toEqual([3, 0]);
  });

  it('usa la corrida de la estrategia activa, aunque la última sea de otra (FR-002)', async () => {
    const earlier = new Date(Date.now() - 86_400_000);
    await seedRun(STRATEGY, { 'Ana Alta': 900, 'Beto Bajo': 100 }, earlier);
    await seedRun(OTHER_STRATEGY, { 'Ana Alta': 200, 'Beto Bajo': 800 });

    const { body } = await getRanking().expect(200);

    expect(body.strategy.key).toBe(STRATEGY);
    expect(body.data.map((entry: { player: { name: string; marketValue: number } }) => [entry.player.name, entry.player.marketValue])).toEqual([
      ['Ana Alta', 900],
      ['Beto Bajo', 100],
    ]);
  });

  it('cambia apenas se activa otra estrategia ya calculada (FR-002)', async () => {
    await seedRun(STRATEGY, { 'Ana Alta': 900, 'Beto Bajo': 100 }, new Date(Date.now() - 86_400_000));
    await seedRun(OTHER_STRATEGY, { 'Ana Alta': 200, 'Beto Bajo': 800 });
    await getRanking().expect(200);

    await app.get(ValuationStrategyService).activate(OTHER_STRATEGY);

    const { body } = await getRanking().expect(200);
    expect(body.strategy.key).toBe(OTHER_STRATEGY);
    expect(body.data[0].player.name).toBe('Beto Bajo');
  });

  it('sin corridas de la estrategia activa, el ranking está vacío (FR-007)', async () => {
    await seedRun(OTHER_STRATEGY, { 'Ana Alta': 900 });

    const { body } = await getRanking().expect(200);

    expect(body.strategy.key).toBe(STRATEGY);
    expect(body.calculatedAt).toBeNull();
    expect(body.data).toEqual([]);
  });

  /** 20-ranking-alta-frecuencia: con Redis, sin consultas en un acierto y sin estampidas. */
  describe('alta frecuencia con caché (20-ranking-alta-frecuencia US2)', () => {
    afterEach(() => jest.restoreAllMocks());

    /** Como `seedRun`, pero devuelve el id de la corrida. */
    async function seedRunId(strategyKey: string, prices: Record<string, number>, calculatedAt = new Date()): Promise<string> {
      let runId: string | undefined;
      for (const [name, price] of Object.entries(prices)) {
        ({ runId } = await seedQuote(em, player(name), { price, strategyKey, calculatedAt, runId }));
      }
      // Sin invalidar: el caso prueba que onRunCompleted actualiza el ranking vigente solo.
      return runId!;
    }

    const preparedRows = async (runId: string) =>
      Number((await em.fork().execute<{ count: number }[]>(`select count(*)::int as "count" from "quote_run_top" where "run_id" = ?`, [runId]))[0].count);

    it('un acierto no consulta la base (US2-1, SC-003)', async () => {
      await seedRun(STRATEGY, { 'Ana Alta': 900, 'Beto Bajo': 100 });
      const { body: first } = await getRanking().expect(200);

      const repository = app.get(RankingRepository);
      const spies = [
        jest.spyOn(repository, 'findLatestCompletedRun'),
        jest.spyOn(repository, 'findPreparedTop'),
        jest.spyOn(repository, 'prepareTop'),
        jest.spyOn(repository, 'countInCirculation'),
        jest.spyOn(app.get(ValuationStrategyService), 'getActiveVersion'),
      ];

      const { body: second } = await getRanking().expect(200);

      expect(second).toEqual(first);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    });

    it('100 pedidos simultáneos calculan una vez (US2-2, SC-004)', async () => {
      await seedRun(STRATEGY, { 'Ana Alta': 900, 'Beto Bajo': 100, 'Ciro Medio': 500 });
      const repository = app.get(RankingRepository);
      const resolveRun = jest.spyOn(repository, 'findLatestCompletedRun');
      const buildEntries = jest.spyOn(repository, 'countInCirculation');

      const responses = await Promise.all(Array.from({ length: 100 }, () => getRanking()));

      expect(responses.every((response) => response.status === 200)).toBe(true);
      expect(new Set(responses.map((response) => JSON.stringify(response.body))).size).toBe(1);
      expect(resolveRun).toHaveBeenCalledTimes(1);
      expect(buildEntries).toHaveBeenCalledTimes(1);
    });

    it('una corrida completada se ve en el pedido siguiente (US2-3)', async () => {
      await seedRun(STRATEGY, { 'Ana Alta': 900, 'Beto Bajo': 100 }, new Date(Date.now() - 86_400_000));
      await getRanking().expect(200);

      const runId = await seedRunId(STRATEGY, { 'Ana Alta': 300, 'Beto Bajo': 800 });
      await app.get(RankingService).onRunCompleted(runId);
      expect(await preparedRows(runId)).toBe(2);

      const { body } = await getRanking().expect(200);
      expect(body.data.map((entry: { player: { name: string; marketValue: number } }) => [entry.player.name, entry.player.marketValue])).toEqual([
        ['Beto Bajo', 800],
        ['Ana Alta', 300],
      ]);
    });

    it('una corrida de otra estrategia prepara su top y no cambia el ranking (clarificación 2)', async () => {
      await seedRun(STRATEGY, { 'Ana Alta': 900 }, new Date(Date.now() - 86_400_000));
      await getRanking().expect(200);

      const runId = await seedRunId(OTHER_STRATEGY, { 'Ana Alta': 200, 'Beto Bajo': 800 });
      await app.get(RankingService).onRunCompleted(runId);
      expect(await preparedRows(runId)).toBe(2);

      const { body } = await getRanking().expect(200);
      expect(body.strategy.key).toBe(STRATEGY);
      expect(body.data.map((entry: { player: { name: string } }) => entry.player.name)).toEqual(['Ana Alta']);
    });
  });

  /** 20-ranking-alta-frecuencia: sin Redis, o con Redis colgado, el ranking sigue y es barato. */
  describe('resiliencia sin Redis (20-ranking-alta-frecuencia US3)', () => {
    afterEach(() => jest.restoreAllMocks());

    const keyv = () => app.get<Keyv>(APP_CACHE_KEYV);

    /** Redis caído: cada operación rechaza enseguida, como con `disableOfflineQueue`. */
    function redisDown(): void {
      const store = keyv();
      for (const method of ['get', 'set', 'delete'] as const) {
        jest.spyOn(store, method).mockRejectedValue(new Error('The client is closed') as never);
      }
      jest.spyOn(app.get(AppCache), 'ping').mockRejectedValue(new Error('The client is closed'));
    }

    /** Redis conectado pero sin responder: ninguna operación termina. */
    function redisHanging(): void {
      const store = keyv();
      for (const method of ['get', 'set', 'delete'] as const) {
        jest.spyOn(store, method).mockImplementation((() => new Promise(() => {})) as never);
      }
    }

    async function rankingErrors(): Promise<number> {
      const metric = await app.get(MetricsService).registry.getSingleMetric('player_market_cache_reads_total')!.get();
      return metric.values.filter((v) => v.labels.area === 'ranking' && v.labels.result === 'error').reduce((sum, v) => sum + v.value, 0);
    }

    it('Redis caído: mismo contenido que con Redis (US3-1)', async () => {
      await seedRun(STRATEGY, { 'Ana Alta': 900, 'Beto Bajo': 100, 'Ciro Medio': 500 });
      const { body: withRedis } = await getRanking().expect(200);

      redisDown();

      const { body: withoutRedis } = await getRanking().expect(200);
      expect(withoutRedis).toEqual(withRedis);
      const { body: health } = await request(app.getHttpServer()).get('/health/ready').expect(200);
      expect(health.status).toBe('degraded');
    });

    it('sin Redis se lee el top preparado y no se ordena la corrida (US3-2, FR-013)', async () => {
      await seedRun(STRATEGY, { 'Ana Alta': 900, 'Beto Bajo': 100 });
      await getRanking().expect(200); // prepara el top (FR-017)

      redisDown();
      const repository = app.get(RankingRepository);
      const prepare = jest.spyOn(repository, 'prepareTop');
      const readTop = jest.spyOn(repository, 'findPreparedTop');

      await getRanking().expect(200);
      await getRanking().expect(200);

      expect(prepare).not.toHaveBeenCalled();
      expect(readTop).toHaveBeenCalledTimes(2);
    });

    it('Redis colgado: cada operación se abandona al segundo y el ranking responde (FR-018)', async () => {
      await seedRun(STRATEGY, { 'Ana Alta': 900, 'Beto Bajo': 100 });
      const { body: expected } = await getRanking().expect(200);
      await app.get(RankingService).invalidateCurrent();

      redisHanging();
      const errorsBefore = await rankingErrors();

      const { body } = await getRanking().expect(200);

      expect(body).toEqual(expected);
      expect((await rankingErrors()) - errorsBefore).toBe(2);
    });

    it('una corrida sin top preparado se completa una sola vez (FR-017)', async () => {
      await seedRun(STRATEGY, Object.fromEntries(TIED_NAMES.map((name, i) => [name, 1000 - i])));
      const { runId } = (await em.fork().execute<{ runId: string }[]>(
        `select "id" as "runId" from "quote_run" order by "finished_at" desc limit 1`,
      ))[0];

      const responses = await Promise.all(Array.from({ length: 20 }, () => getRanking()));
      const after = await getRanking().expect(200);

      const [{ count }] = await em.fork().execute<{ count: number }[]>(
        `select count(*)::int as "count" from "quote_run_top" where "run_id" = ?`,
        [runId],
      );
      expect(count).toBe(RANKING_SIZE);
      expect(new Set([...responses, after].map((response) => JSON.stringify(response.body))).size).toBe(1);
    });
  });
});
