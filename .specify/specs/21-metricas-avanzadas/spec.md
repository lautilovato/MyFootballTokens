# Feature Specification: Métricas avanzadas del perfil del usuario

**Feature Branch**: `dev`

**Created**: 2026-11-29

**Status**: Draft

**Input**: User description: "Spec 21 – metricas-avanzadas: endpoint nuevo. Falta definir qué métricas." (`.specify/specs/plan/message.md`, Entrega 3). Definición del usuario (2026-11-29): "La idea es que los usuarios tengan estadísticas de sus perfiles, valor del portfolio, profit/pérdidas, cantidad de cartas y lo que creas relevante mostrar"; "las ven los propios usuarios con un GET"; "en su perfil, junto con sus cartas, deben poder ver todas las estadísticas".

**Depende de**: constitución v4.3.0 (§5 Tokens, Créditos, Precio y momento cero, Cotización y
Mercado; §6 Swagger; §7 estructura), `05-auth` (sesión), `07-cotizacion` (cotización vigente),
`08-sobres`, `09-mercado`, `10-historial-operaciones` (operaciones del usuario), `14-detalle-inventario`
(inventario) y `17-test-arquitectura`.

## Clarifications

### Session 2026-11-29

- Q: ¿Qué incluye "métricas avanzadas"? → A: Estadísticas del propio usuario en su perfil: valor del portfolio, ganancias y pérdidas, cantidad de cartas y lo que sea relevante mostrar. No son métricas de la plataforma para administradores (esas ya están en `11-admin-panel`).
- Q: ¿Quién las consulta? → A: Cada usuario las suyas, con un GET autenticado con su sesión.
- Q: ¿Dónde se muestran? → A: En la pantalla de perfil del usuario, junto con sus cartas.
- Q: ¿En la pantalla de perfil se muestra el inventario completo de cartas del usuario, o solo un resumen de la colección con un enlace a la pantalla de inventario? → A: Un resumen en el perfil (cartas por rareza y las 5 más valiosas) con un enlace a «Ver inventario completo»; la pantalla de inventario (`14-detalle-inventario`) no cambia.
- Q: ¿`GET /profile/stats` usa caché Redis? → A: No. Se calcula en cada pedido para que la consulta siguiente refleje las operaciones propias (FR-015). La excepción a §2 se justifica en plan.md, Complexity Tracking.

## Contexto

Hoy un usuario ve su saldo de créditos, su inventario de cartas (`/inventory`) y su historial de
operaciones (`/profile`), pero no sabe cuánto vale lo que tiene ni si le fue bien: no hay un valor
total del portfolio, ni una comparación entre lo que pagó y lo que valen hoy sus cartas, ni un
resumen de su actividad. Todos los datos para calcularlo ya existen: cada apertura de sobre guarda
la cotización de cada carta en su momento cero, cada compra guarda el precio pagado, cada venta el
precio cobrado, y los movimientos de créditos son inmutables.

## User Scenarios & Testing *(mandatory)*

Actor: el **usuario** registrado con sesión, que consulta sus propias estadísticas.

### User Story 1 - Ver cuánto vale lo que tengo (Priority: P1)

El usuario entra a su perfil y ve un resumen: su saldo de créditos, el valor actual de su
portfolio (sus cartas a la cotización vigente), su patrimonio (saldo más portfolio), cuántas cartas
tiene, de cuántos jugadores distintos y cuántas tiene publicadas a la venta.

**Why this priority**: es la pregunta básica ("¿cuánto tengo?") y la base de todas las demás
métricas.

**Independent Test**: un usuario con cartas conocidas y saldo conocido abre su perfil y ve los
totales que se calculan a mano con sus cartas y la cotización vigente de cada jugador.

**Acceptance Scenarios**:

1. **Given** un usuario con 3 cartas de jugadores cotizados a 100, 250 y 400 créditos y saldo 500, **When** consulta sus estadísticas, **Then** ve portfolio 750, patrimonio 1.250, 3 cartas y 3 jugadores distintos.
2. **Given** un usuario con una carta publicada a la venta, **When** consulta sus estadísticas, **Then** esa carta cuenta en el portfolio (sigue siendo suya) y figura también como publicada.
3. **Given** un usuario con una carta de un jugador sin cotización, **When** consulta, **Then** la carta cuenta en la cantidad pero no suma valor, y se informa cuántas cartas no tienen cotización.
4. **Given** un usuario recién registrado sin cartas, **When** consulta, **Then** ve su saldo inicial, portfolio 0 y patrimonio igual al saldo.

---

### User Story 2 - Saber si gané o perdí (Priority: P1)

El usuario ve su resultado: la ganancia o pérdida no realizada de las cartas que tiene (lo que
valen hoy contra lo que le costaron), la ganancia o pérdida realizada de las que vendió (lo que
cobró contra lo que le costaron) y su resultado total contra los créditos que recibió al
registrarse.

**Why this priority**: es lo que el usuario pidió explícitamente ("profit/pérdidas") y lo que le da
sentido al mercado.

**Independent Test**: un usuario que abrió un sobre, compró una carta y vendió otra ve los tres
resultados, que coinciden con el cálculo a mano a partir de su historial de operaciones.

**Acceptance Scenarios**:

1. **Given** una carta obtenida de un sobre con cotización 200 en su momento cero y cotización vigente 260, **When** se calcula el resultado no realizado, **Then** esa carta aporta +60 (+30 %).
2. **Given** una carta comprada en el mercado a 300 y cotización vigente 240, **When** se calcula el resultado no realizado, **Then** aporta −60 (−20 %).
3. **Given** una carta obtenida a 200 y vendida a 350, **When** se calcula el resultado realizado, **Then** aporta +150.
4. **Given** un usuario que recibió 2.000 créditos iniciales y hoy tiene saldo 900 y portfolio 1.400, **When** consulta, **Then** su resultado total es +300 (+15 %).
5. **Given** cualquier usuario, **When** consulta, **Then** ve también cuánto gastó en sobres y cuánto valían, en su momento cero, las cartas que obtuvo de ellos.

---

### User Story 3 - Entender mi colección (Priority: P2)

El usuario ve cómo se compone su colección: cartas y valor por rareza y por posición, sus cartas
más valiosas, y las que más subieron y más bajaron desde que las obtuvo.

**Why this priority**: es "lo relevante para mostrar" que agrega valor sobre el inventario, pero el
resumen y el resultado (US1, US2) ya responden lo esencial.

**Independent Test**: un usuario con cartas de varias rarezas y posiciones ve la distribución y los
tops, que coinciden con su inventario.

**Acceptance Scenarios**:

1. **Given** un usuario con cartas de distintas rarezas, **When** consulta, **Then** ve, por rareza (común, rara, épica, legendaria), la cantidad de cartas y su valor actual; las rarezas sin cartas figuran en 0.
2. **Given** un usuario con cartas de distintas posiciones, **When** consulta, **Then** ve la cantidad y el valor por posición.
3. **Given** un usuario con más de 5 cartas, **When** consulta, **Then** ve sus 5 cartas más valiosas, con jugador, rareza, número de carta y valor actual.
4. **Given** un usuario con cartas que cambiaron de valor, **When** consulta, **Then** ve hasta 3 cartas con mayor suba y hasta 3 con mayor baja desde su adquisición, en créditos y en porcentaje.

---

### User Story 4 - Ver mi actividad (Priority: P3)

El usuario ve un resumen de su actividad: sobres abiertos, cartas compradas y vendidas (cantidad y
créditos), y desde cuándo opera.

**Why this priority**: complementa el resultado económico; el detalle operación por operación ya
existe en el historial (10-historial-operaciones).

**Independent Test**: los conteos coinciden con el historial de operaciones del usuario.

**Acceptance Scenarios**:

1. **Given** un usuario que abrió 4 sobres, compró 2 cartas y vendió 1, **When** consulta, **Then** ve esos conteos y los créditos gastados en sobres, gastados en compras y cobrados por ventas.
2. **Given** un usuario sin operaciones, **When** consulta, **Then** todos los conteos están en 0 y la fecha de su primera operación es nula.

---

### Edge Cases

- **Valor de adquisición** (base de las ganancias y pérdidas): una carta obtenida de un sobre se
  valúa con la cotización de su jugador en el momento cero (§5); una carta comprada, con el precio
  pagado. El precio del sobre no se reparte entre sus cartas: lo gastado en sobres se informa
  aparte (US2, escenario 5) y entra en el resultado total.
- **Carta vendida y vuelta a comprar**: cada adquisición es independiente; el resultado realizado
  de la venta usa el valor de la adquisición que la precedió.
- **Porcentajes con base 0**: si el valor de adquisición o los créditos iniciales son 0, el
  porcentaje se informa nulo, no infinito.
- **Jugador sin cotización vigente**: la carta no suma al portfolio ni al resultado no realizado;
  se informa la cantidad de cartas en esa situación (§5: un jugador sin cálculo no recibe un precio
  por defecto).
- **Carta sin valor de adquisición**: si el jugador no tenía cotización cuando la carta salió del
  sobre, la carta no tiene costo. Cuenta en la cantidad y, si hoy cotiza, en el portfolio, pero
  queda fuera del resultado no realizado y de los tops de subas y bajas (§5 no admite un precio por
  defecto). La venta de una carta así queda fuera del resultado realizado. La respuesta informa
  cuántas cartas y cuántas ventas quedaron fuera.
- **Cartas reservadas o en proceso**: solo cuentan las cartas que son del usuario (las que ve en su
  inventario), con el mismo criterio que `14-detalle-inventario`.
- **Cuenta de administrador**: un administrador no posee tokens por su rol (§5); si consulta sus
  propias estadísticas, ve las de su cuenta como cualquier usuario.
- **Recálculo de cotizaciones**: después de una corrida nueva, el valor del portfolio y los
  resultados no realizados cambian; no hay que esperar más que la frescura fijada en FR-015.
- **Muchas cartas**: el cálculo no se degrada de forma visible con colecciones grandes (SC-003).
- **Consistencia entre pantallas**: la cantidad de cartas es la misma que muestra el inventario y el
  saldo el mismo que muestra el encabezado.

## Requirements *(mandatory)*

### Functional Requirements

**Acceso**

- **FR-001**: El backend MUST exponer `GET /profile/stats`, que devuelve las estadísticas del usuario de la sesión. Sin sesión válida responde 401.
- **FR-002**: Un usuario MUST NOT poder ver las estadísticas de otro: el endpoint no recibe identificador de usuario.
- **FR-003**: El endpoint MUST estar documentado en Swagger (§6) con la forma completa de la respuesta.

**Resumen (US1)**

- **FR-004**: MUST informar: saldo de créditos, valor del portfolio (suma de la cotización vigente de cada carta del usuario), patrimonio (saldo + portfolio), cantidad de cartas, cantidad de jugadores distintos, cantidad de cartas publicadas a la venta y cantidad de cartas sin cotización.
- **FR-005**: La cotización vigente MUST ser la misma que usa el mercado para el precio de un token (§5 «Mercado»).

**Ganancias y pérdidas (US2)**

- **FR-006**: MUST informar el resultado no realizado: suma, sobre las cartas actuales con cotización, de (cotización vigente − valor de adquisición), en créditos y en porcentaje sobre el valor de adquisición. Informa cuántas cartas quedaron incluidas y cuántas quedaron fuera por no tener valor de adquisición (Edge Cases).
- **FR-007**: MUST informar el resultado realizado: suma, sobre las cartas vendidas por el usuario, de (precio cobrado − valor de adquisición), en créditos y en porcentaje. Informa cuántas ventas quedaron incluidas y cuántas quedaron fuera por no tener valor de adquisición (Edge Cases).
- **FR-008**: MUST informar el resultado total: patrimonio − créditos recibidos en la entrega inicial, en créditos y en porcentaje sobre esa entrega.
- **FR-009**: MUST informar lo gastado en sobres y el valor, en su momento cero, de las cartas obtenidas de ellos.
- **FR-010**: El valor de adquisición MUST seguir la regla de Edge Cases: momento cero para cartas de sobres, precio pagado para cartas compradas. Todos los valores MUST salir de los registros existentes (aperturas, compras, ventas, movimientos de créditos), sin datos nuevos que el usuario tenga que cargar.

**Colección (US3)**

- **FR-011**: MUST informar cantidad y valor actual por rareza (las cuatro siempre presentes) y por posición.
- **FR-012**: MUST informar las 5 cartas más valiosas y hasta 3 cartas con mayor suba y 3 con mayor baja desde su adquisición (en créditos y porcentaje), cada una con jugador, rareza, número de carta y valores. Los desempates MUST ser estables.

**Actividad (US4)**

- **FR-013**: MUST informar cantidad de sobres abiertos, cartas compradas y cartas vendidas, créditos gastados en sobres, gastados en compras y cobrados por ventas, y la fecha de la primera operación.

**Consistencia y rendimiento**

- **FR-014**: Todos los números de una respuesta MUST salir de una misma lectura consistente: el resumen, los resultados y la colección cuadran entre sí (por ejemplo, la suma del valor por rareza es igual al portfolio).
- **FR-015**: Las estadísticas MUST reflejar en la consulta siguiente las operaciones del propio usuario (abrir un sobre, comprar, vender, publicar o retirar), y una corrida de cotización nueva en a lo sumo 60 segundos. Si se usa la caché (§2), su clave MUST ser por usuario y su falta MUST NOT producir errores (§3).
- **FR-016**: Cada respuesta MUST indicar el momento en que se calculó.

**Frontend**

- **FR-017**: La pantalla de perfil MUST mostrar una sección de estadísticas con el resumen, los resultados, la colección y la actividad, junto con las cartas del usuario: un resumen de su colección (cartas por rareza y sus 5 cartas más valiosas) con un enlace «Ver inventario completo» a la pantalla de inventario. El perfil MUST NOT repetir la paginación ni el detalle de carta del inventario, y la pantalla de inventario no cambia. El historial de operaciones existente sigue en la misma pantalla.
- **FR-018**: Ganancias y pérdidas MUST distinguirse a simple vista (signo y color), sin depender solo del color.
- **FR-019**: Los gráficos de la sección (por ejemplo, distribución por rareza) MUST ofrecer sus datos también como texto (§2, Recharts).
- **FR-020**: Mientras carga, si falla o si el usuario no tiene cartas, la sección MUST mostrar un estado propio (cargando, error con reintento, vacío con invitación a abrir un sobre), sin romper el resto del perfil.

### Key Entities

- **Estadísticas del usuario**: momento de cálculo, resumen, resultados, colección y actividad de un usuario. Se calculan al consultar; no se persisten.
- **Resumen**: saldo, portfolio, patrimonio, cartas, jugadores distintos, publicadas, sin cotización.
- **Resultado**: no realizado, realizado y total; cada uno con créditos y porcentaje (nulo si la base es 0); el no realizado y el realizado, además, con la cantidad de cartas o ventas incluidas y excluidas. Más gastado en sobres y valor de lo obtenido.
- **Colección**: distribución por rareza y por posición (cantidad y valor), top de cartas valiosas, top de subas y de bajas.
- **Carta destacada**: jugador, rareza, número de carta, valor de adquisición, valor actual, diferencia en créditos y porcentaje.
- **Actividad**: conteos y créditos de sobres, compras y ventas; fecha de la primera operación.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Para un conjunto de usuarios de prueba con operaciones conocidas, el 100 % de los valores informados coincide con el cálculo a mano a partir de su historial y la cotización vigente.
- **SC-002**: La cantidad de cartas y el saldo coinciden en el 100 % de los casos con el inventario y el encabezado.
- **SC-003**: Un usuario con 500 cartas obtiene sus estadísticas en menos de 1 segundo (p95).
- **SC-004**: Un usuario encuentra su portfolio y su resultado total en su perfil sin desplazarse en una pantalla de escritorio.
- **SC-005**: Ningún usuario puede obtener las estadísticas de otro (verificado con dos sesiones distintas).

## Assumptions

- **No son métricas de plataforma**: las métricas agregadas para administradores siguen en
  `11-admin-panel`; esta spec no las cambia. El nombre "métricas avanzadas" del plan de la Entrega
  3 se resuelve como estadísticas del perfil, por definición del usuario.
- **Valor de adquisición por momento cero**: sigue la regla de §5 («Precio y momento cero»). Repartir
  el precio del sobre entre sus cartas mezclaría la suerte del sobre con la variación de la
  cotización; por eso el gasto en sobres se informa aparte y entra en el resultado total.
- **Resultado total contra la entrega inicial**: es la única entrada de créditos de un usuario
  además de las ventas, así que patrimonio − entrega inicial mide todo lo ganado o perdido.
- **"Junto con sus cartas"**: la pantalla de perfil muestra las estadísticas y un resumen de la
  colección; el inventario completo con su paginación y detalle sigue en su pantalla
  (`14-detalle-inventario`), enlazado desde el perfil (confirmado en Clarifications, 2026-11-29).
- **Sin evolución histórica**: el valor del portfolio a lo largo del tiempo (por corrida) queda
  fuera de esta versión; requeriría reconstruir qué cartas tenía en cada fecha.
- **Sin comparación entre usuarios**: no hay rankings de usuarios ni percentiles contra otros;
  evitar exponer datos de terceros.
- **Arquitectura**: dónde vive el cálculo (un módulo de dominio nuevo con sus cinco elementos, o
  uno existente) lo decide el plan, respetando la spec 17 (otros módulos se consumen por su
  service, model o DTOs).
- **Sin cambios de base de datos previstos**: los registros existentes alcanzan (FR-010); si el plan
  necesita índices para SC-003, los agrega con su migración.
