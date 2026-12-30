import { FINANCIAL_SOURCES } from '../server/financial-proxy-core.mjs';

const args = process.argv.slice(2);
const modeIndex = args.indexOf('--mode');
const mode = modeIndex >= 0 ? args[modeIndex + 1] : 'quick';
const modeRounds = { quick: 1, full: 3, stress: 10 };
if (!Object.hasOwn(modeRounds, mode)) {
  throw new Error(`Mode tidak dikenal: ${mode}. Gunakan quick, full, atau stress.`);
}

const rounds = modeRounds[mode];
const baseArg = args.find((value) => value.startsWith('--base='));
const base = (baseArg?.slice('--base='.length) || process.env.API_SYNC_BASE_URL || 'https://ternia-market-terminal-max.vercel.app').replace(/\/$/, '');
const timeoutMs = Number(process.env.API_SYNC_TIMEOUT_MS || 15000);

const financialProbes = {
  okx: '/api/financial/okx/api/v5/market/time',
  bybit: '/api/financial/bybit/v5/market/time',
  coinbase: '/api/financial/coinbase/time',
  kraken: '/api/financial/kraken/0/public/Time',
  gate: '/api/financial/gate/api/v4/spot/time',
  bitfinex: '/api/financial/bitfinex/v2/platform/status',
  bitget: '/api/financial/bitget/api/v2/public/time',
  kucoin: '/api/financial/kucoin/api/v1/timestamp',
  mexc: '/api/financial/mexc/api/v3/time',
  poloniex: '/api/financial/poloniex/public',
  cryptocom: '/api/financial/cryptocom/exchange/v1/public/get-ticker',
  biquote: '/api/financial/biquote/api/quote?symbol=XAUUSD',
  yahoo: '/api/financial/yahoo/v8/finance/chart/BTC-USD?interval=1d&range=1d',
  geckoterminal: '/api/financial/geckoterminal/api/v2/ping',
  dexpaprika: '/api/financial/dexpaprika/coins',
  coinpaprika: '/api/financial/coinpaprika/v1/time',
  coingecko: '/api/financial/coingecko/api/v3/ping',
  frankfurter: '/api/financial/frankfurter/v1/latest',
  bankofcanada: '/api/financial/bankofcanada/valet/observations/FXUSDCAD/json',
  worldbank: '/api/financial/worldbank/v2/country/us/indicator/SP.POP.TOTL?format=json',
  fawaz: '/api/financial/fawaz/npm/@fawazahmed0/currency-api@latest/v1/currencies.json',
};

const missingProviders = Object.keys(FINANCIAL_SOURCES).filter((provider) => !financialProbes[provider]);
if (missingProviders.length) throw new Error(`Probe belum didefinisikan: ${missingProviders.join(', ')}`);

const probes = [
  ...Object.entries(financialProbes).map(([provider, path]) => ({ provider, path })),
  { provider: 'binance-spot', path: '/api/market/spot/api/v3/time' },
  { provider: 'binance-futures', path: '/api/market/futures/fapi/v1/time' },
];

function statusClass(status) {
  if (status === 200) return 'healthy';
  if (status === 403) return 'region-blocked';
  if (status === 451) return 'region-blocked';
  if (status === 429) return 'rate-limited';
  if (status === 404) return 'endpoint-not-found';
  if (status >= 500) return 'provider-outage';
  if (status === 502) return 'proxy-unreachable';
  return `http-${status}`;
}

async function probe(probeSpec, round) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();
  try {
    const response = await fetch(`${base}${probeSpec.path}`, {
      headers: { 'User-Agent': `Ternia-API-Stress/${mode}` },
      signal: controller.signal,
      redirect: 'error',
    });
    const elapsedMs = Math.round(performance.now() - started);
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { data = null; }
    return {
      provider: probeSpec.provider,
      round,
      status: response.status,
      state: statusClass(response.status),
      elapsedMs,
      cache: response.headers.get('x-data-cache') || null,
      responseBytes: Buffer.byteLength(text),
      empty: Array.isArray(data) ? data.length === 0 : Boolean(data && Array.isArray(data.data) && data.data.length === 0),
    };
  } catch (error) {
    return {
      provider: probeSpec.provider,
      round,
      status: 0,
      state: error?.name === 'AbortError' ? 'timeout' : 'network-error',
      elapsedMs: Math.round(performance.now() - started),
      cache: null,
      responseBytes: 0,
      empty: false,
    };
  } finally {
    clearTimeout(timeout);
  }
}

const results = [];
const concurrency = mode === 'stress' ? 8 : 4;
for (let round = 1; round <= rounds; round++) {
  for (let offset = 0; offset < probes.length; offset += concurrency) {
    const batch = probes.slice(offset, offset + concurrency);
    results.push(...await Promise.all(batch.map((probeSpec) => probe(probeSpec, round))));
  }
  if (round < rounds) await new Promise((resolve) => setTimeout(resolve, mode === 'stress' ? 500 : 250));
}

const summary = new Map();
for (const result of results) {
  if (!summary.has(result.provider)) summary.set(result.provider, []);
  summary.get(result.provider).push(result);
}

console.log(`API sync verification: ${mode} mode, ${rounds} round(s), ${probes.length} providers`);
console.log(`Origin: ${base}`);
for (const [provider, providerResults] of summary) {
  const healthy = providerResults.filter((result) => result.status === 200).length;
  const states = [...new Set(providerResults.map((result) => result.state))].join(',');
  const avgMs = Math.round(providerResults.reduce((sum, result) => sum + result.elapsedMs, 0) / providerResults.length);
  console.log(`${provider.padEnd(18)} ${healthy}/${providerResults.length} healthy | ${states} | avg ${avgMs}ms`);
}

const covered = summary.size;
const failedLiveChecks = results.filter((result) => result.status !== 200);
const report = {
  mode,
  origin: base,
  rounds,
  catalogProviders: covered,
  expectedProviders: probes.length,
  coveragePercent: probes.length ? Math.round(covered / probes.length * 100) : 0,
  healthyChecks: results.length - failedLiveChecks.length,
  totalChecks: results.length,
  failedLiveChecks: failedLiveChecks.length,
  results,
};
console.log(JSON.stringify(report, null, 2));

if (covered !== probes.length) process.exitCode = 2;
if (failedLiveChecks.length === results.length) process.exitCode = 1;
