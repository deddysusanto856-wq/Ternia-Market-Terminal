import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { execFileSync } from 'node:child_process';

const read = async (path) => readFile(path, 'utf8');
const write = async (path, content) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
};

for (const path of ['api/market/[...path].js', 'api/financial/[...path].js']) {
  let source = await read(path);
  const oldStart = "export default {\n  async fetch(request) {";
  const newStart = "export const config = { runtime: 'edge' };\n\nexport default async function handler(request) {";
  if (source.includes(oldStart)) {
    source = source.replace(oldStart, newStart);
    const oldEnd = "  },\n};\n";
    if (!source.endsWith(oldEnd)) throw new Error('Unexpected API handler footer: ' + path);
    source = source.slice(0, -oldEnd.length) + '}\n';
    await write(path, source);
  } else if (!source.includes("export const config = { runtime: 'edge' }")) {
    throw new Error('Unsupported API handler shape: ' + path);
  }
}

const packageJson = JSON.parse(await read('package.json'));
packageJson.scripts['test:proxy-security'] = 'node scripts/verify-proxy-security.mjs';
packageJson.scripts['test:market-gates'] = 'tsx scripts/verify-market-gates.ts';
packageJson.scripts.test = 'npm run lint && npm run test:proxy-security && npm run test:market-gates';
packageJson.scripts['test:api-sync:quick'] = 'node scripts/verify-api-sync.mjs --mode quick';
packageJson.devDependencies.esbuild = '^0.28.2';
packageJson.overrides = { ...(packageJson.overrides ?? {}), esbuild: '^0.28.2', glob: '15.0.20', minimatch: '11.0.31' };
await write('package.json', JSON.stringify(packageJson, null, 2) + '\n');
execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts'], { stdio: 'inherit' });

const apiSyncPath = 'scripts/verify-api-sync.mjs';
let apiSync = await read(apiSyncPath);
apiSync = apiSync.replace(
  "const BASE_DEFAULT = 'https://ternia-market-terminal.vercel.app';",
  "const BASE_DEFAULT = 'https://ternia-market-terminal-max.vercel.app';",
);
await write(apiSyncPath, apiSync);
await write('.nvmrc', '22\n');

const overlaysPath = 'src/vela/terniaOverlays.ts';
let overlaysSource = await read(overlaysPath);
const legacyTradeConnector = "        type: 'line',\n        points,\n        color,\n        lineWidth: 1.25,\n        lineStyle: 'solid',\n        overlay: true,\n      } as SeriesSpec);";
const modernTradeConnector = "        title: `cconn-${trade.id}`,\n        kind: 'line',\n        points,\n        style: { color, width: 1.25, lineStyle: 'solid' },\n        overlay: true,\n      });";
if (overlaysSource.includes(legacyTradeConnector)) {
  overlaysSource = overlaysSource.replace(legacyTradeConnector, modernTradeConnector);
  await write(overlaysPath, overlaysSource);
} else if (!overlaysSource.includes("style: { color, width: 1.25, lineStyle: 'solid' }")) {
  throw new Error('Unexpected Vela trade connector series shape');
}


const securityTest = `import assert from 'node:assert/strict';
import { resolveBinanceProxyRequest } from '../server/binance-proxy-core.mjs';
import { resolveFinancialProxyRequest } from '../server/financial-proxy-core.mjs';
import marketHandler, { config as marketConfig } from '../api/market/[...path].js';
import financialHandler, { config as financialConfig } from '../api/financial/[...path].js';

const binanceValid = resolveBinanceProxyRequest('https://app.test/api/market/spot/api/v3/ticker/24hr?symbol=BTCUSDT');
assert.equal(binanceValid.ok, true);
assert.equal(binanceValid.market, 'spot');
assert.ok(['data-api.binance.vision', 'api.binance.com'].includes(new URL(binanceValid.upstreams[0]).hostname));

const futuresValid = resolveBinanceProxyRequest('https://app.test/api/market/futures/fapi/v1/klines?symbol=BTCUSDT&interval=1h&limit=10');
assert.equal(futuresValid.ok, true);
assert.equal(futuresValid.market, 'futures');

for (const url of [
  'https://app.test/api/market/spot/api/v3/order?symbol=BTCUSDT',
  'https://app.test/api/market/spot/api/v3/ticker/24hr?symbol=BTCUSDT&symbol=ETHUSDT',
  'https://app.test/api/market/spot/api/v3/ticker/24hr?symbol=BTCUSDT&apiKey=secret',
  'https://app.test/api/market/spot/api/v3/ticker/24hr?symbol=BTC%2FUSDT',
  'https://app.test/api/market/futures/fapi/v1/klines?symbol=BTCUSDT&interval=1s',
]) assert.equal(resolveBinanceProxyRequest(url).ok, false, 'Binance must reject: ' + url);

const finValid = resolveFinancialProxyRequest('https://app.test/api/financial/okx/market/ticker?instId=BTC-USDT');
assert.equal(finValid.ok, true);
assert.equal(new URL(finValid.upstreamUrl).hostname, 'www.okx.com');

const keyless = resolveFinancialProxyRequest('https://app.test/api/financial/okx/market/ticker?instId=BTC-USDT&_pmkey=leak&__path=evil');
assert.equal(keyless.ok, true);
assert.equal(new URL(keyless.upstreamUrl).searchParams.has('_pmkey'), false);
assert.equal(new URL(keyless.upstreamUrl).searchParams.has('__path'), false);

for (const url of [
  'https://app.test/api/financial/unknown/anything',
  'https://app.test/api/financial/okx/../../admin',
  'https://app.test/api/financial/okx/%2e%2e/admin',
  'https://app.test/api/financial/okx/%2f%2fevil.example/path',
]) assert.equal(resolveFinancialProxyRequest(url).ok, false, 'Financial proxy must reject: ' + url);

assert.equal(marketConfig.runtime, 'edge');
assert.equal(financialConfig.runtime, 'edge');
const marketMethod = await marketHandler(new Request('https://app.test/api/market/spot/api/v3/ping', { method: 'POST' }));
assert.equal(marketMethod.status, 405);
const marketUnknown = await marketHandler(new Request('https://app.test/api/market/not-a-market/path'));
assert.equal(marketUnknown.status, 404);
const financialMethod = await financialHandler(new Request('https://app.test/api/financial/okx/market/ticker', { method: 'POST' }));
assert.equal(financialMethod.status, 405);
const financialUnknown = await financialHandler(new Request('https://app.test/api/financial/unknown/anything'));
assert.equal(financialUnknown.status, 404);

console.log('Proxy security checks: 20 assertions passed.');
`;
await write('scripts/verify-proxy-security.mjs', securityTest);

let readme = await read('README.md');
if (!readme.includes('## Repository and CI/CD')) {
  readme = readme.replace(
    '## Deploy',
    '## Repository and CI/CD\n\nThe main branch is the production source of truth. Pull requests and non-production branches are validated by GitHub Actions and receive Vercel Preview Deployments through the existing Git integration. A successful push to main triggers the linked Vercel production deployment. Do not commit .env.local, Vercel credentials, or generated dist/ output.\n\nQuality gates run npm test (TypeScript, proxy security assertions, and asset/provider/timeframe routing checks) followed by npm run build.\n\n## Deploy to Vercel',
  );
}
await write('README.md', readme);
console.log('Ternia source prepared for Vercel Edge Functions and CI.');
