/**
 * Medición de carga de `GET /ranking/players` (spec 20-ranking-alta-frecuencia, US1).
 *
 * Contrato: `.specify/specs/20-ranking-alta-frecuencia/contracts/measurement-report.md`.
 * Procedimiento: `quickstart.md` de la misma carpeta.
 *
 * Script de desarrollo: no es código de producción ni entra en el test de arquitectura. Usa solo
 * módulos de Node, `fetch` y `dotenv` (ya presente) para leer `back/.env`.
 *
 *   npm run load:ranking -- --scenario antes-con-redis [--url …] [--clients 50] [--warmup 10] [--duration 60]
 *
 * Carga de referencia (spec, clarificación 3): N clientes concurrentes que mandan el siguiente
 * pedido apenas reciben la respuesta, sin ritmo fijo. Los percentiles son exactos (rango más
 * cercano sobre todas las muestras de la ventana). Las consultas a la base por pedido salen de
 * `pg_stat_database` (research #2): no hay métrica de producción para eso.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import * as dotenv from 'dotenv';

const BACK_DIR = resolve(__dirname, '..', '..');
const REPO_DIR = resolve(BACK_DIR, '..');
const OUTPUT_DIR = join(REPO_DIR, '.specify', 'specs', '20-ranking-alta-frecuencia', 'measurements');
const RANKING_ROUTE = '/ranking/players';
const DATABASE = 'player_market';
/** PostgreSQL publica las estadísticas de una sesión al terminar cada transacción, con demora. */
const STATS_SETTLE_MS = 2000;

dotenv.config({ path: join(BACK_DIR, '.env'), quiet: true });

interface Options {
  scenario: string;
  url: string;
  clients: number;
  warmupS: number;
  durationS: number;
}

class LoadError extends Error {}

function parseOptions(argv: string[]): Options {
  const raw = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new LoadError(`Argumento inesperado: ${arg}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new LoadError(`Falta el valor de ${arg}`);
    raw.set(arg.slice(2), value);
    i++;
  }

  const scenario = raw.get('scenario');
  if (!scenario || !/^[a-z0-9-]+$/.test(scenario)) {
    throw new LoadError('--scenario es obligatorio (letras minúsculas, números y guiones)');
  }

  const positive = (name: string, fallback: number): number => {
    const value = Number(raw.get(name) ?? fallback);
    if (!Number.isInteger(value) || value <= 0) throw new LoadError(`--${name} debe ser un entero positivo`);
    return value;
  };

  return {
    scenario,
    url: (raw.get('url') ?? process.env.LOAD_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    clients: positive('clients', 50),
    warmupS: positive('warmup', 10),
    durationS: positive('duration', 60),
  };
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new LoadError(`Falta la variable de entorno ${name}`);
  return value;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Carpetas donde se instalan `docker` y `git`. Los ejecutables se buscan solo acá y no en el `PATH`
 * del proceso, que se puede modificar para que se ejecute otro binario con el mismo nombre.
 */
const BINARY_DIRS =
  process.platform === 'win32'
    ? [
        String.raw`C:\Program Files\Docker\Docker\resources\bin`,
        join(os.homedir(), 'AppData', 'Local', 'Programs', 'DockerDesktop', 'resources', 'bin'),
        String.raw`C:\Program Files\Git\cmd`,
      ]
    : ['/usr/bin', '/bin', '/usr/local/bin', '/opt/homebrew/bin', '/Applications/Docker.app/Contents/Resources/bin'];

/** Ruta absoluta de un ejecutable, buscada en `BINARY_DIRS`. */
function binary(name: string): string {
  const file = process.platform === 'win32' ? `${name}.exe` : name;
  const found = BINARY_DIRS.map((dir) => join(dir, file)).find((candidate) => existsSync(candidate));
  if (!found) throw new LoadError(`No se encontró ${name} en: ${BINARY_DIRS.join(', ')}`);
  return found;
}

// --- HTTP ---------------------------------------------------------------------------------------

async function login(url: string): Promise<string> {
  const response = await fetch(`${url}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: requireEnv('LOAD_USER_EMAIL'), password: requireEnv('LOAD_USER_PASSWORD') }),
  });
  if (!response.ok) throw new LoadError(`No se pudo iniciar sesión: ${response.status}`);
  const body = (await response.json()) as { accessToken?: string };
  if (!body.accessToken) throw new LoadError('El login no devolvió accessToken');
  return body.accessToken;
}

async function cacheStatus(url: string): Promise<string> {
  try {
    const response = await fetch(`${url}/health/ready`);
    // Estado agregado de la spec 19: `degraded` cuando solo la caché está caída.
    const body = (await response.json()) as { status?: string };
    return body.status ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

interface Window {
  latencies: number[];
  errors: number;
  firstError?: string;
}

/** `clients` trabajadores en bucle cerrado; solo se mide lo que termina dentro de [from, to). */
async function runLoad(url: string, token: string, clients: number, from: number, to: number): Promise<Window> {
  const window: Window = { latencies: [], errors: 0 };
  const target = `${url}${RANKING_ROUTE}`;
  const headers = { authorization: `Bearer ${token}` };

  const worker = async () => {
    while (performance.now() < to) {
      const start = performance.now();
      let ok = false;
      let reason = '';
      try {
        const response = await fetch(target, { headers });
        await response.arrayBuffer();
        ok = response.status === 200;
        if (!ok) reason = `status ${response.status}`;
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
      }
      const end = performance.now();
      if (start < from || end >= to) continue;
      if (ok) {
        window.latencies.push(end - start);
      } else {
        window.errors++;
        window.firstError ??= reason;
      }
    }
  };

  await Promise.all(Array.from({ length: clients }, () => worker()));
  return window;
}

async function warmup(url: string, token: string, clients: number, seconds: number): Promise<void> {
  const now = performance.now();
  // El calentamiento usa la misma carga y descarta las muestras.
  const window = await runLoad(url, token, clients, now, now + seconds * 1000);
  if (window.latencies.length === 0) {
    throw new LoadError(`El calentamiento no obtuvo ningún 200 (${window.firstError ?? 'sin respuesta'})`);
  }
}

// --- Prometheus ---------------------------------------------------------------------------------

interface MetricsSnapshot {
  cache: Record<'hit' | 'miss' | 'error', number>;
  buckets: Record<string, number>;
  count: number;
}

/** `a="1",b="x\"y"` → `{ a: '1', b: 'x\"y' }`. Recorre el texto a mano: un regex con escapes hace backtracking. */
function parseLabels(raw: string): Record<string, string> {
  const labels: Record<string, string> = {};
  let i = 0;
  while (i < raw.length) {
    const open = raw.indexOf('="', i);
    if (open === -1) break;
    const name = raw.slice(i, open).trim();
    let end = open + 2;
    while (end < raw.length && raw[end] !== '"') end += raw[end] === '\\' ? 2 : 1;
    labels[name] = raw.slice(open + 2, end);
    i = raw[end + 1] === ',' ? end + 2 : end + 1;
  }
  return labels;
}

async function readMetrics(url: string): Promise<MetricsSnapshot> {
  const response = await fetch(`${url}/metrics`, { headers: { 'x-api-key': requireEnv('ADMIN_API_KEY') } });
  if (response.status !== 200) throw new LoadError(`/metrics respondió ${response.status}`);
  const text = await response.text();

  const snapshot: MetricsSnapshot = { cache: { hit: 0, miss: 0, error: 0 }, buckets: {}, count: 0 };
  for (const line of text.split('\n')) {
    const match = /^(\w+)\{([^}]*)\}\s+(\S+)/.exec(line);
    if (!match) continue;
    const [, name, rawLabels, rawValue] = match;
    const labels = parseLabels(rawLabels);
    const value = Number(rawValue);

    if (name === 'player_market_cache_reads_total' && labels.area === 'ranking') {
      const result = labels.result as keyof MetricsSnapshot['cache'];
      if (result in snapshot.cache) snapshot.cache[result] += value;
    } else if (labels.route === RANKING_ROUTE && labels.method === 'GET') {
      if (name === 'player_market_http_request_duration_seconds_bucket') snapshot.buckets[labels.le] = value;
      if (name === 'player_market_http_request_duration_seconds_count') snapshot.count = value;
    }
  }
  return snapshot;
}

// --- PostgreSQL ---------------------------------------------------------------------------------

function psql(sql: string): string {
  const docker = binary('docker');
  try {
    return execFileSync(
      docker,
      ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', DATABASE, '-tAc', sql],
      { cwd: BACK_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
  } catch (error) {
    const detail = error instanceof Error ? error.message.split('\n')[0] : String(error);
    throw new LoadError(`psql falló: ${detail}`);
  }
}

const readTransactions = () =>
  Number(psql(`select xact_commit + xact_rollback from pg_stat_database where datname = '${DATABASE}'`));

function readDataVolume() {
  const count = (sql: string) => Number(psql(sql) || 0);
  return {
    players: count('select count(*) from "player"'),
    quotesInCurrentRun: count(
      `select count(*) from "player_quote" where "run_id" = (
         select r."id" from "quote_run" r
           join "valuation_strategy_version" v on v."id" = r."strategy_version_id"
           join "valuation_strategy" s on s."id" = v."strategy_id"
          where s."active" and r."status" = 'COMPLETED'
          order by r."finished_at" desc limit 1)`,
    ),
    ownedTokens: count(`select count(*) from "token" where "status" = 'de_usuario'`),
  };
}

// --- Resultado ----------------------------------------------------------------------------------

/** Percentil por rango más cercano sobre muestras ordenadas. */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

const round = (value: number, digits = 1) => Number(value.toFixed(digits));

function git(args: string[]): string {
  try {
    return execFileSync(binary('git'), args, { cwd: REPO_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function machine() {
  const cpus = os.cpus();
  return {
    cpu: cpus[0]?.model.trim() ?? 'unknown',
    cores: cpus.length,
    memoryGb: round(os.totalmem() / 1024 ** 3),
    os: `${os.platform()} ${os.release()}`,
    node: process.version,
  };
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const { url, clients, warmupS, durationS, scenario } = options;

  console.log(`[${scenario}] ${clients} clientes, ${warmupS}s de calentamiento, ${durationS}s de medición contra ${url}`);
  const token = await login(url);
  const status = await cacheStatus(url);
  const data = readDataVolume();

  await warmup(url, token, clients, warmupS);

  const metricsBefore = await readMetrics(url);
  const transactionsBefore = readTransactions();
  const from = performance.now();
  const window = await runLoad(url, token, clients, from, from + durationS * 1000);
  const metricsAfter = await readMetrics(url);
  await sleep(STATS_SETTLE_MS);
  const transactions = readTransactions() - transactionsBefore;

  const sorted = [...window.latencies].sort((a, b) => a - b);
  const requests = sorted.length;
  const total = requests + window.errors;

  const cache = {
    hit: metricsAfter.cache.hit - metricsBefore.cache.hit,
    miss: metricsAfter.cache.miss - metricsBefore.cache.miss,
    error: metricsAfter.cache.error - metricsBefore.cache.error,
  };
  const reads = cache.hit + cache.miss + cache.error;
  const buckets = Object.fromEntries(
    Object.entries(metricsAfter.buckets).map(([le, value]) => [le, value - (metricsBefore.buckets[le] ?? 0)]),
  );

  const result = {
    scenario,
    takenAt: new Date().toISOString(),
    commit: git(['rev-parse', '--short', 'HEAD']),
    dirty: git(['status', '--porcelain']).length > 0,
    cacheStatus: status,
    machine: machine(),
    load: { url: `${url}${RANKING_ROUTE}`, clients, warmupS, durationS },
    data,
    latencyMs: {
      p50: round(percentile(sorted, 50)),
      p95: round(percentile(sorted, 95)),
      p99: round(percentile(sorted, 99)),
      max: round(sorted.at(-1) ?? 0),
    },
    throughput: { requests, perSecond: round(requests / durationS) },
    errors: { count: window.errors, rate: total === 0 ? 0 : round(window.errors / total, 4), ...(window.firstError ? { first: window.firstError } : {}) },
    cache: { ...cache, hitRate: reads === 0 ? 0 : round(cache.hit / reads, 4) },
    db: { transactions, perRequest: requests === 0 ? 0 : round(transactions / requests, 2) },
    histogram: { le: buckets, count: metricsAfter.count - metricsBefore.count },
  };

  mkdirSync(OUTPUT_DIR, { recursive: true });
  const file = join(OUTPUT_DIR, `${scenario}.json`);
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);

  const { p50, p95, p99 } = result.latencyMs;
  console.log(
    `[${scenario}] p50 ${p50} ms · p95 ${p95} ms · p99 ${p99} ms · ${result.throughput.perSecond} ped/s · ` +
      `errores ${window.errors} · aciertos ${result.cache.hitRate} · consultas/ped ${result.db.perRequest} → ${file}`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof LoadError ? error.message : error);
  process.exit(1);
});
