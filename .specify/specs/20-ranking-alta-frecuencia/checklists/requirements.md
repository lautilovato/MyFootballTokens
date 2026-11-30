# Specification Quality Checklist: Ranking de jugadores para alta frecuencia

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-11-26
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

## Notes

- Redis y PostgreSQL aparecen como parte del requisito: la consigna pide medir con y sin la caché,
  y la constitución §2/§3 fija ambos. La spec no fija cómo se arma el cálculo compartido, la forma
  de la tabla del top preparado ni la herramienta de carga.
- Hallazgos del relevamiento (2026-11-26) que motivan requisitos:
  - Un acierto de caché igual hace dos consultas a la base (estrategia activa y última corrida),
    porque la clave de caché depende de la corrida → FR-008.
  - La entrada cacheada mezcla datos que cambian con la corrida y las cartas en circulación, que
    cambian con cada sobre → FR-011.
  - `player_quote` solo tiene índice por `run_id`: sin caché, el top ordena todas las cotizaciones
    de la corrida → FR-012/FR-013.
  - Si la invalidación por corrida nueva se hiciera con un puntero cacheado, un Redis caído en ese
    momento lo dejaría viejo → Edge Case "invalidación perdida" y FR-015.
- Revisión 2026-11-28, contra el código con la spec 19 ya integrada (`310b1c5`):
  - Las métricas de la spec 19 (`metrics.service.ts`) no cuentan consultas a la base, y el
    histograma de duración tiene límites gruesos → FR-003 pide declarar la fuente de cada número
    y Assumptions "Fuente de cada número" fija de dónde sale (estadísticas de PostgreSQL para las
    consultas; herramienta de carga para los percentiles exactos).
  - `QuoteRunStatus` también tiene `SKIPPED` → el Edge Case de corridas no completadas lo incluye.
  - Sin cambios: el resto de los hallazgos sigue vigente (`ranking.service.ts`, `ranking.repository.ts`,
    `app-cache.service.ts` con el área `ranking`). Todos los ítems siguen pasando.
- Clarificación 2026-11-28 (5 preguntas, ver `## Clarifications` de la spec): red de seguridad de
  60 s, top preparado para toda corrida completada (resuelve la contradicción MUST/MAY entre FR-012
  y su Edge Case), carga de 50 clientes lo más rápido posible, corridas anteriores completadas en
  el primer pedido (FR-017) y límite de 1 s por operación de caché (FR-018). FR-017 y FR-018 se
  agregaron al final de sus bloques sin renumerar los existentes. Todos los ítems siguen pasando.
- Criterios de éxito relativos a la línea de base (no absolutos) porque dependen de la máquina.
- Decisiones tomadas sin marcar clarificación (ver Assumptions): carga de referencia, sin caché en
  memoria como sustituto de Redis, top de 10, una sola instancia.
