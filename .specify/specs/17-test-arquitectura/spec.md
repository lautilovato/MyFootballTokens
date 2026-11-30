# Feature Specification: Test de arquitectura del backend

**Feature Branch**: `dev`

**Created**: 2026-11-23

**Status**: Implemented

**Input**: User description: "17-test-arquitectura: Test de arquitectura automatizado para el backend (/back) que verifique las reglas de la sección 7 y 3 de la constitución: las entidades de MikroORM viven solo en src/infrastructure/database/entities (nunca en modules/ ni adapters/); flujo de capas controller → service → repository (un controller no importa repositorios ni entidades directamente salvo tipos permitidos, un repository no importa services/controllers); los módulos de dominio no se importan cruzado de forma indebida (solo vía el model.ts, DTOs o el módulo/servicio exportado); los archivos <dominio>.model.ts y utilidades puras no dependen de @nestjs/* ni de MikroORM ni de la caché; los adapters no dependen de modules/. Se ejecuta en CI junto a los tests (npm test o script propio) y falla con un mensaje claro que nombra la regla violada. Debe proteger todo lo que se agregue después en la Entrega 3."

**Depende de**: constitución v4.3.0, secciones 3 (capas) y 7 (estructura de directorios). Es la primera spec de la Entrega 3 (ver `.specify/specs/plan/message.md`): va antes de 18 a 21 para que proteja lo que esas specs agreguen.

## User Scenarios & Testing *(mandatory)*

Los actores son el equipo de desarrollo y el tribunal que evalúa el proyecto. Hoy las reglas de capas y de estructura de la constitución se verifican a mano en cada revisión de código; esta feature las convierte en una verificación automática que corre con los tests.

### User Story 1 - Una violación de capas rompe la verificación (Priority: P1)

Un desarrollador agrega, por ejemplo, un controller que usa un repositorio directamente, o una entidad dentro de `modules/`. Al correr los tests del backend (local o en CI), la verificación falla y el mensaje nombra la regla, el archivo de origen y el archivo importado, sin que nadie tenga que revisarlo a mano.

**Why this priority**: es el objetivo de la feature: que la constitución no dependa de la memoria del revisor, y que las specs 18 a 21 no la erosionen.

**Independent Test**: se agrega a propósito una importación prohibida de cada regla, se corre la verificación y se comprueba que falla nombrando esa regla; se revierte y vuelve a pasar.

**Acceptance Scenarios**:

1. **Given** el backend actual (con las correcciones de esta feature), **When** se corren los tests unitarios, **Then** la verificación de arquitectura pasa.
2. **Given** un controller que importa un repositorio, **When** se corre la verificación, **Then** falla e informa la regla "controller no usa repositorios", el controller y el repositorio.
3. **Given** un archivo que define una entidad de base de datos fuera de la carpeta de entidades, **When** se corre la verificación, **Then** falla nombrando la regla y el archivo.
4. **Given** una violación, **When** el pipeline de CI corre en un pull request, **Then** el job de build y tests unitarios falla.

---

### User Story 2 - La lógica pura del dominio se mantiene pura (Priority: P2)

Un desarrollador agrega a un `<dominio>.model.ts` (o a una utilidad pura del módulo) una dependencia del framework, del ORM o de la caché. La verificación falla, porque la constitución exige que esos archivos se puedan testear sin levantar el framework ni una base de datos.

**Why this priority**: protege el patrón del modelo de dominio que la constitución formalizó en 4.3.0, que hoy se usa en ocho módulos.

**Independent Test**: se agrega una importación en tiempo de ejecución de un paquete del framework a un `.model.ts` y la verificación falla; una importación de solo tipos no la hace fallar.

**Acceptance Scenarios**:

1. **Given** un `.model.ts` que importa en tiempo de ejecución un paquete del framework, del ORM o de la caché, **When** se corre la verificación, **Then** falla nombrando la regla de pureza.
2. **Given** un `.model.ts` que importa solo tipos (que desaparecen al compilar) desde un repositorio, un DTO o una entidad, **When** se corre la verificación, **Then** pasa.
3. **Given** un archivo nuevo en la carpeta de un módulo que no es ninguno de los elementos obligatorios ni un test, **When** se corre la verificación, **Then** se le exigen las mismas reglas de pureza que al modelo.

---

### User Story 3 - Los límites entre módulos y adapters se respetan (Priority: P3)

Un módulo de dominio consume otro módulo solo a través de lo que ese módulo publica (su módulo, su service, su modelo y sus DTOs), y un proveedor externo solo a través de su adapter. Los adapters, la infraestructura y el código compartido no dependen de los módulos de dominio.

**Why this priority**: evita el acoplamiento que hace que un cambio en un módulo rompa otro sin aviso; hoy se cumple casi en su totalidad y la feature corrige los pocos desvíos.

**Independent Test**: se importa desde un módulo el repositorio de otro módulo, o desde un adapter un módulo de dominio, y la verificación falla.

**Acceptance Scenarios**:

1. **Given** un módulo que importa el repositorio o el controller de otro módulo, **When** se corre la verificación, **Then** falla.
2. **Given** un módulo que importa el service, el módulo, el modelo o un DTO de otro módulo, **When** se corre la verificación, **Then** pasa.
3. **Given** un adapter que importa algo de `modules/`, **When** se corre la verificación, **Then** falla.
4. **Given** un módulo que importa el cliente HTTP o los DTOs crudos de un proveedor en lugar de su adapter, **When** se corre la verificación, **Then** falla.

---

### Edge Cases

- **Importaciones de solo tipos**: no generan dependencia en tiempo de ejecución; las reglas de pureza y de capas no las cuentan, salvo la regla de entidades (definir una entidad no es importarla).
- **Valores definidos en entidades**: hoy dos controllers importan enumeraciones (`PlayerPosition`, `QuoteRunTrigger`) y `valuation-strategy.model.ts` importa constantes (`METRICS`, `STRATEGY_POSITIONS`) desde archivos de entidad. Son valores, no persistencia: se admiten en controllers y archivos puros siempre que lo importado sea una enumeración o una constante, nunca la clase de la entidad (ver Assumptions).
- **Tests**: los archivos de test (`*.spec.ts`, `test/*.e2e-spec.ts`) quedan fuera de las reglas; pueden armar dependencias que el código de producción no puede.
- **Raíz de la aplicación**: `app.module.ts` y `main.ts` componen todo y pueden importar cualquier módulo.
- **Ciclos de importación entre archivos**: fuera de alcance en esta versión (ver Assumptions).
- **Desvíos existentes**: el relevamiento previo encontró tres; se corrigen en esta feature, no se esconden en una lista de excepciones (ver Assumptions).
- **Regla sin archivos que la ejerciten**: una regla que no encuentra ningún archivo de su alcance (por ejemplo, por un cambio de nombres de carpeta) debe hacer fallar la verificación, para que no quede pasando en vacío.

## Requirements *(mandatory)*

### Functional Requirements

**Ejecución y reporte**

- **FR-001**: El backend MUST tener una verificación automática de arquitectura que corra como parte de los tests unitarios del backend, sin pasos manuales adicionales y sin base de datos, caché ni red.
- **FR-002**: La verificación MUST poder correrse también sola, con un comando propio documentado.
- **FR-003**: Ante una violación, la verificación MUST fallar e informar, por cada violación: el nombre de la regla, una frase con el motivo (referida a la sección de la constitución) y el par archivo de origen → archivo importado (o el archivo, para reglas sobre archivos).
- **FR-004**: La verificación MUST informar todas las violaciones en una sola corrida, no solo la primera.
- **FR-005**: La verificación MUST fallar si alguna regla no encuentra ningún archivo de su alcance, para que no quede pasando en vacío.
- **FR-006**: En CI, una violación MUST hacer fallar el job de build y tests unitarios del backend.

**Reglas (constitución §3 y §7)**

- **FR-010 (entidades)**: Ningún archivo fuera de `src/infrastructure/database/entities/` MUST definir una entidad de base de datos, ni llamarse como entidad (`*.entity.ts`).
- **FR-011 (controller)**: Un controller MUST NOT importar repositorios (de su módulo ni de otro) ni el ORM. MAY importar valores de entidad (FR-021).
- **FR-012 (repository)**: Un repository MUST NOT importar services, controllers ni módulos de NestJS de ningún dominio.
- **FR-013 (service)**: Un service MUST NOT importar controllers.
- **FR-014 (entre módulos)**: Un módulo de dominio MAY importar de otro solo su `.module.ts`, su `.service.ts`, su `.model.ts` y su `dto/`. MUST NOT importar su repository, su controller ni sus utilidades puras.
- **FR-015 (pureza)**: Todo archivo de la carpeta de un módulo que no sea uno de los cinco elementos obligatorios ni un test (el `.model.ts` y las utilidades puras) MUST NOT importar en tiempo de ejecución paquetes de NestJS, del ORM, de la caché ni repositorios, services, controllers o módulos de NestJS del proyecto. Las importaciones de solo tipos quedan permitidas, y también los valores de entidad (FR-021).
- **FR-016 (adapters hacia afuera)**: Un adapter MUST NOT importar nada de `modules/`.
- **FR-017 (adapters hacia adentro)**: Un módulo de dominio MAY importar de un proveedor solo su `.adapter.ts` y su `.module.ts`; MUST NOT importar su cliente HTTP ni sus DTOs crudos.
- **FR-018 (infraestructura y compartido)**: El código de `src/infrastructure/` y de `src/shared/` MUST NOT importar nada de `modules/`.
- **FR-019 (estructura)**: Cada carpeta de `src/modules/` MUST contener sus cinco elementos obligatorios: `<dominio>.module.ts`, `<dominio>.controller.ts`, `<dominio>.service.ts`, `<dominio>.repository.ts` y `dto/`.

**Estado inicial**

- **FR-020**: Los desvíos existentes MUST corregirse en esta feature, sin cambiar el comportamiento observable de ningún endpoint: los dos services que importan una excepción desde el cliente de WhoScored, y el seed de administrador que importa una función del repositorio de autenticación.
- **FR-021**: Las excepciones aceptadas MUST quedar declaradas junto a la regla, con su motivo. Al cierre de esta feature, la única excepción es la de **valores de entidad**: un controller o un archivo puro MAY importar de un archivo de entidad enumeraciones y constantes exportadas; MUST NOT importar la clase de la entidad. La verificación MUST comprobar qué se importa, no solo de dónde.

### Key Entities

- **Regla de arquitectura**: nombre, motivo con referencia a la constitución, alcance (qué archivos mira) y qué dependencias prohíbe o permite.
- **Violación**: regla incumplida, archivo de origen y archivo importado (o archivo infractor).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Con el código al cierre de la feature, la verificación pasa sin violaciones y sin otras excepciones que la de FR-021.
- **SC-002**: Para cada una de las reglas FR-010 a FR-019, una violación introducida a propósito hace fallar la verificación, y el mensaje permite identificar regla, archivo e importación sin abrir otra herramienta.
- **SC-003**: La verificación agrega menos de 30 segundos a la corrida de tests unitarios del backend.
- **SC-004**: Las specs 18 a 21 se implementan con la verificación activa; cualquier excepción que necesiten queda declarada con motivo en su plan.

## Assumptions

- **Sin enmienda de la constitución**: la herramienta que implemente la verificación es una librería utilitaria de desarrollo que no compite con ningún pilar del stack; entra por la cláusula de librerías utilitarias del §2 y se justifica en el Complexity Tracking del plan. El plan de la Entrega 3 preveía una enmienda; no hace falta.
- **Valores de entidad**: mover enumeraciones y constantes fuera de las entidades tocaría migraciones, DTOs y el front sin ganancia de arquitectura. Se acepta como excepción declarada y acotada (FR-021).
- **Corrección de desvíos**: la excepción de WhoScored se expone desde el adapter (su API pública); la normalización de email que usa el seed pasa a un lugar que la infraestructura pueda importar. El detalle es del plan.
- **Ciclos**: hay importaciones mutuas entre módulos de Nest (resueltas por el framework) y entre modelos. Detectar ciclos queda fuera de esta versión; puede agregarse como regla más adelante.
- **Solo backend**: el frontend tiene otra estructura (§7) y queda fuera de esta feature.
- **Sin endpoints ni datos**: no hay contrato OpenAPI ni cambios en la base de datos.
