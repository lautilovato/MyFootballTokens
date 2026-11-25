// Reglas de arquitectura del backend (spec 17-test-arquitectura, constitución §3 y §7).
// Las verifica back/test/architecture/architecture.spec.ts dentro de `npm test`; para correrlas
// solas: `npm run test:arch`. Cada regla aplica a las importaciones en tiempo de ejecución salvo
// que diga lo contrario: un `import type` desaparece al compilar y no acopla capas.
//
// Excepción declarada (FR-021): los controllers y los archivos puros pueden importar de un
// archivo de entidad enumeraciones y constantes (no la clase). Estas reglas los dejan pasar hacia
// las entidades; el test comprueba qué se importa (comprobación `entity-values-only`).

/** Archivo puro: lo que hay en la carpeta de un módulo fuera de sus cinco elementos (§7). */
const PURE_FILE = {
  path: '^src/modules/[^/]+/[^/]+\\.ts$',
  pathNot: '\\.(module|controller|service|repository|spec)\\.ts$',
};

const RUNTIME_ONLY = { dependencyTypesNot: ['type-only'] };

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'entities-only-in-infrastructure',
      comment:
        '§7 Capa de Infraestructura: las entidades de MikroORM se declaran solo en src/infrastructure/database/entities/.',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/infrastructure/database/entities/' },
      to: { path: 'node_modules/@mikro-orm/decorators/', ...RUNTIME_ONLY },
    },
    {
      name: 'controller-no-repository',
      comment:
        '§3/§7: un controller delega en su service; no accede a repositorios ni al ORM.',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/[^/]+\\.controller\\.ts$' },
      to: {
        path: ['\\.repository\\.ts$', 'node_modules/@mikro-orm/'],
        ...RUNTIME_ONLY,
      },
    },
    {
      name: 'repository-no-upper-layers',
      comment:
        '§3: un repository solo maneja persistencia; no depende de services, controllers ni módulos de Nest.',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/[^/]+\\.repository\\.ts$' },
      to: { path: '^src/.*\\.(service|controller|module)\\.ts$', ...RUNTIME_ONLY },
    },
    {
      name: 'service-no-controller',
      comment: '§3: la lógica de negocio no depende de la capa HTTP.',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/[^/]+\\.service\\.ts$' },
      to: { path: '\\.controller\\.ts$', ...RUNTIME_ONLY },
    },
    {
      name: 'module-public-surface',
      comment:
        '§7: otro módulo de dominio se consume solo por su .module, .service, .model o dto/; nunca por su repository, controller o utilidades.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/' },
      to: {
        path: '^src/modules/',
        pathNot: [
          '^src/modules/$1/',
          '^src/modules/[^/]+/[^/]+\\.(module|service|model)\\.ts$',
          '^src/modules/[^/]+/dto/',
        ],
        ...RUNTIME_ONLY,
      },
    },
    {
      name: 'pure-domain-logic',
      comment:
        '§7 Modelo del dominio / utilidades puras: sin NestJS, sin inyección, sin base de datos ni caché.',
      severity: 'error',
      from: PURE_FILE,
      to: {
        path: [
          'node_modules/(@nestjs|@mikro-orm|cache-manager|keyv|@keyv|redis)/',
          '^src/.*\\.(module|controller|service|repository)\\.ts$',
          '^src/modules/[^/]+/dto/',
          '^src/adapters/',
          '^src/infrastructure/(?!database/entities/)',
          '^src/shared/(?!matching/)',
        ],
        ...RUNTIME_ONLY,
      },
    },
    {
      name: 'adapter-no-modules',
      comment: '§3/§7 Capa de Adapters: un adapter aísla al proveedor y no conoce los dominios.',
      severity: 'error',
      from: { path: '^src/adapters/' },
      to: { path: '^src/modules/' },
    },
    {
      name: 'adapter-public-surface',
      comment:
        '§7 Capa de Adapters: los dominios usan el adapter y su módulo, nunca el cliente HTTP ni los DTOs crudos del proveedor.',
      severity: 'error',
      from: { path: '^src/modules/' },
      to: { path: '^src/adapters/', pathNot: '\\.(adapter|module)\\.ts$' },
    },
    {
      name: 'infrastructure-no-modules',
      comment: '§7: la infraestructura está separada de los módulos de dominio y no depende de ellos.',
      severity: 'error',
      from: { path: '^src/infrastructure/' },
      to: { path: '^src/modules/' },
    },
    {
      name: 'cache-only-through-app-cache',
      comment:
        '§7 y spec 19 research #9: la caché se usa solo por AppCache (src/shared/cache/), que nunca lanza y cuenta cada lectura por área (FR-012).',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/shared/cache/' },
      to: { path: 'node_modules/(@nestjs/cache-manager|cache-manager|keyv|@keyv)/', ...RUNTIME_ONLY },
    },
    {
      name: 'prom-client-only-in-shared-metrics',
      comment:
        'Spec 19 research #9: las métricas Prometheus se definen y registran solo en src/shared/metrics/ (un registro propio por app).',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/shared/metrics/' },
      to: { path: 'node_modules/prom-client/', ...RUNTIME_ONLY },
    },
    {
      name: 'shared-no-modules',
      comment: '§7: el código compartido no depende de ningún módulo de dominio.',
      severity: 'error',
      from: { path: '^src/shared/' },
      to: { path: '^src/modules/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '\\.spec\\.ts$' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      extensions: ['.ts', '.js', '.json'],
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
    },
  },
};
