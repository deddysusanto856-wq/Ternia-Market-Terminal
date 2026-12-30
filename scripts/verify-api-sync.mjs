import { API_PROVIDER_COUNT, buildApiProbes } from './api-sync-catalog.mjs';

const MODES = { quick: { rounds: 1, concurrency: 4, pauseMs: 250 }, full: { rounds: 3, concurrency: 4, pauseMs: 500 }, stress: { rounds: 10, concurrency: 4, pauseMs: 1_000 } };
const args = process.argv.slice(2);
const modeIndex = args.indexOf('--mode');
const mode = modeIndex >= 0 ? args[modeIndex + 1] : 'quick';
if (!Object.hasOwn(MODES, mode)) {
  console.error(`Mode tidak dikenal: ${mode}. Gunakan quick, full, atau stress.`);
  process.exit(2);
}

const baseArg = args.find((value) => value.startsWith('--base='));
const base = (baseArg?.slice('--base='.length) || process.env.API_SYNC_BASE_URL || 'https://ternia-market-terminal-max.vercel.app').replace(/\/+$/, '');
const timeoutMs = Number(process.env.API_SYNC_TIMEOUT_MS || 15_000);
if (!Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > 120_000) {
  console.error('API_SYNC_TIMEOUT_MS harus berupa angka antara 100 dan 120000.');
  process.exit(2);
}

const probes = buildApiProbes();
const { rounds, concurrency, pauseMs } = MODES[mode];

function classify(status, empty) {
  if (status === 0) return 'network-error';
  if (status === 200) return empty ? 'empty-data' : 'healthy';
  if (status === 403 || status === 451) return 'region-blocked';
  if (status === 429) return 'rate-limited';
  if (status === 502 || status === 504) return 'proxy-unreachable';
  if (status >= 500) return 'upstream-error';
  if (status === 404) return 'endpoint-not-found';
  if (status >= 400) return 'request-rejected';
  return `http-${status}`;
}

function recommendation(state) {
  return {
    'network-error': 'Periksa DNS, egress jaringan, dan ketersediaan origin; hasil ini belum menguji kondisi provider.',
    timeout: 'Periksa latensi origin/provider, timeout proxy, dan beban fungsi serverless.',
    'region-blocked': 'Periksa pembatasan geografis dan region deployment; jangan tandai sebagai sukses.',
    'rate-limited': 'Periksa kuota provider, Retry-After, cache, dan batas paralel.',
    'proxy-unreachable': 'Periksa log proxy, konektivitas upstream, timeout, dan status provider.',
    'upstream-error': 'Periksa status API provider dan payload/parameter endpoint yang diproksikan.',
    'endpoint-not-found': 'Validasi ulang path publik provider dan prefix base URL di katalog.',
    'request-rejected': 'Validasi metode, parameter, versi API, dan format query untuk endpoint.',
    'empty-data': 'Periksa parameter, parser payload, serta apakah provider sedang mengembalikan data kosong.',
  }[state];
}

function isEmptyData(text) {
  if (text.length > 64 * 1024) return false;
  try {
    const data = JSON.parse(text);
    if (Array.isArray(data)) return data.length === 0;
    return Boolean(data && typeof data === 'object' && Array.isArray(data.data) && data.data.length === 0);
  } catch {
    return text.trim().length === 0;
  }
}

async function probe(spec, round) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();
  try {
    const response = await fetch(`${base}${spec.path}`, {
      headers: { Accept: 'application/json, text/plain;q=0.9, */*;q=0.5', 'User-Agent': `Ternia-API-Sync/${mode}` },
      signal: controller.signal,
      redirect: 'error',
    });
    const text = await response.text();
    const empty = response.status === 200 && isEmptyData(text);
    return {
      provider: spec.provider,
      route: spec.route,
      round,
      status: response.status,
      state: classify(response.status, empty),
      elapsedMs: Math.round(performance.now() - started),
      cache: response.headers.get('x-data-cache') || 'unreported',
      retryAfter: response.headers.get('retry-after'),
      responseBytes: Buffer.byteLength(text),
    };
  } catch (error) {
    return {
      provider: spec.provider,
      route: spec.route,
      round,
      status: 0,
      state: error?.name === 'AbortError' ? 'timeout' : 'network-error',
      errorCode: error?.cause?.code || undefined,
      elapsedMs: Math.round(performance.now() - started),
      cache: 'unreported',
      retryAfter: null,
      responseBytes: 0,
    };
  } finally {
    clearTimeout(timeout);
  }
}

const results = [];
for (let round = 1; round <= rounds; round++) {
  for (let offset = 0; offset < probes.length; offset += concurrency) {
    results.push(...await Promise.all(
      probes.slice(offset, offset + concurrency).map((spec) => probe(spec, round)),
    ));
  }
  if (round < rounds) await new Promise((resolve) => setTimeout(resolve, pauseMs));
}

const grouped = results.reduce(
  (groups, result) => groups.set(result.provider, [...(groups.get(result.provider) || []), result]),
  new Map(),
);
const healthyProviders = [...grouped].filter(([, checks]) => checks.every((check) => check.state === 'healthy')).length;
const failedChecks = results.filter((result) => result.state !== 'healthy');
const failuresByState = new Map();
for (const result of failedChecks) failuresByState.set(result.state, (failuresByState.get(result.state) || 0) + 1);
const recommendations = [...failuresByState].map(([state, count]) => ({ state, count, action: recommendation(state) }));
const sortedTimes = results.map((result) => result.elapsedMs).sort((a, b) => a - b);
const p95Ms = sortedTimes.length ? sortedTimes[Math.ceil(sortedTimes.length * 0.95) - 1] : 0;
const routeGroups = results.reduce((groups, result) => {
  const key = `${result.provider}:${result.route}`;
  groups.set(key, [...(groups.get(key) || []), result]);
  return groups;
}, new Map());
const routeResults = [...routeGroups.values()].map((checks) => ({
  provider: checks[0].provider,
  route: checks[0].route,
  healthyChecks: checks.filter((check) => check.state === 'healthy').length,
  totalChecks: checks.length,
  states: checks.reduce((counts, check) => counts.set(check.state, (counts.get(check.state) || 0) + 1), new Map()),
  cache: checks.reduce((counts, check) => counts.set(check.cache, (counts.get(check.cache) || 0) + 1), new Map()),
  averageLatencyMs: Math.round(checks.reduce((sum, check) => sum + check.elapsedMs, 0) / checks.length),
}));
const compactRoutes = routeResults.map((route) => ({
  ...route,
  states: Object.fromEntries(route.states),
  cache: Object.fromEntries(route.cache),
}));

console.log(`Sinkronisasi API: mode=${mode}, putaran=${rounds}, provider=${grouped.size}/${API_PROVIDER_COUNT}, route=${probes.length}, request=${results.length}`);
console.log(`Origin: ${base}`);
for (const [provider, checks] of grouped) {
  const healthy = checks.filter((check) => check.state === 'healthy').length;
  const states = [...new Set(checks.map((check) => check.state))].join(',');
  const average = Math.round(checks.reduce((sum, check) => sum + check.elapsedMs, 0) / checks.length);
  console.log(`${provider.padEnd(16)} ${healthy}/${checks.length} sehat | ${states} | rata-rata ${average}ms`);
}

const report = {
  mode,
  origin: base,
  rounds,
  providerCoverage: `${grouped.size}/${API_PROVIDER_COUNT}`,
  providerCoveragePercent: Math.round(grouped.size / API_PROVIDER_COUNT * 100),
  healthyProviders: `${healthyProviders}/${API_PROVIDER_COUNT}`,
  routeCoverage: `${new Set(probes.map((probeSpec) => probeSpec.route + ':' + probeSpec.provider)).size}/${probes.length}`,
  checks: results.length,
  healthyChecks: results.length - failedChecks.length,
  failedChecks: failedChecks.length,
  latencyMs: { p95: p95Ms },
  recommendations,
  routeResults: compactRoutes,
};
console.log(JSON.stringify(report, null, 2));
if (grouped.size !== API_PROVIDER_COUNT || failedChecks.length > 0) process.exitCode = 1;
