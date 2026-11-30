# Quickstart: validar el ranking para alta frecuencia

**Spec**: [spec.md](./spec.md) | **Contratos**: [ranking-cache.md](./contracts/ranking-cache.md),
[measurement-report.md](./contracts/measurement-report.md)

Todos los comandos desde `back/`, en la misma máquina para las cuatro mediciones.

## 0. Requisitos

- `docker compose up -d postgres redis` y `npm run migration:up`.
- Un catálogo cotizado: la ingesta real (specs 02–04) y al menos una corrida completada de la
  estrategia activa (`POST /quotes/recalculate` con la clave administrativa).
- Un usuario de prueba registrado; sus credenciales en `LOAD_USER_EMAIL` y `LOAD_USER_PASSWORD`.
- `ADMIN_API_KEY` en el entorno (la misma que usa el backend).
- Sin Prometheus ni otros clientes contra el backend durante la medición (research #2).
- Backend compilado y corriendo en modo producción: `npm run build` y
  `NODE_ENV=production npm run start:prod` (sin `--watch`, para que el recompilado no ensucie los
  números). `NODE_ENV=production` importa: con el `dev` de `back/.env`, MikroORM loguea cada
  consulta. Si el puerto 3000 está ocupado, `PORT=3100` y `--url http://localhost:3100` (o
  `LOAD_BASE_URL`).

## 1. Línea de base (antes de tocar `src/`)

Sobre el commit de partida, con solo el script de carga agregado (research #3):

```text
npm run load:ranking -- --scenario antes-con-redis
docker compose stop redis
npm run load:ranking -- --scenario antes-sin-redis
docker compose start redis
```

Esperado: dos archivos en `.specify/specs/20-ranking-alta-frecuencia/measurements/`. En el
segundo, `cacheStatus` es `degraded` y la tasa de error es 0 % (el fallback de hoy ya funciona).

## 2. Pruebas automáticas (después de implementar)

```text
npm run lint
npm test
npm run test:e2e
```

Esperado:

- `test/ranking.e2e-spec.ts`: los casos existentes pasan sin cambios (SC-007) y los nuevos cubren
  acierto sin consultas, 100 pedidos simultáneos con un solo cálculo, corrida nueva visible en el
  pedido siguiente, Redis caído, Redis colgado y top preparado en el primer pedido (research #11).
- El test de arquitectura (`npm run test:arch`) pasa sin reglas nuevas.
- `app-cache.service.spec.ts`: una operación colgada se abandona al segundo y cuenta `error`.

## 3. Mediciones después de la mejora

Mismos parámetros que en el paso 1, backend reiniciado con el código nuevo:

```text
npm run load:ranking -- --scenario despues-con-redis
docker compose stop redis
npm run load:ranking -- --scenario despues-sin-redis
docker compose start redis
```

Esperado (spec, Success Criteria):

- p95 al menos 50 % menor que su línea de base, con y sin Redis (SC-001, SC-002).
- Con Redis, `db.perRequest` cerca de 0 y al menos el 99 % de los pedidos sin consultas (SC-003).
- Tasa de error 0 % en los cuatro (SC-005).

Después, armar `measurements.md` con la tabla comparativa (contracts/measurement-report.md §3).

## 4. Redis que se cae y vuelve durante la carga (SC-005, US3-3)

```text
npm run load:ranking -- --scenario despues-redis-intermitente --duration 90
# en otra terminal, a los ~20 s:
docker compose stop redis
# a los ~50 s:
docker compose start redis
```

Esperado: `errors.count` en 0. `/health/ready` informa `degraded` mientras Redis está detenido y
vuelve a `up`. Este archivo se adjunta al informe como evidencia; no entra en la tabla de cuatro
escenarios.

## 5. Corrida nueva y activación (US2-3, US2-4, US3-4)

1. Con Redis arriba, `GET /ranking/players` y anotar `calculatedAt`.
2. `POST /quotes/recalculate`. El pedido siguiente muestra el `calculatedAt` nuevo sin esperar.
3. Activar otra estrategia ya calculada (`POST /valuation-strategies/{key}/activate`): el pedido
   siguiente muestra esa estrategia.
4. `docker compose stop redis`, `POST /quotes/recalculate`, `docker compose start redis`: a más
   tardar 60 s después, el ranking muestra la corrida nueva.

Los logs muestran `ranking top prepared` y `ranking current refreshed` con el Correlation ID de
la corrida o de la activación (contracts/ranking-cache.md §5).
