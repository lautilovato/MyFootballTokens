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
`audit entry failed`.

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Observability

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
