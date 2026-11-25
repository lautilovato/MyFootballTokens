# Feature Specification: Monitoreo — health checks y métricas Prometheus

**Feature Branch**: `dev`

**Created**: 2026-11-25

**Status**: Draft

**Input**: User description: "Spec 19 – monitoreo-actuator-prometheus: terminus (`/health` liveness + readiness con DB y Redis; hoy solo existe `GET /`). Como Redis es opcional (degrada, no rompe), su indicador debe reportar "degraded" y no marcar el servicio como caído en readiness. Además `prom-client` (`/metrics`: histograma de latencia HTTP y contador de errores por ruta, vía interceptor, más métricas de cache hit/miss). Es el equivalente Nest de Actuator/Prometheus de la consigna. Se hace antes del ranking para poder medir el antes/después." (`.specify/specs/plan/message.md`, Entrega 3)

**Depende de**: constitución v4.3.0 (§3 Resiliencia Externa, §4 Observabilidad, §6 Swagger), `17-test-arquitectura` (el código nuevo pasa sus reglas) y `18-auditoria-web-services` (exclusión de la auditoría con motivo). **La necesita**: `20-ranking-alta-frecuencia`, que mide su antes/después con estas métricas.

## Contexto

La Entrega 3 pide el equivalente de Actuator (estado del servicio) y Prometheus (métricas) de la
consigna. El §4 de la constitución ya exige "health checks y métricas clave como latencia y tasa de
error", y hoy el backend no los cumple:

- La única sonda es `GET /`, que responde aunque la base de datos esté caída: no distingue "el
  proceso vive" de "el servicio puede atender".
- No hay métricas propias. La telemetría de NestJS Observe existe pero es un servicio externo que
  solo se activa con credenciales, y no expone métricas para que las lea un Prometheus.
- Redis es solo caché: si se cae, el backend sigue atendiendo desde PostgreSQL (§3 Resiliencia).
  Un health check que lo trate como dependencia obligatoria sacaría de servicio a una instancia
  sana.

## Clarifications

### Session 2026-11-25

- Q: ¿Quién puede leer `GET /metrics`? → A: Solo con la clave administrativa existente (`ADMIN_API_KEY`, header `x-api-key`); las sondas de salud siguen públicas.
- Q: ¿La sonda de disponibilidad puede reutilizar un resultado reciente? → A: No; verifica PostgreSQL y Redis en cada consulta (FR-006).
- Q: ¿Además de `/health/live` y `/health/ready`, existe `GET /health`? → A: Sí, responde exactamente igual que `/health/ready` (FR-002).
- Q: ¿El Prometheus local se levanta siempre o a pedido? → A: A pedido, como opción de monitoreo del entorno de contenedores; el arranque habitual no cambia (FR-020, SC-006).

## User Scenarios & Testing *(mandatory)*

Actores: el **orquestador o balanceador** que decide si una instancia recibe tráfico, el
**operador** que diagnostica, **Prometheus** como consumidor de métricas y el **tribunal**.

### User Story 1 - Saber si el servicio vive y si puede atender (Priority: P1)

Un orquestador consulta periódicamente dos sondas: una de vida (¿el proceso responde?) y una de
disponibilidad (¿puede atender pedidos?). La de disponibilidad verifica la base de datos y la
caché, y detalla el estado de cada una. Si la base de datos no responde, la instancia se informa no
disponible; si solo falla la caché, se informa disponible pero degradada.

**Why this priority**: es el health check que exige el §4 y la parte "Actuator" de la consigna; sin
distinguir caché de base de datos, la sonda mentiría en un sentido o en el otro.

**Independent Test**: con todo en pie ambas sondas responden OK; se detiene Redis y la de
disponibilidad sigue OK con estado degradado; se detiene PostgreSQL y la de disponibilidad responde
no disponible; la de vida responde OK en los tres casos.

**Acceptance Scenarios**:

1. **Given** PostgreSQL y Redis en pie, **When** se consulta la sonda de disponibilidad, **Then** responde 200 con estado `up` y cada dependencia en `up`, con lo que tardó su verificación.
2. **Given** Redis caído y PostgreSQL en pie, **When** se consulta la sonda de disponibilidad, **Then** responde 200 con estado `degraded`, la caché en `down` y la base de datos en `up`.
3. **Given** PostgreSQL caído, **When** se consulta la sonda de disponibilidad, **Then** responde 503 con estado `down` y la base de datos en `down`, sea cual sea el estado de la caché.
4. **Given** cualquiera de los casos anteriores, **When** se consulta la sonda de vida, **Then** responde 200 sin consultar dependencias.
5. **Given** una dependencia que no responde (cuelga en vez de rechazar), **When** se consulta la sonda de disponibilidad, **Then** la respuesta llega igual dentro del tiempo máximo de verificación (FR-005), con esa dependencia en `down`.

---

### User Story 2 - Medir latencia y tasa de error de la API (Priority: P1)

Prometheus lee periódicamente un endpoint de métricas en el formato estándar de exposición. Con eso
el operador calcula, por operación, la cantidad de pedidos, la latencia (mediana y percentiles
altos) y la tasa de errores.

**Why this priority**: es la parte "Prometheus" de la consigna y la condición para la spec 20, que
tiene que mostrar el antes/después de la latencia del ranking con estas métricas.

**Independent Test**: se invocan varias veces `GET /ranking/players` y un endpoint que falle con
error de cliente y otro con error interno; el endpoint de métricas muestra los contadores y el
histograma de cada ruta con los valores esperados.

**Acceptance Scenarios**:

1. **Given** N pedidos a `GET /players/:id` con distintos ids, **When** se leen las métricas, **Then** hay una sola serie para la ruta `/players/:id` (no una por id) con N pedidos y su histograma de duración.
2. **Given** pedidos que terminan en 4xx y en 5xx, **When** se leen las métricas, **Then** los contadores separan los pedidos por código de respuesta, y los errores se pueden filtrar por ruta y por código de error del dominio.
3. **Given** el histograma de una ruta, **When** se calcula su p95, **Then** la resolución alcanza para distinguir latencias de pocos milisegundos (respuesta desde caché) de cientos de milisegundos (consulta a la base de datos).
4. **Given** una ruta inexistente pedida muchas veces con caminos distintos, **When** se leen las métricas, **Then** todas caen en una única serie de "ruta no encontrada".
5. **Given** que el endpoint de métricas y las sondas se consultan cada pocos segundos, **When** se leen las métricas, **Then** esas consultas no aparecen en las métricas HTTP ni en la auditoría de la spec 18.
6. **Given** un pedido a `/metrics` sin clave administrativa o con una incorrecta, **When** se responde, **Then** es 401 y no incluye ninguna métrica; con la clave correcta es 200.

---

### User Story 3 - Ver la efectividad de la caché y el estado de las dependencias (Priority: P2)

El operador ve, por área de caché (ranking, jugadores, sobres, cotizaciones, panel de
administración), cuántas lecturas encontraron el dato, cuántas no y cuántas fallaron porque Redis
no respondía; y ve, como métrica, si la base de datos y la caché están arriba. También ve las
métricas estándar del proceso (memoria, CPU, demora del event loop).

**Why this priority**: la spec 20 necesita saber cuánto del rendimiento del ranking depende de la
caché; y el estado de dependencias como métrica permite alertar. Pero las métricas HTTP de US2 ya
entregan el valor principal.

**Independent Test**: se consulta el ranking dos veces (miss y luego hit), se detiene Redis y se
consulta otra vez (error de caché, respuesta desde la base); las métricas reflejan 1 miss, 1 hit y
1 error en el área ranking, y la caché en 0.

**Acceptance Scenarios**:

1. **Given** una lectura de caché que encuentra el dato, **When** se leen las métricas, **Then** el contador de aciertos de su área sube en 1.
2. **Given** Redis caído, **When** un servicio intenta leer la caché y responde desde la base, **Then** sube el contador de errores de caché de su área y el pedido termina bien.
3. **Given** Redis caído durante la verificación de salud, **When** se leen las métricas, **Then** el indicador de estado de la caché vale 0 y el de la base de datos 1.

---

### User Story 4 - Prometheus local listo para la demo (Priority: P3)

Al levantar el entorno local con el archivo de contenedores del backend activando la opción de
monitoreo (un solo comando documentado), también se levanta un Prometheus configurado para leer las
métricas del backend, de modo que el tribunal puede ver las series y graficar latencias sin
configurar nada. Sin esa opción, el entorno levanta solo PostgreSQL y Redis, como hoy.

**Why this priority**: muestra la consigna funcionando de punta a punta, pero el backend ya cumple
sin esto: cualquier Prometheus puede leer el endpoint.

**Independent Test**: se levanta el entorno local con la opción de monitoreo y el backend; en la interfaz de Prometheus el
objetivo del backend figura arriba y una consulta de latencia por ruta devuelve datos.

**Acceptance Scenarios**:

1. **Given** el entorno local levantado y el backend corriendo, **When** se abre la interfaz de Prometheus, **Then** el objetivo del backend figura en estado arriba.
2. **Given** tráfico hacia el backend, **When** se consulta el p95 de latencia por ruta en Prometheus, **Then** devuelve datos.

---

### Edge Cases

- **Sonda de vida sin dependencias**: nunca consulta base de datos ni caché, para que una base
  lenta no haga reiniciar procesos sanos.
- **Caída de la caché durante el arranque**: el backend arranca igual y la sonda de disponibilidad
  informa `degraded` (§3 Resiliencia).
- **Base de datos lenta**: la verificación tiene tiempo máximo; pasado ese tiempo se informa `down`
  sin dejar la sonda colgada.
- **Consultas simultáneas a la sonda de disponibilidad**: cada una verifica en el momento
  (FR-006); la carga se acota porque la verificación es un ping con tiempo máximo, no una consulta
  de negocio.
- **Detalle de errores**: la respuesta de salud no expone hosts, puertos, credenciales ni mensajes
  internos de los drivers; solo estado y un motivo genérico (`timeout`, `unreachable`).
- **Cardinalidad**: ninguna métrica lleva etiquetas de valor libre (ids, usuarios, emails, caminos
  crudos); solo valores de un conjunto acotado (rutas plantilla, métodos, códigos, áreas de caché).
- **Pedido cortado por el cliente**: cuenta en las métricas con un estado propio, coherente con el
  resultado `aborted` de la auditoría de la spec 18.
- **`GET /` existente**: se mantiene sin cambios (otros consumidores pueden usarlo); la
  documentación indica que las sondas nuevas lo reemplazan para monitoreo.
- **`GET /admin/metrics` existente**: es el panel de negocio de la spec 11 (requiere sesión de
  administrador) y no cambia. `/metrics` es otra cosa (métricas técnicas para Prometheus); la
  documentación de ambos aclara la diferencia para que no se confundan.
- **Reinicio**: los contadores vuelven a cero al reiniciar el proceso; Prometheus lo maneja como
  reinicio de contador.

## Requirements *(mandatory)*

### Functional Requirements

**Salud (equivalente a Actuator health)**

- **FR-001**: El backend MUST exponer una sonda de vida en `GET /health/live` que responde 200 si el proceso atiende, sin consultar dependencias.
- **FR-002**: El backend MUST exponer una sonda de disponibilidad en `GET /health/ready` que verifica PostgreSQL y Redis y responde con un estado global (`up`, `degraded` o `down`) y el detalle por dependencia (estado, duración de la verificación y, si falló, un motivo genérico). `GET /health` MUST responder exactamente lo mismo que `GET /health/ready` (mismo cuerpo y mismo código), como el estado agregado de Actuator.
- **FR-003**: PostgreSQL MUST ser una dependencia **crítica**: si está `down`, el estado global es `down` y la respuesta es 503.
- **FR-004**: Redis MUST ser una dependencia **no crítica**: si está `down` y PostgreSQL está `up`, el estado global es `degraded` y la respuesta es 200.
- **FR-005**: Cada verificación MUST tener un tiempo máximo configurable (por defecto 1 segundo); al vencerse, la dependencia se informa `down` con motivo `timeout`. La sonda completa MUST responder en menos de 2 segundos aunque ambas dependencias cuelguen.
- **FR-006**: Cada consulta a la sonda de disponibilidad MUST verificar las dependencias en ese momento (sin reutilizar resultados anteriores), con una verificación liviana por dependencia (un ping, sin consultar tablas de negocio).
- **FR-007**: Las respuestas de salud MUST NOT exponer hosts, puertos, credenciales, versiones ni mensajes internos.

**Métricas (equivalente a Prometheus)**

- **FR-008**: El backend MUST exponer `GET /metrics` en el formato de exposición de texto de Prometheus.
- **FR-009**: MUST medir cada pedido HTTP con: un contador de pedidos por método, ruta plantilla y código de respuesta, y un histograma de duración por método y ruta plantilla. Los límites del histograma MUST distinguir desde 1 ms hasta 10 s (por ejemplo 1, 5, 10, 25, 50, 100, 250, 500 ms, 1, 2.5, 5 y 10 s).
- **FR-010**: MUST tener un contador de errores por método, ruta plantilla, código de respuesta y código de error del dominio (cuando la respuesta lo trae, por ejemplo `INSUFFICIENT_CREDITS`), para calcular la tasa de error por ruta.
- **FR-011**: Los pedidos que no corresponden a ninguna ruta MUST agruparse en una única ruta `unmatched`. Los pedidos cortados por el cliente MUST contarse con un estado distinguible.
- **FR-012**: MUST tener, por área de caché, contadores de aciertos, fallos y errores de lectura. Las áreas MUST ser un conjunto cerrado definido en un solo lugar (al menos: ranking, jugadores, sobres, cotizaciones, administración), y toda lectura de caché del backend MUST contarse en su área.
- **FR-013**: MUST exponer el estado de cada dependencia como métrica (1 arriba, 0 abajo), actualizada en cada verificación de salud.
- **FR-014**: MUST exponer las métricas estándar del proceso (memoria, CPU, demora del event loop, recolección de basura) con un prefijo propio del servicio.
- **FR-015**: Ninguna métrica MUST llevar etiquetas con datos de usuario ni valores de cardinalidad libre (ids, emails, caminos crudos, parámetros de consulta).

**Integración con el resto**

- **FR-016**: Las sondas y el endpoint de métricas MUST quedar excluidos de la auditoría de la spec 18 con su motivo, y excluidos de las propias métricas HTTP.
- **FR-017**: Las sondas de salud MUST ser accesibles sin sesión ni clave. El endpoint de métricas MUST exigir la clave administrativa existente (header `x-api-key`) y responder 401 sin ella o con una clave incorrecta, con el mismo formato de error que el resto de la API. Ninguno de estos endpoints MUST tener límite de frecuencia que bloquee a un recolector que consulta cada pocos segundos.
- **FR-018**: Los cuatro endpoints (`/health`, `/health/live`, `/health/ready`, `/metrics`) MUST estar documentados en Swagger (§6), con la forma de la respuesta de salud y sus códigos.
- **FR-019**: Medir MUST NOT cambiar las respuestas, los códigos ni los encabezados de ningún endpoint existente, y un fallo al medir MUST NOT hacer fallar el pedido.
- **FR-020**: El entorno local de contenedores del backend MUST incluir, como opción de monitoreo que se activa a pedido (el arranque habitual sigue levantando solo PostgreSQL y Redis), un Prometheus configurado para leer `/metrics` del backend corriendo en la máquina de desarrollo, enviando la clave administrativa del entorno local sin que quede escrita en archivos versionados.
- **FR-021**: La documentación del backend MUST listar las métricas expuestas (nombre, tipo, etiquetas y qué miden), las sondas con sus estados, y consultas de ejemplo para latencia p95 y tasa de error por ruta.

### Key Entities

- **Estado de salud**: estado global (`up` | `degraded` | `down`), momento de la verificación y un detalle por dependencia.
- **Dependencia verificada**: nombre (`database`, `cache`), criticidad (crítica | no crítica), estado (`up` | `down`), duración de la verificación en ms y motivo genérico opcional (`timeout` | `unreachable` | `error`).
- **Métrica**: nombre con prefijo del servicio, tipo (contador, histograma, indicador), descripción y etiquetas de un conjunto acotado.
- **Área de caché**: identificador cerrado de qué funcionalidad usa la caché; agrupa aciertos, fallos y errores.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: En los tres escenarios (todo arriba, caché caída, base caída) la sonda de disponibilidad informa el estado correcto en el 100 % de las consultas, y la sonda de vida responde 200 en todos.
- **SC-002**: Con una dependencia colgada, la sonda de disponibilidad responde en menos de 2 segundos.
- **SC-003**: Para cualquier ruta de la API, el operador obtiene p50, p95 y tasa de error de los últimos 5 minutos con una sola consulta en Prometheus.
- **SC-004**: Medir agrega menos de 1 ms a la mediana del tiempo de respuesta de un endpoint de lectura.
- **SC-005**: Después de 10.000 pedidos a rutas con ids distintos y a rutas inexistentes, la cantidad de series HTTP expuestas no crece más allá de rutas × métodos × códigos observados.
- **SC-006**: Con un solo comando documentado (el entorno local con la opción de monitoreo) y el backend corriendo, Prometheus muestra el objetivo del backend arriba sin pasos manuales de configuración.

## Assumptions

- **Acceso**: las sondas son públicas, como es habitual para que un orquestador las consulte, y no
  exponen datos de usuarios ni secretos (FR-007). `/metrics` exige la clave administrativa (FR-017):
  revela rutas, volúmenes y tasas de error, y la clave ya existe y Prometheus puede enviarla. No se
  crea una clave propia de métricas.
- **Rutas**: `/health`, `/health/live`, `/health/ready` y `/metrics`, en la raíz como las sondas habituales
  (el backend hoy no usa prefijo global; si se agregara uno, estas rutas quedan fuera de él).
  `GET /` queda como está.
- **Redis no crítico**: refleja la regla de Resiliencia del §3 y el comportamiento actual de los
  services, que ya leen de la base cuando la caché falla.
- **NestJS Observe**: sigue siendo opcional e independiente; esta feature no lo reemplaza ni lo
  requiere.
- **Sin Grafana ni alertas**: el entorno local incluye solo Prometheus. Tableros y reglas de alerta
  quedan fuera de alcance.
- **Métricas de negocio fuera de alcance**: cantidad de sobres abiertos, volumen de mercado, etc.
  son de la spec 21 (métricas avanzadas).
- **Una sola instancia**: las métricas son por proceso, como el resto del backend hoy.
- **Sin enmienda de la constitución**: las librerías de health checks y de métricas entran por la
  cláusula de librerías utilitarias del §2 (no compiten con ningún pilar) y se justifican en el
  Complexity Tracking del plan. El §4 ya exige health checks y métricas de latencia y error.
- **Arquitectura**: el código nuevo respeta las reglas de la spec 17; dónde vive (un módulo de
  dominio con sus cinco elementos, o código compartido) lo decide el plan.
