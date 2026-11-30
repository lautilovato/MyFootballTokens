// Comprobaciones de arquitectura (spec 17-test-arquitectura). dependency-cruiser verifica las
// dependencias entre archivos con las reglas de back/.dependency-cruiser.cjs; este archivo lo
// ejecuta y agrega lo que no es una dependencia: ubicación de entidades, estructura de los
// módulos, qué se importa de una entidad y que ninguna regla quede sin alcance.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

export interface Violation {
  rule: string;
  reason: string;
  from: string;
  to?: string;
}

interface CruiseRule {
  name: string;
  comment?: string;
  from: { path?: string | string[]; pathNot?: string | string[] };
}

interface CruiseResult {
  modules: { source: string }[];
  summary: {
    violations: { from: string; to: string; rule: { name: string } }[];
    ruleSetUsed: { forbidden?: CruiseRule[] };
  };
}

/** Carpeta `back/`: los scripts de npm (y por lo tanto Jest) corren desde ahí. */
export const BACK_ROOT = process.cwd();
const ENTITIES_DIR = 'src/infrastructure/database/entities/';
const MODULE_ELEMENTS = ['module', 'controller', 'service', 'repository'] as const;

const REASONS = {
  'entity-file-location':
    '§7 Capa de Infraestructura: las entidades de MikroORM se declaran solo en src/infrastructure/database/entities/.',
  'module-structure':
    '§7 Módulos de Dominio: cada módulo tiene <dominio>.module.ts, .controller.ts, .service.ts, .repository.ts y dto/.',
  'entity-values-only':
    'Excepción declarada (spec 17, FR-021): de una entidad solo se importan enumeraciones y constantes, nunca la clase.',
  'rule-has-scope':
    'Spec 17, FR-005: una regla que no encuentra archivos de su alcance pasaría en vacío.',
} as const;

const toPosix = (p: string) => p.split(sep).join('/');

/** Ejecuta dependency-cruiser sobre src/ y devuelve su salida JSON. */
export function runDependencyCruiser(): CruiseResult {
  const cli = join(BACK_ROOT, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs');
  const args = [cli, 'src', '--config', '.dependency-cruiser.cjs', '--output-type', 'json'];
  let output: string;
  try {
    output = execFileSync(process.execPath, args, {
      cwd: BACK_ROOT,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    });
  } catch (error) {
    // Con violaciones el CLI termina con código distinto de 0, pero igual escribe el JSON.
    const stdout = (error as { stdout?: string }).stdout;
    if (!stdout) throw error;
    output = stdout;
  }
  return JSON.parse(output) as CruiseResult;
}

/** Violaciones de las reglas `forbidden`, con el motivo (`comment`) de cada regla. */
export function dependencyViolations(result: CruiseResult): Violation[] {
  const rules = result.summary.ruleSetUsed.forbidden ?? [];
  return result.summary.violations.map((v) => ({
    rule: v.rule.name,
    reason: rules.find((r) => r.name === v.rule.name)?.comment ?? '',
    from: v.from,
    to: v.to,
  }));
}

const asArray = (value?: string | string[]) =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

/** FR-005: cada regla tiene que coincidir con al menos un archivo cruzado. */
export function rulesWithoutScope(result: CruiseResult): Violation[] {
  const sources = result.modules.map((m) => m.source);
  return (result.summary.ruleSetUsed.forbidden ?? [])
    .filter((rule) => {
      const paths = asArray(rule.from.path).map((p) => new RegExp(p));
      const pathNots = asArray(rule.from.pathNot).map((p) => new RegExp(p));
      return !sources.some(
        (s) => (paths.length === 0 || paths.some((r) => r.test(s))) && !pathNots.some((r) => r.test(s)),
      );
    })
    .map((rule) => ({
      rule: 'rule-has-scope',
      reason: REASONS['rule-has-scope'],
      from: `.dependency-cruiser.cjs#${rule.name}`,
    }));
}

/** Todos los .ts de back/src (sin tests), en rutas relativas a back/ con barras normales. */
export function listSourceFiles(dir = join(BACK_ROOT, 'src')): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return listSourceFiles(full);
    if (!name.endsWith('.ts') || name.endsWith('.spec.ts')) return [];
    return [toPosix(relative(BACK_ROOT, full))];
  });
}

/**
 * Archivo puro (§7): lo que está en la carpeta de un módulo fuera de sus cinco elementos, es
 * decir el `.model.ts` y las utilidades. Mismo criterio que `PURE_FILE` en .dependency-cruiser.cjs.
 */
export function isPureModuleFile(file: string): boolean {
  return (
    /^src\/modules\/[^/]+\/[^/]+\.ts$/.test(file) &&
    !/\.(module|controller|service|repository|spec)\.ts$/.test(file)
  );
}

const isController = (file: string) => /^src\/modules\/[^/]+\/[^/]+\.controller\.ts$/.test(file);

function parse(file: string): ts.SourceFile {
  const text = readFileSync(join(BACK_ROOT, file), 'utf8');
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

function importsOf(source: ts.SourceFile): ts.ImportDeclaration[] {
  return source.statements.filter(ts.isImportDeclaration);
}

function specifierOf(decl: ts.ImportDeclaration): string {
  return (decl.moduleSpecifier as ts.StringLiteral).text;
}

/** Resuelve un import relativo a una ruta de back/ (sin extensión → `.ts`). */
function resolveRelative(file: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) return undefined;
  const base = toPosix(relative(BACK_ROOT, resolve(BACK_ROOT, dirname(file), specifier)));
  return base.endsWith('.ts') ? base : `${base}.ts`;
}

/** FR-010: ningún `*.entity.ts` ni `EntitySchema`/`defineEntity` fuera de la carpeta de entidades. */
export function entityFileLocation(files: string[]): Violation[] {
  const outside = files.filter((f) => !f.startsWith(ENTITIES_DIR));
  const misplaced = outside
    .filter((f) => f.endsWith('.entity.ts'))
    .map((f) => ({ rule: 'entity-file-location', reason: REASONS['entity-file-location'], from: f }));
  const schemas = outside.flatMap((file) =>
    importsOf(parse(file))
      .filter((d) => specifierOf(d).startsWith('@mikro-orm/') && !d.importClause?.isTypeOnly)
      .flatMap((d) => {
        const bindings = d.importClause?.namedBindings;
        if (!bindings || !ts.isNamedImports(bindings)) return [];
        return bindings.elements
          .filter((e) => !e.isTypeOnly)
          .map((e) => (e.propertyName ?? e.name).text)
          .filter((name) => name === 'EntitySchema' || name === 'defineEntity')
          .map((name) => ({
            rule: 'entity-file-location',
            reason: REASONS['entity-file-location'],
            from: file,
            to: `${specifierOf(d)} (${name})`,
          }));
      }),
  );
  return [...misplaced, ...schemas];
}

/** FR-019: cada carpeta de src/modules/ tiene sus cinco elementos obligatorios. */
export function moduleStructure(): Violation[] {
  const modulesDir = join(BACK_ROOT, 'src/modules');
  return readdirSync(modulesDir)
    .filter((name) => statSync(join(modulesDir, name)).isDirectory())
    .flatMap((domain) => {
      const expected = [...MODULE_ELEMENTS.map((e) => `${domain}.${e}.ts`), 'dto/'];
      return expected
        .filter((element) => !existsSync(join(modulesDir, domain, element)))
        .map((element) => ({
          rule: 'module-structure',
          reason: REASONS['module-structure'],
          from: `src/modules/${domain}/`,
          to: `falta ${element}`,
        }));
    });
}

/** Nombres que un archivo de entidad exporta como `export enum` o `export const`. */
function exportedEntityValues(entityFile: string): Set<string> {
  const names = new Set<string>();
  const isExported = (node: ts.Node) =>
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  for (const statement of parse(entityFile).statements) {
    if (!isExported(statement)) continue;
    if (ts.isEnumDeclaration(statement)) names.add(statement.name.text);
    if (
      ts.isVariableStatement(statement) &&
      statement.declarationList.getFirstToken()?.kind === ts.SyntaxKind.ConstKeyword
    ) {
      for (const decl of statement.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) names.add(decl.name.text);
      }
    }
  }
  return names;
}

/**
 * FR-021: en controllers y archivos puros, lo que se importa como valor desde una entidad tiene
 * que ser una enumeración o una constante exportada, nunca la clase de la entidad.
 */
export function entityValuesOnly(files: string[]): Violation[] {
  const violation = (from: string, to: string): Violation => ({
    rule: 'entity-values-only',
    reason: REASONS['entity-values-only'],
    from,
    to,
  });
  return files
    .filter((f) => isController(f) || isPureModuleFile(f))
    .flatMap((file) =>
      importsOf(parse(file)).flatMap((decl) => {
        const target = resolveRelative(file, specifierOf(decl));
        if (!target?.startsWith(ENTITIES_DIR) || decl.importClause?.isTypeOnly) return [];
        const clause = decl.importClause;
        const bindings = clause?.namedBindings;
        if (!clause || clause.name || (bindings && ts.isNamespaceImport(bindings))) {
          return [violation(file, `${target} (import sin nombres, por defecto o *)`)];
        }
        if (!bindings) return [];
        const allowed = exportedEntityValues(target);
        return bindings.elements
          .filter((e) => !e.isTypeOnly)
          .map((e) => (e.propertyName ?? e.name).text)
          .filter((name) => !allowed.has(name))
          .map((name) => violation(file, `${target} (${name})`));
      }),
    );
}

export function formatViolations(violations: Violation[]): string {
  const lines = violations.map((v) => {
    const target = v.to ? `${v.from} → ${v.to}` : v.from;
    return `[${v.rule}] ${v.reason}\n    ${target}`;
  });
  return `${violations.length} violación(es) de arquitectura:\n\n${lines.join('\n\n')}\n`;
}
