import { jest } from '@jest/globals';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { EntityManager } from '@mikro-orm/postgresql';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PASSWORD, cleanAll } from './support/packs-fixtures';

jest.setTimeout(120_000);

/**
 * 05-auth FR-013: límite de intentos en `/auth`, por IP y por ruta. `.env.test` lo deja altísimo
 * para que el resto de los e2e pueda registrar muchos usuarios; acá se baja durante cada caso
 * (el límite se lee en cada pedido).
 */
describe('Auth — límite de intentos (e2e)', () => {
  let app: INestApplication;
  let em: EntityManager;
  let previo: string | undefined;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    await app.init();
    em = app.get(EntityManager);
    await cleanAll(em);
  });

  beforeEach(() => {
    previo = process.env.AUTH_RATE_LIMIT_MAX;
    process.env.AUTH_RATE_LIMIT_MAX = '5';
    // Los contadores viven en memoria durante toda la app: cada caso arranca de cero.
    app.get<ThrottlerStorageService>(ThrottlerStorage).storage.clear();
  });

  afterEach(() => {
    process.env.AUTH_RATE_LIMIT_MAX = previo;
  });

  afterAll(async () => {
    await cleanAll(em);
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  it('el sexto login en la ventana responde 429, aunque las credenciales sean correctas', async () => {
    await http().post('/auth/register').send({ email: 'limite@example.com', username: 'limite', password: PASSWORD }).expect(201);

    for (let i = 0; i < 4; i++) {
      await http().post('/auth/login').send({ email: 'limite@example.com', password: 'incorrecta-123' }).expect(401);
    }
    await http().post('/auth/login').send({ email: 'limite@example.com', password: PASSWORD }).expect(200);

    await http().post('/auth/login').send({ email: 'limite@example.com', password: PASSWORD }).expect(429);
  });

  it('registro tiene su propio contador y el resto de la API no se ve afectado', async () => {
    for (let i = 0; i < 5; i++) {
      await http()
        .post('/auth/register')
        .send({ email: `reg${i}@example.com`, username: `reg${i}`, password: PASSWORD })
        .expect(201);
    }
    await http().post('/auth/register').send({ email: 'reg5@example.com', username: 'reg5', password: PASSWORD }).expect(429);

    await http().get('/').expect(200);
  });
});
