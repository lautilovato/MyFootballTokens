<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov

# architecture rules only
$ npm run test:arch
```

### Test de arquitectura

`test/architecture/architecture.spec.ts` verifica las reglas de capas y de estructura de la
constitución (§3 y §7) y corre dentro de `npm test` (y por lo tanto en CI). Las reglas de
dependencias están en `.dependency-cruiser.cjs`, cada una con su motivo; el test agrega la
ubicación de las entidades, la estructura de cada módulo (`.module`, `.controller`, `.service`,
`.repository` y `dto/`) y la excepción "valores de entidad".

| Regla | Qué prohíbe |
|-------|-------------|
| `entities-only-in-infrastructure`, `entity-file-location` | Declarar entidades fuera de `src/infrastructure/database/entities/` |
| `controller-no-repository` | Que un controller use repositorios o el ORM |
| `repository-no-upper-layers` / `service-no-controller` | Que un repository dependa de services/controllers/módulos, o un service de controllers |
| `module-public-surface` | Usar de otro módulo algo que no sea su `.module`, `.service`, `.model` o `dto/` |
| `pure-domain-logic` | Que un `.model.ts` o utilidad pura use NestJS, MikroORM, caché, DTOs, adapters o infraestructura |
| `adapter-no-modules` / `adapter-public-surface` | Que un adapter use módulos, o un módulo use el cliente o DTOs crudos de un proveedor |
| `infrastructure-no-modules` / `shared-no-modules` | Que `infrastructure/` o `shared/` dependan de módulos de dominio |
| `module-structure` | Un módulo sin alguno de sus cinco elementos |
| `entity-values-only` | Importar la clase de una entidad desde un controller o archivo puro (sí se permiten sus enums y constantes) |

Las importaciones `import type` no cuentan para las reglas de capas y pureza. Una falla lista
todas las violaciones con la regla, su motivo y el par `origen → destino`. Para aceptar una
excepción, declararla en la regla (`pathNot`) con un comentario que la justifique y registrarla
en el plan de la feature. `npm run arch:graph` genera `architecture.dot` con el grafo de
dependencias.

## Auditoría de web-services

Cada pedido a la API deja una línea de log JSON con `"msg":"audit"` en la salida estándar, en el
mismo flujo que el resto de los logs (spec `18-auditoria-web-services`). La escribe
`AuditMiddleware` cuando termina la respuesta, así que también quedan los pedidos rechazados
(sesión o clave inválidas, validación, límite de frecuencia, ruta inexistente) y los cortados por
el cliente. Es una auditoría **operativa**: la auditoría financiera sigue en la base de datos.

Para ver todo lo de un pedido, filtrar por su `correlationId` (el mismo que el encabezado
`x-correlation-id` de la respuesta):

```bash
$ npm run start:dev | grep '"correlationId":"<id>"'
```

| Campo | Contenido |
|-------|-----------|
| `timestamp` | Inicio del pedido (ISO 8601, UTC). `time` es el momento de escritura. |
| `correlationId` | Correlation id del pedido. Uno entrante se acepta solo si cumple `^[A-Za-z0-9._-]{1,128}$`; si no, se genera otro. |
| `actor` | `{ type: "user", userId, username }` (sesión verificada), `{ type: "admin-key" }` (clave válida) o `{ type: "anonymous" }`. Con sesión y clave a la vez, `user` con `adminKey: true`. Un token o una clave inválidos cuentan como anónimo. |
| `operation` | `method`, `route` (plantilla, p. ej. `/players/:id`), `handler` (`Controller.metodo`) y `path` (ruta pedida, sin query). En una ruta inexistente `route` y `handler` son `null`. |
| `params` | `path`, `query` y `body` del pedido, saneados (ver abajo). El cuerpo de la respuesta no se registra. |
| `status` / `outcome` | Código HTTP y `success` (< 400), `error` (≥ 400) o `aborted` (`status: null`). |
| `errorCode` | Código de error de la respuesta cuando lo hay (controllers con `ApiErrorFilter`). |
| `durationMs` | Tiempo de ejecución en milisegundos. |

Nivel `info` (30), salvo los 5xx, que van con nivel `error` (50). El esquema completo está en
`.specify/specs/18-auditoria-web-services/contracts/audit-entry.schema.json`.

**Saneamiento** (`src/shared/logging/audit-redaction.ts`, única lista):

- Se reemplaza por `[REDACTED]` el valor de todo campo, en cualquier nivel, cuyo nombre
  normalizado (minúsculas, sin `-` ni `_`) sea `password`, `token`, `accesstoken`,
  `refreshtoken`, `idtoken`, `secret`, `clientsecret`, `apikey`, `xapikey`, `authorization`,
  `cookie`, `credentials` o `jwt`, o termine en `password`, `secret`, `apikey` o `token`.
  Identificadores como `tokenId`, `tokens` o `key` (clave de estrategia) quedan visibles.
- Los emails se enmascaran: `lauti@example.com` → `l***@example.com`.
- Textos de más de 256 caracteres y arreglos de más de 20 elementos se cortan con una marca;
  la profundidad máxima es 6; si los parámetros superan 8 KiB, `body` pasa a
  `{ "[truncated]": true, "originalBytes": N }`. Un cuerpo no JSON se resume como
  `{ contentType, bytes }`.
- Los encabezados no se registran. `pino` además censura `authorization` y `x-api-key` en
  cualquier log que serialice encabezados.

**Exclusiones**: la documentación de la API (`/api`, `/api-json`, `/api-yaml`;
`AUDIT_EXCLUDED_PATH_PREFIXES`), los handlers marcados con `@SkipAudit('motivo')` y los preflight
`OPTIONS` de CORS, que no llegan a Nest. Los procesos programados no son pedidos HTTP y tienen sus
propios logs. Un fallo al armar la entrada no afecta la respuesta: queda un `warn`
`audit entry failed`. Las sondas de salud y `/metrics` llevan `@SkipAudit` y también
`@SkipHttpMetrics` (ver "Monitoreo"): son dos exclusiones separadas.

## Monitoreo

Sondas de salud (equivalente a Actuator health) y métricas en formato Prometheus (spec
`19-monitoreo-actuator-prometheus`). Las rutas están en la raíz, sin prefijo.

### Sondas

| Ruta | Acceso | Respuesta |
|------|--------|-----------|
| `GET /health/live` | público | `200 { status: "up", timestamp }`. No consulta dependencias: solo dice que el proceso atiende. |
| `GET /health/ready` | público | Verifica PostgreSQL y Redis en cada consulta y devuelve `{ status, timestamp, checks[] }`. |
| `GET /health` | público | Idéntico a `/health/ready`. |
| `GET /` | público | Sin cambios; para monitoreo usar las sondas de arriba. |

Estados de `/health/ready`:

| `status` | Código | Cuándo |
|----------|--------|--------|
| `up` | 200 | Base de datos y caché responden. |
| `degraded` | 200 | Redis no responde y la base sí: el backend sigue atendiendo desde PostgreSQL (Redis es solo caché). |
| `down` | 503 | PostgreSQL no responde, sea cual sea la caché. |

Cada elemento de `checks` trae `name` (`database` o `cache`), `critical`, `status` (`up`/`down`),
`durationMs` y, si cayó, `reason`: `timeout`, `unreachable` o `error`. Nunca hosts, puertos ni
mensajes de los drivers. Cada verificación tiene un tope de `HEALTH_CHECK_TIMEOUT_MS` (1000 ms por
defecto) y las dos corren en paralelo, así la sonda responde en ~1 s aunque una dependencia cuelgue.

### Métricas (`GET /metrics`)

Formato de exposición de texto de Prometheus. **Exige la clave administrativa** en `x-api-key`
(sin ella, `401 UNAUTHENTICATED`). No confundir con `GET /admin/metrics`, el panel de negocio
para administradores (spec 11), que es otra cosa.

```bash
$ curl -H "x-api-key: $ADMIN_API_KEY" http://localhost:3000/metrics
```

| Métrica | Tipo | Etiquetas | Qué mide |
|---------|------|-----------|----------|
| `player_market_http_requests_total` | counter | `method`, `route`, `status_code` | Pedidos HTTP atendidos. |
| `player_market_http_request_duration_seconds` | histogram | `method`, `route` | Duración de los pedidos terminados. Buckets de 1 ms a 10 s. |
| `player_market_http_errors_total` | counter | `method`, `route`, `status_code`, `error_code` | Pedidos con status ≥ 400. |
| `player_market_cache_reads_total` | counter | `area`, `result` | Lecturas de caché por área (`ranking`, `players`, `packs`, `quotes`, `admin`) y resultado (`hit`, `miss`, `error`). |
| `player_market_dependency_up` | gauge | `dependency` | `1`/`0` para `database` y `cache` en la última verificación de `/health/ready`. |
| `player_market_process_*`, `player_market_nodejs_*` | varios | — | CPU, memoria, event loop, recolección de basura (métricas estándar de `prom-client`). |

- `route` es la plantilla (`/players/:id`), nunca el camino pedido; las rutas inexistentes caen en
  `unmatched`. Ninguna etiqueta lleva ids, emails ni parámetros.
- `status_code` vale `aborted` si el cliente cortó antes de la respuesta (no entra al histograma).
- `error_code` es el código del dominio (`INSUFFICIENT_CREDITS`, `RATE_LIMITED`, …) en los
  controllers con `ApiErrorFilter`; en el resto vale `none` y el error se ve por `status_code`.
- En `players`, `packs` y `quotes` una consulta hace dos lecturas (clave de versión + dato), así
  que su tasa de aciertos incluye las lecturas de versión. `ranking` también hace dos desde la
  spec 20 (ranking vigente + entradas de la corrida); `admin` hace una sola.
- Las sondas, `/metrics` y la documentación de Swagger no se miden. Los contadores vuelven a cero
  al reiniciar el proceso.

Toda lectura de caché pasa por `AppCache` (`src/shared/cache/`), que nunca lanza: con Redis caído
la lectura cuenta como `error` y el service sigue desde la base. Cada operación se abandona al
segundo (spec 20, FR-018): un Redis conectado pero colgado tampoco deja un pedido esperando sin
límite, y la lectura abandonada cuenta como `error`. El test de arquitectura impide
usar `cache-manager`, `keyv` o `prom-client` fuera de `src/shared/cache/` y `src/shared/metrics/`.

Consultas de ejemplo (PromQL):

```promql
# p95 de latencia por ruta, últimos 5 minutos
histogram_quantile(0.95, sum by (le, route) (rate(player_market_http_request_duration_seconds_bucket[5m])))

# Tasa de error por ruta
sum by (route) (rate(player_market_http_errors_total[5m])) / sum by (route) (rate(player_market_http_requests_total[5m]))

# Tasa de aciertos de la caché del ranking
sum(rate(player_market_cache_reads_total{area="ranking",result="hit"}[5m])) / sum(rate(player_market_cache_reads_total{area="ranking"}[5m]))
```

### Prometheus local

`docker-compose.yml` trae un Prometheus que solo se levanta con el perfil `monitoring`; sin el
perfil, `docker compose up -d` sigue levantando solo PostgreSQL y Redis.

```bash
$ docker compose --profile monitoring up -d
```

Con el backend corriendo (`npm run start:dev`), en `http://localhost:9090/targets` el objetivo
`back` figura **UP** y lee `/metrics` cada 5 s. La configuración está en
`monitoring/prometheus.yml`. La clave llega como secreto de compose (`admin_api_key`) desde la
variable `ADMIN_API_KEY` del entorno o de `back/.env`; no queda escrita en ningún archivo
versionado. Si el objetivo figura **DOWN** con 401, la variable no llegó: exportarla en la
terminal antes de `docker compose` y volver a levantar el servicio. Sin Grafana ni alertas.

## Medición del ranking

`GET /ranking/players` está preparado para consultas de alta frecuencia (spec
`20-ranking-alta-frecuencia`): con Redis un acierto no consulta la base, los pedidos simultáneos
que no encuentran el dato en caché comparten un solo cálculo, y el top de cada corrida queda
guardado en `quote_run_top` al cerrarla, así que sin Redis tampoco se ordena la corrida en cada
pedido.

El script `scripts/load/ranking-load.ts` mide el endpoint con 50 clientes concurrentes durante
60 s (10 s de calentamiento) y deja un JSON por escenario en
`.specify/specs/20-ranking-alta-frecuencia/measurements/`:

```bash
# backend en modo producción: con NODE_ENV=dev MikroORM loguea cada consulta y distorsiona la medición
$ npm run build && NODE_ENV=production PORT=3100 npm run start:prod
$ npm run load:ranking -- --scenario despues-con-redis --url http://localhost:3100
```

Lee de `back/.env` (o del entorno) `LOAD_USER_EMAIL` y `LOAD_USER_PASSWORD` (un usuario de prueba
registrado), `LOAD_BASE_URL` (opcional) y `ADMIN_API_KEY` (para leer `/metrics`). Las consultas a
la base por pedido salen de `pg_stat_database` con `docker compose exec postgres psql`, así que
PostgreSQL tiene que correr con este compose. El procedimiento completo está en el `quickstart.md`
de la spec y los resultados comparados en su `measurements.md`.

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Observability

> En este proyecto, NestJS Observe es opcional e independiente: solo se activa con
> `OBSERVE_APP_KEY` y `OBSERVE_APP_SECRET`. Las sondas de salud y las métricas Prometheus propias
> están en la sección "Monitoreo".

In production applications, observability is essential for understanding how your system behaves, detecting issues early, and maintaining reliable performance.

[NestJS Observe](https://observe.nestjs.com) automatically instruments your NestJS application, giving you deep visibility into your system with minimal setup:

- **Distributed tracing:** Follow requests across services and understand how they flow through your system.
- **Waterfall analysis:** Visualize request execution and identify slow operations, bottlenecks, and unexpected delays.
- **Performance analysis:** Analyze application performance in real time and quickly pinpoint areas that need optimization.
- **Metrics:** Track key application and infrastructure metrics to understand system health and performance trends.
- **Logging:** Centralize and correlate logs with traces and other telemetry to make debugging easier.
- **Error tracking:** Detect errors quickly and investigate their root causes with the surrounding context.
- **SLA monitoring:** Track service-level objectives and identify when your application is approaching or exceeding defined thresholds.
- **Alarms and alerts:** Set up alerts for critical errors, performance degradation, SLA violations, and other anomalies so your team can react quickly.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Auto-instrument your application with [NestJS Observer](https://observer.nestjs.com). Distributed tracing, metrics, and logging made easy. Error tracking and performance monitoring for your NestJS applications.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
