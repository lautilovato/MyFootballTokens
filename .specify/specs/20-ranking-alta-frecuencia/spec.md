# Feature Specification: Ranking de jugadores para alta frecuencia

**Feature Branch**: `dev`

**Created**: 2026-11-26

**Status**: Draft

**Input**: User description: "Spec 20 – ranking-alta-frecuencia: hoy `RankingService.getTopPlayers` usa SQL crudo + cache Redis (clave `ranking:players:{runId}`, TTL 60s). Redis es solo caché y el código tolera que esté caído (warn y lee de la base). Medir DOS escenarios (con y sin Redis). Mejorar: invalidar/refrescar la caché al completar una `QuoteRun` (el TTL pasa a ser solo red de seguridad), protección anti-stampede (single-flight) cuando expira, y/o top-N precalculado al cierre del run para que el fallback sin Redis también sea barato. Medir antes/después con las métricas de 19. Verificar que el fallback sin Redis siga funcionando (resiliencia §3)." (`.specify/specs/plan/message.md`, Entrega 3)

**Depende de**: constitución v4.3.0 (§2 Redis para consultas frecuentes, §3 Resiliencia Externa,
§5 Cotización), `07-cotizacion` (corridas y estrategia activa), `13-ranking` (comportamiento
actual; sin spec en el repo, documentado en `ranking.controller.ts` y `test/ranking.e2e-spec.ts`),
`19-monitoreo-actuator-prometheus` (métricas con las que se mide) y `17-test-arquitectura`.

## Contexto

La Entrega 3 pide optimizar el ranking para consultas de alta frecuencia. `GET /ranking/players`
devuelve el top 10 de jugadores más caros de la última corrida completada de la estrategia activa,
con las cartas en circulación de cada uno. Hoy, por cada pedido:

1. Se consulta en la base cuál es la estrategia activa y cuál es su última corrida completada,
   **aunque después la respuesta salga de la caché**. Un acierto de caché igual cuesta dos
   consultas a PostgreSQL.
2. Con esa corrida se busca el resultado en Redis (vence a los 60 s).
3. Si no está, se calcula: el top de la corrida ordenado por precio, las cartas de esos jugadores y
   el conteo de cartas en circulación. Son varias consultas, entre ellas un ordenamiento de todas
   las cotizaciones de la corrida.

Consecuencias:

- **Con Redis**: al vencer la entrada, todos los pedidos que llegan juntos recalculan a la vez
  (estampida), y los aciertos no son gratis por el punto 1.
- **Sin Redis** (la caché es opcional, §3): cada pedido hace el cálculo completo contra la base.
- **Frescura mezclada**: posiciones y precios cambian solo con una corrida nueva o al activar otra
  estrategia, pero las cartas en circulación cambian con cada sobre abierto. Hoy las dos cosas
  comparten la misma entrada de 60 s.

## Clarifications

### Session 2026-11-28

- Q: Si al terminar una corrida no se puede actualizar la caché (Redis caído en ese momento), ¿cuánto tiempo puede seguir viéndose el ranking anterior una vez que Redis vuelve? → A: A lo sumo 60 segundos (igual que hoy).
- Q: Cuando termina una corrida de una estrategia que no es la activa, ¿se prepara igual su top de jugadores? → A: Sí, siempre: toda corrida completada deja su top preparado, sea o no de la estrategia activa.
- Q: En la carga de referencia, ¿los clientes mandan pedidos lo más rápido que pueden o a un ritmo fijo? → A: 50 clientes concurrentes lo más rápido posible, 60 s, con calentamiento.
- Q: Las corridas completadas antes de esta feature no tienen su top preparado: ¿se completan solas en el primer pedido o con un proceso de puesta al día? → A: Solas: el primer pedido sin top preparado lo calcula como hoy y lo deja guardado.
- Q: Si Redis está conectado pero responde muy lento, ¿cuánto puede esperar un pedido antes de seguir desde la base? → A: 1 segundo, el mismo límite que ya existe para conectarse.

## User Scenarios & Testing *(mandatory)*

Actores: los **usuarios** que consultan el ranking (pantalla de ranking y home), el **operador**
que mide, y el **tribunal**.

### User Story 1 - Medir el antes y el después (Priority: P1)

Antes de cambiar nada, el equipo mide el ranking bajo carga en dos escenarios, con Redis y sin
Redis, usando las métricas de la spec 19. Repite la misma medición después de la mejora, en las
mismas condiciones, y deja los resultados comparados en la carpeta de la spec.

**Why this priority**: la consigna pide *optimizar*, y una optimización sin medición no se puede
mostrar ni defender. Además la línea de base tiene que tomarse antes de cambiar el código.

**Independent Test**: siguiendo el procedimiento documentado, otra persona reproduce las cuatro
mediciones (antes y después, con y sin Redis) y obtiene números del mismo orden.

**Acceptance Scenarios**:

1. **Given** el código actual y un catálogo cotizado, **When** se corre el procedimiento de carga con Redis y sin Redis, **Then** quedan registrados, para cada escenario, el p50, p95 y p99 de latencia, los pedidos por segundo atendidos, la tasa de error, la tasa de aciertos de caché y las consultas a la base por pedido.
2. **Given** la mejora implementada, **When** se repite el procedimiento con los mismos parámetros, **Then** el informe compara los cuatro escenarios en una tabla, con la versión del código de cada medición.
3. **Given** el informe, **When** lo lee el tribunal, **Then** entiende qué se midió, cómo reproducirlo y qué cambió, sin leer el código.

---

### User Story 2 - Ranking rápido con caché, sin estampidas (Priority: P1)

Muchos usuarios consultan el ranking a la vez. Con Redis disponible, casi todos los pedidos se
responden sin tocar la base de datos; y cuando el dato hay que recalcularlo (corrida nueva,
vencimiento), se calcula una sola vez aunque lleguen muchos pedidos juntos.

**Why this priority**: es la optimización pedida para el caso normal de operación.

**Independent Test**: bajo carga sostenida con Redis, las métricas muestran que los aciertos no
generan consultas a la base y que, al forzar el vencimiento de la entrada, la cantidad de cálculos
del ranking es uno por instancia y no uno por pedido.

**Acceptance Scenarios**:

1. **Given** el ranking ya calculado y Redis disponible, **When** llega un pedido, **Then** se responde sin ninguna consulta a PostgreSQL.
2. **Given** 100 pedidos simultáneos justo cuando la entrada no está en caché, **When** se atienden, **Then** el ranking se calcula una sola vez y los 100 reciben el mismo resultado.
3. **Given** una corrida de la estrategia activa que termina, **When** llega el siguiente pedido, **Then** la respuesta ya muestra el ranking de la corrida nueva (no espera a que venza nada) y ese pedido no paga el cálculo completo: el ranking se preparó al cerrar la corrida.
4. **Given** que un administrador activa otra estrategia ya calculada, **When** llega el siguiente pedido, **Then** la respuesta muestra el ranking de esa estrategia.

---

### User Story 3 - Ranking barato también sin Redis (Priority: P2)

Redis se cae. El ranking sigue respondiendo bien (§3) y además sin hacer el cálculo completo en
cada pedido: el top de cada corrida queda preparado al cerrarla, de modo que sin caché el pedido
se resuelve con una lectura acotada.

**Why this priority**: hoy el modo sin Redis funciona pero es el más caro; la resiliencia ya existe,
esto la vuelve sostenible bajo carga. Es secundario porque el modo normal es con Redis.

**Independent Test**: con Redis detenido, bajo la misma carga de US1, el p95 baja respecto de la
línea de base sin Redis, no hay errores, y las consultas a la base por pedido quedan acotadas.

**Acceptance Scenarios**:

1. **Given** Redis caído, **When** se consulta el ranking, **Then** responde 200 con el mismo contenido que con Redis, y la sonda de la spec 19 informa `degraded`.
2. **Given** Redis caído, **When** se consulta el ranking, **Then** el pedido no recorre ni ordena todas las cotizaciones de la corrida: lee el top ya preparado.
3. **Given** Redis que se cae y vuelve durante una carga sostenida, **When** se mira la tasa de error, **Then** es 0 % en todo el período.
4. **Given** una corrida que termina mientras Redis está caído, **When** Redis vuelve, **Then** el ranking muestra la corrida nueva a más tardar 60 segundos después, y no sigue sirviendo indefinidamente un resultado viejo que quedó en la caché.

---

### Edge Cases

- **Corrida de una estrategia no activa**: termina, pero el ranking visible no cambia. Su top
  MUST prepararse igual (FR-012), para que activarla después sea barato desde el primer pedido.
- **Corrida fallida, omitida o en curso**: no cambia el ranking; sigue valiendo la última
  completada. Tampoco dispara la preparación del top ni la invalidación de la caché.
- **Sin corridas de la estrategia activa**: se mantiene la respuesta actual (200, `data` vacío,
  `calculatedAt` nulo).
- **Sin estrategia activa**: se mantiene el 409 `NO_ACTIVE_STRATEGY`.
- **Corridas anteriores a esta feature**: no tienen el top preparado; el primer pedido que las
  necesita lo calcula como hoy y lo deja preparado (FR-017). No hay proceso de puesta al día.
- **Falla al preparar el top al cerrar una corrida**: la corrida MUST quedar completada igual (las
  cotizaciones ya están confirmadas); queda igual que una corrida anterior a esta feature: el
  primer pedido que la necesita calcula el top y lo deja preparado (FR-017).
- **Invalidación perdida**: si la caché no se pudo actualizar al cerrar una corrida o al activar
  una estrategia (Redis caído en ese momento), la caché MUST NOT seguir sirviendo el ranking
  anterior por más de 60 segundos desde que Redis vuelve (la red de seguridad).
- **Cartas en circulación**: cambian con cada sobre abierto y con los tokens que vuelven a la
  plataforma. Se mantiene la frescura actual: como mucho 60 segundos de atraso.
- **Desempates**: el orden con precios iguales MUST ser el mismo que hoy (precio, score, nombre,
  id), también en el top preparado.
- **Datos que cambian sin corrida nueva**: si la carta de un jugador del top cambia (imagen,
  reputación, rareza), el ranking MAY tardar hasta 60 segundos (la red de seguridad) en reflejarlo, como hoy.

## Requirements *(mandatory)*

### Functional Requirements

**Medición**

- **FR-001**: La línea de base MUST medirse con el código anterior a la mejora y registrarse antes de cambiarlo.
- **FR-002**: El procedimiento de carga MUST estar documentado y ser repetible: volumen de datos, concurrencia, duración, calentamiento, cómo se apaga Redis y qué métricas de la spec 19 se leen.
- **FR-003**: Cada medición MUST registrar p50, p95 y p99 de latencia, pedidos por segundo atendidos, tasa de error, tasa de aciertos de caché del área ranking y consultas a la base por pedido, para cuatro escenarios: antes y después, con y sin Redis. El informe MUST indicar de dónde sale cada número (ver Assumptions, "Fuente de cada número").
- **FR-004**: Los resultados MUST quedar en la carpeta de la spec, en una tabla comparativa con la fecha, la versión del código y la máquina de cada medición.

**Comportamiento visible (sin cambios)**

- **FR-005**: El contrato de `GET /ranking/players` (autenticación, forma de la respuesta, códigos, orden y desempates) MUST quedar igual. Los tests de punta a punta existentes del ranking MUST seguir pasando sin cambios en sus expectativas.
- **FR-006**: Una corrida completada de la estrategia activa, o la activación de otra estrategia, MUST verse en el pedido siguiente, igual que hoy.
- **FR-007**: Las cartas en circulación MUST tener a lo sumo 60 segundos de atraso, igual que hoy.

**Optimización con caché**

- **FR-008**: Con Redis disponible y el ranking ya calculado, un pedido MUST resolverse sin consultas a PostgreSQL, incluida la averiguación de la estrategia activa y su última corrida.
- **FR-009**: Cuando el ranking no está en caché, los pedidos simultáneos de una instancia MUST compartir un único cálculo.
- **FR-010**: Al completarse una corrida y al activarse una estrategia, el sistema MUST actualizar o invalidar lo que corresponda en la caché, sin esperar a que venza. El vencimiento por tiempo MUST quedar solo como red de seguridad, de a lo sumo 60 segundos para todo lo que decide qué corrida se muestra.
- **FR-011**: La parte del ranking que solo cambia con una corrida (posiciones, precios, datos de la estrategia) y la que cambia con la actividad (cartas en circulación) MUST poder refrescarse por separado, para que la segunda no obligue a recalcular la primera.

**Optimización sin caché**

- **FR-012**: Al completarse cualquier corrida, sea o no de la estrategia activa, el sistema MUST dejar preparado su top de jugadores en la base de datos, con el mismo orden y desempates que el cálculo actual, inmutable para esa corrida.
- **FR-013**: Sin Redis, un pedido MUST resolverse leyendo ese top preparado, sin ordenar todas las cotizaciones de la corrida.
- **FR-014**: Preparar el top MUST NOT hacer fallar ni demorar el cierre de la corrida más allá de una fracción pequeña de su duración; si falla, el ranking MUST seguir funcionando con el cálculo actual.
- **FR-017**: Si un pedido necesita una corrida completada que no tiene su top preparado (anterior a esta feature, o cuya preparación falló), MUST calcularlo como hoy y dejarlo preparado, de modo que los pedidos siguientes lo lean (FR-013). Los pedidos simultáneos comparten ese cálculo (FR-009) y nunca queda más de un top por corrida.

**Resiliencia (§3)**

- **FR-015**: Un Redis caído, lento (FR-018) o que vuelve MUST NOT producir errores en el ranking ni respuestas con datos de una corrida anterior a la vigente más allá de la red de seguridad (Edge Cases, "invalidación perdida").
- **FR-018**: Una operación de caché (lectura, escritura o invalidación) que tarda más de 1 segundo MUST tratarse como una falla: el pedido sigue desde la base como con Redis caído y la lectura se cuenta como `error` en las métricas de la spec 19. El límite es el mismo que ya existe para conectarse y vale para toda la caché compartida, no solo para el área `ranking`.
- **FR-016**: Las lecturas de caché del ranking MUST seguir contándose en el área `ranking` de las métricas de la spec 19.

### Key Entities

- **Top preparado de una corrida**: los N jugadores más caros de una corrida completada, en orden, con su precio y su posición. Pertenece a la corrida, no cambia después de creado y existe a lo sumo uno por corrida.
- **Ranking vigente**: qué estrategia está activa y cuál es su última corrida completada; es lo que hoy se consulta en la base en cada pedido.
- **Medición**: escenario (antes/después × con/sin Redis), parámetros de carga, resultados (latencias, rendimiento, errores, aciertos de caché, consultas por pedido), versión del código y fecha.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Con Redis y bajo la carga de referencia, el p95 del ranking baja al menos un 50 % respecto de la línea de base con Redis.
- **SC-002**: Sin Redis y bajo la misma carga, el p95 baja al menos un 50 % respecto de la línea de base sin Redis.
- **SC-003**: Con Redis, al menos el 99 % de los pedidos en régimen se responden sin consultas a la base de datos.
- **SC-004**: Ante 100 pedidos simultáneos sin el ranking en caché, se hace un solo cálculo por instancia.
- **SC-005**: Tasa de error 0 % en los cuatro escenarios, incluido Redis cayéndose y volviendo en medio de la carga. Con un Redis conectado que no responde, el ranking responde 200 y ninguna operación de caché lo hace esperar más de 1 segundo.
- **SC-006**: El ranking de una corrida nueva o de una estrategia recién activada se ve en el primer pedido posterior en el 100 % de los casos con Redis disponible; si Redis estuvo caído al cerrar la corrida o al activar la estrategia, se ve a más tardar 60 segundos después de que Redis vuelve.
- **SC-007**: Los tests de punta a punta del ranking pasan sin cambios en sus expectativas.

## Assumptions

- **Carga de referencia**: un catálogo cotizado como el que deja la ingesta real (o un volumen
  sintético equivalente, documentado), 50 clientes concurrentes que mandan pedidos lo más rápido
  posible (cada uno manda el siguiente apenas recibe la respuesta, sin un ritmo fijo) durante 60
  segundos con calentamiento previo, todos en la misma máquina de desarrollo. Los mismos parámetros
  en los cuatro escenarios. Los números absolutos dependen de
  la máquina; los criterios de éxito son relativos a la línea de base medida en la misma máquina.
- **Fuente de cada número**: las métricas de la spec 19 dan pedidos atendidos, errores, duración
  por ruta y lecturas de caché por área (acierto, fallo, error). Su histograma de duración tiene
  límites gruesos (1 ms, 5 ms, 10 ms, 25 ms…), así que los percentiles exactos los informa la
  herramienta de carga y el histograma se usa para contrastarlos. Las métricas de la spec 19 no
  cuentan consultas a la base: ese número sale de las estadísticas propias de PostgreSQL tomadas
  antes y después de cada medición, dividido por los pedidos atendidos. No se agrega una métrica
  nueva de producción para esto.
- **Herramienta de carga**: una herramienta de desarrollo, fuera del código de producción; la elige
  el plan y la justifica en su Complexity Tracking (§2, cláusula de librerías utilitarias).
- **Una sola instancia**: el cálculo compartido (FR-009) es por proceso, como el resto del backend
  hoy. Con varias instancias habría a lo sumo un cálculo por instancia.
- **Sin caché en memoria del proceso como sustituto de Redis**: el §2 fija a Redis como capa de
  caché; el modo sin Redis se abarata con el top preparado en PostgreSQL, no con otra caché.
- **Tamaño del top**: sigue siendo 10 (13-ranking). El top preparado MAY guardar más posiciones si
  el plan lo justifica, sin cambiar la respuesta.
- **Frente sin cambios**: la pantalla de ranking y la home consumen el mismo contrato.
- **Sin endpoints nuevos**: el top de las corridas anteriores se completa solo en el primer pedido
  (FR-017), así que no hace falta un disparo administrativo ni un paso extra al desplegar.
