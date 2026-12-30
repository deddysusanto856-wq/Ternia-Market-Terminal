import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { FINANCIAL_SOURCES, resolveFinancialProxyRequest } from '../server/financial-proxy-core.mjs';
import { resolveBinanceProxyRequest } from '../server/binance-proxy-core.mjs';
import { API_PROVIDER_COUNT, buildApiProbes, FINANCIAL_PROBES } from './api-sync-catalog.mjs';

test('the synchronization catalog covers every financial provider and Binance', () => {
  const probes = buildApiProbes();
  assert.equal(FINANCIAL_PROBES.length, Object.keys(FINANCIAL_SOURCES).length);
  assert.equal(API_PROVIDER_COUNT, 22);
  assert.equal(new Set(probes.map(({ provider }) => provider)).size, API_PROVIDER_COUNT);
  assert.equal(probes.length, 23);
});

test('all financial probe paths resolve through the matching allowlisted host', () => {
  for (const { provider, path } of FINANCIAL_PROBES) {
    const resolved = resolveFinancialProxyRequest(`https://app.test/api/financial/${provider}${path}`);
    assert.equal(resolved.ok, true, `${provider} probe route should resolve`);
    assert.equal(new URL(resolved.upstreamUrl).hostname, FINANCIAL_SOURCES[provider].host);
    assert.equal(new URL(resolved.upstreamUrl).pathname, `${FINANCIAL_SOURCES[provider].base}${path.split('?')[0]}`);
  }
});

test('Binance spot and futures probes resolve to the official supported routes', () => {
  const [spot, futures] = buildApiProbes().slice(-2);
  assert.equal(spot.provider, 'binance');
  assert.equal(resolveBinanceProxyRequest(`https://app.test${spot.path}`).ok, true);
  assert.equal(resolveBinanceProxyRequest(`https://app.test${futures.path}`).ok, true);
});

test('the quick runner reports complete healthy coverage against a local test origin', async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json', 'X-Data-Cache': 'MISS' });
    response.end('{"ok":true}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const output = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [
        'scripts/verify-api-sync.mjs',
        '--mode',
        'quick',
        `--base=http://127.0.0.1:${port}`,
      ]);
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
      child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
      child.on('error', reject);
      child.on('close', (code) => code === 0 ? resolve(stdout) : reject(new Error(`${stderr}\n${stdout}`)));
    });
    const reportStart = output.indexOf('{\n  "mode"');
    const report = JSON.parse(output.slice(reportStart));
    assert.equal(report.providerCoverage, '22/22');
    assert.equal(report.healthyProviders, '22/22');
    assert.equal(report.routeCoverage, '23/23');
    assert.equal(report.checks, 23);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
