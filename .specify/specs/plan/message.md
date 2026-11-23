# Plan Entrega 3 – orden y specs

## Contexto
La Entrega 3 pide: test de arquitectura, auditoría de web-services (logs), tag + release notes, Prometheus, Actuator (monitoreo), optimizar ranking, endpoint de métricas avanzadas.
Hoy el back (NestJS 12 + Express, MikroORM, Redis, pino) ya tiene logging pino con correlation-id, pero NO tiene interceptors, terminus, prom-client, tests de arquitectura, tags ni release notes. La constitución (§2) tiene stack cerrado: agregar `@nestjs/terminus`/`prom-client`/lib de arquitectura requiere enmienda vía `/speckit-constitution` (§4 ya exige health checks y métricas de latencia/error).

## Orden recomendado
0. **Enmienda de constitución** (/speckit-constitution): permitir `@nestjs/terminus`, `prom-client` y la lib de test de arquitectura. Bloquea a 2 y 3.
1. **Spec 17 – test-arquitectura**: dependency-cruiser o ts-arch, reglas de §7 (entidades solo en infrastructure, controller→service→repository, módulos sin imports cruzados indebidos, `model.ts` sin deps de Nest). Va primero para que proteja todo lo que se agregue después.
2. **Spec 18 – auditoria-web-services**: interceptor global (`shared/logging/`) que loguea `{timestamp, user, operación/método, parámetros, tiempoDeEjecución}` con pino, reutilizando `correlation-id.store.ts`; redactar password/tokens/API keys. Cubre todos los controllers publicados.
3. **Spec 19 – monitoreo-actuator-prometheus**: terminus (`/health` liveness + readiness con DB y Redis; hoy solo existe `GET /`). Como Redis es opcional (degrada, no rompe), su indicador debe reportar "degraded" y no marcar el servicio como caído en readiness. Además `prom-client` (`/metrics`: histograma de latencia HTTP y contador de errores por ruta, vía interceptor, más métricas de cache hit/miss). Es el equivalente Nest de Actuator/Prometheus de la consigna. Se hace antes del ranking para poder medir el antes/después.
4. **Spec 20 – ranking-alta-frecuencia**: hoy `RankingService.getTopPlayers` usa SQL crudo + cache Redis (clave `ranking:players:{runId}`, TTL 60s). Redis es solo caché (`CacheModule` + `@keyv/redis` en `app.module.ts`) y el código tolera que esté caído (warn y lee de la base), por eso el proyecto anda sin levantarlo a mano (igual `docker-compose.yml` lo levanta junto a Postgres). Implicancias para el spec:
   - Medir DOS escenarios (con y sin Redis): la alta frecuencia hoy depende de la caché; sin Redis cada request pega SQL crudo.
   - Mejorar: invalidar/refrescar la caché al completar una `QuoteRun` (la clave ya está atada al `runId`, así que el TTL pasa a ser solo red de seguridad), protección anti-stampede (single-flight) cuando expira, y/o top-N precalculado al cierre del run para que el fallback sin Redis también sea barato.
   - Medir antes/después con las métricas de 19.
   - Verificar que el fallback sin Redis siga funcionando (resiliencia §3).
5. **Spec 21 – metricas-avanzadas**: endpoint nuevo (probablemente admin/API key, reutilizando `modules/admin`). **Falta definir qué métricas** (ver pregunta abierta).
6. **Cierre, sin spec**: tag en GitHub (`v3.0.0`) y release notes (no existen tags ni CHANGELOG), tomando el template de la consigna.

2 y 3 son independientes entre sí (podrían ir en paralelo); 4 depende de 3; 5 es independiente pero conviene después.

## Convención
Cada spec en `.specify/specs/NN-slug/` con el flujo habitual (`/speckit-specify` → clarify → plan → tasks → implement), E2E en `back/test/*.e2e-spec.ts`, Swagger actualizado (§6). Nota: falta spec 13-ranking en el repo y `feature.json` apunta a 09 (desactualizado).

## Verificación
`npm run lint`, `npm test`, `npm run test:e2e` en `back/`; manual: `/health`, `/metrics`, ver logs de auditoría en una request, y comparar latencia de `/ranking/players` antes/después.

## Pregunta abierta
Qué incluye "métricas avanzadas" (¿por jugador/estrategia/usuario/mercado?) – definirlo en `/speckit-clarify` del spec 21.