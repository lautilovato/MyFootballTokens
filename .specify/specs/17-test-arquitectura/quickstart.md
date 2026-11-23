# Quickstart: Test de arquitectura del backend

**Feature**: [spec.md](./spec.md)

## Requisitos

- `back/` con dependencias instaladas (`npm ci`). No hace falta Postgres, Redis ni red.

## Correr la verificación

```powershell
cd back
npm run test:arch
```

Esperado: 1 suite en verde. También corre dentro de `npm test` y en el job "Build y tests
unitarios" de CI.

## Validar que cada regla muerde (SC-002)

Para cada caso: hacer el cambio, correr `npm run test:arch`, ver que falla con la regla indicada y
revertir (`git checkout -- <archivo>`).

| Caso | Cambio a mano | Regla esperada |
|------|---------------|----------------|
| Controller usa repositorio | en `src/modules/league/league.controller.ts`, `import { LeagueRepository } from './league.repository';` y usarlo en un `console.log` | `controller-no-repository` |
| Entidad fuera de lugar | crear `src/modules/league/foo.entity.ts` con una clase vacía | `entity-file-location` |
| Modelo impuro | en `src/modules/player/player.model.ts`, `import { Injectable } from '@nestjs/common';` y usarlo | `pure-domain-logic` |
| Solo tipo (no debe fallar) | en `player.model.ts`, `import type { PlayerService } from './player.service';` | ninguna (pasa) |
| Repositorio de otro módulo | en `src/modules/ranking/ranking.service.ts`, importar `PlayerRepository` | `module-public-surface` |
| Adapter usa módulo | en `src/adapters/football-data/football-data.adapter.ts`, importar algo de `modules/` | `adapter-no-modules` |
| Cliente de proveedor | en `player-stats.service.ts`, importar de `who-scored.client` | `adapter-public-surface` |
| Clase de entidad en controller | en `player.controller.ts`, importar `Player` (valor) de `player.entity` | `entity-values-only` |
| Módulo incompleto | renombrar `src/modules/league/dto/` | `module-structure` |

## Grafo (opcional)

```powershell
cd back
npm run arch:graph
```

Genera `back/architecture.dot` (no versionado) para renderizar con Graphviz.
