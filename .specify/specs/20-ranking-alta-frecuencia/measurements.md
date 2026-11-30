# Mediciones: ranking de jugadores para alta frecuencia

**Spec**: [spec.md](./spec.md) (US1, SC-001 a SC-005) | **Procedimiento**: [quickstart.md](./quickstart.md) |
**Formato**: [contracts/measurement-report.md](./contracts/measurement-report.md) | **Datos crudos**: [measurements/](./measurements/)

## Resultados

| | antes con Redis | antes sin Redis | después con Redis | después sin Redis |
|---|---|---|---|---|
| p50 / p95 / p99 (ms) | 234.6 / 289.3 / 339.8 | 617.5 / 677.8 / 732.4 | 67.7 / 95.9 / 124.6 | 90.4 / 120.8 / 144.7 |
| pedidos/s | 206.6 | 79.8 | 698.1 | 528.8 |
| pedidos atendidos (60 s) | 12 398 | 4 791 | 41 885 | 31 728 |
| tasa de error | 0 % | 0 % | 0 % | 0 % |
| aciertos de caché `ranking` (sobre lecturas) | 99.6 % (1 lectura/pedido) | — (Redis caído: 4 841 errores) | 99.9 % (2 lecturas/pedido) | — (Redis caído: 63 556 errores) |
| consultas a la base por pedido | 3.05 | 10.02 | 0.00 (30 transacciones en total) | 0.20 |
| estado de `/health/ready` | `up` | `degraded` | `up` | `degraded` |
| commit · fecha (UTC) | `310b1c5`* · 2026-11-29 02:23 | `310b1c5`* · 2026-11-29 02:25 | `310b1c5`+feature* · 2026-11-29 02:49 | `310b1c5`+feature* · 2026-11-29 02:50 |

\* Las cuatro mediciones dicen `dirty: true`. Las "antes" corrieron sobre `310b1c5` con solo el
script de carga y los documentos de la spec agregados, **sin ningún cambio en `back/src/`**
(FR-001). Las "después" corrieron sobre el mismo commit con los cambios de la feature todavía sin
commitear. Al commitear la feature conviene repetir las dos mediciones "después" para que el JSON
registre su commit.

**Máquina**: AMD Ryzen 5 3550H (8 hilos), 13.9 GB de RAM, Windows 11 (`win32 10.0.26300`),
Node v24.14.0. Backend, PostgreSQL 15, Redis 7 y el generador de carga en la misma máquina.

**Datos**: 2 638 jugadores, 1 848 cotizaciones en la corrida vigente de la estrategia activa
(`performance`), 26 tokens en poder de usuarios. Es el catálogo que dejó la ingesta real.

**Evidencia extra (SC-005, US3-3)**: [`despues-redis-intermitente.json`](./measurements/despues-redis-intermitente.json),
90 s de carga con Redis detenido a los ~20 s y arrancado de nuevo a los ~50 s: **0 errores** en
54 936 pedidos (p95 119.6 ms); 40 506 lecturas abandonadas por Redis caído y el resto aciertos.

## Cómo se midió

Con `npm run load:ranking` ([script](../../../back/scripts/load/ranking-load.ts)): 50 clientes
concurrentes que mandan el pedido siguiente apenas reciben la respuesta, 10 s de calentamiento y
60 s de medición contra `GET /ranking/players`, el backend compilado y en modo producción
(`NODE_ENV=production`, sin log de consultas) en el puerto 3100. Los percentiles son exactos sobre
todas las muestras de la ventana. Las lecturas de caché salen de `/metrics` (spec 19) y las
consultas a la base, de la diferencia de transacciones de `pg_stat_database` dividida por los
pedidos (research #2). "Sin Redis" es `docker compose stop redis` durante toda la medición. Los
mismos parámetros en los cuatro escenarios; el paso a paso está en el quickstart.

## Qué cambió

- **Ranking vigente en caché.** Antes, cada pedido averiguaba en la base la estrategia activa y su
  última corrida aunque la respuesta saliera de Redis: un acierto costaba 3 consultas. Ahora eso
  vive en `ranking:current` y se reescribe al cerrar una corrida o activar una estrategia; con
  Redis, un acierto no consulta la base (0 consultas por pedido).
- **Top preparado por corrida.** El top de cada corrida se guarda en `quote_run_top` al cerrarla.
  Antes, sin Redis, cada pedido ordenaba las 1 848 cotizaciones de la corrida y hacía 10 consultas;
  ahora lee 10 filas.
- **Cálculo compartido.** Los pedidos simultáneos que no encuentran el dato en caché comparten un
  solo cálculo. Se ve en la línea de base con Redis: 50 fallos en un minuto, uno por cliente, todos
  al vencer la entrada (la estampida). Sin Redis, el cálculo compartido agrupa los pedidos que
  llegan juntos y baja las consultas a 0.2 por pedido.

## Criterios de éxito

| Criterio | Objetivo | Resultado | |
|----------|----------|-----------|---|
| SC-001 p95 con Redis | −50 % | 289.3 → 95.9 ms: **−66.9 %** | ✅ |
| SC-002 p95 sin Redis | −50 % | 677.8 → 120.8 ms: **−82.2 %** | ✅ |
| SC-003 pedidos sin consultas, con Redis | ≥ 99 % | 30 transacciones en 41 885 pedidos; solo los 50 pedidos que llegaron a un vencimiento esperaron un cálculo (≥ 99.8 % sin consultas) | ✅ |
| SC-004 un cálculo ante 100 pedidos simultáneos | 1 | 1 (e2e "100 pedidos simultáneos calculan una vez") | ✅ |
| SC-005 tasa de error | 0 % | 0 % en los cuatro escenarios y con Redis cayéndose y volviendo | ✅ |

SC-006 (la corrida nueva o la estrategia activada se ven en el pedido siguiente) y SC-007 (los e2e
del ranking sin cambios de expectativas) los cubren los tests automáticos, no esta medición.
