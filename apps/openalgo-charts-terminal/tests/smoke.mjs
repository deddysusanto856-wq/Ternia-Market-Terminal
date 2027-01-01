import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const manifest = JSON.parse(await readFile(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));
const sw = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');

assert.equal(pkg.dependencies['openalgo-charts'], '2.7.5');
assert.ok(pkg.scripts.build, 'Build script must exist');
assert.ok(html.includes('lang="id"'), 'Interface language must be Indonesian');
assert.ok(html.includes('/manifest.webmanifest'), 'PWA manifest must be linked');
assert.ok(!html.includes('data-layout'), 'The page shell must not duplicate the engine layout controls');
assert.ok(css.includes('orientation: landscape'), 'Landscape layouts must be explicitly supported');
assert.ok(css.includes('@media (max-width: 360px)'), 'Narrow phone headers must have a compact layout');
assert.ok(app.includes("import('openalgo-charts/widget')"), 'The official OpenAlgo widget tier must be lazy-loaded');
assert.ok(app.includes("import('openalgo-charts/workspace')"), 'Workspace import/export validation must be lazy-loaded');
assert.ok(app.includes('getBars(request)'), 'Real historical feed adapter must exist');
assert.ok(app.includes('subscribeBars(request'), 'Real-time WebSocket adapter must exist');
assert.ok(app.includes("import('openalgo-charts/indicators')"), 'The indicator registry must be loaded after the chart engine');
assert.ok(app.includes('data-api.binance.vision'), 'Public Binance Spot API must be used');
assert.ok(app.includes('stream.binance.com'), 'Binance WebSocket must be used');
assert.ok(!app.includes('generateBars('), 'Synthetic sample candles must not be used');
assert.equal(manifest.display, 'standalone', 'PWA must be installable');
assert.ok(sw.includes('APP_SHELL'), 'Offline app shell must be configured');

assert.ok(app.includes('panels: !isTouchOrCompactViewport()'), 'Touch and compact screens must not restore modal data docks');
assert.ok(app.includes("mobile: isTouchOrCompactViewport() ? 'always' : 'auto'"), 'Touch devices must receive touch-first chart controls');
assert.ok(css.includes('(pointer: coarse) and (max-width: 1100px)'), 'Android desktop-site mode must use the phone layout');
assert.ok(css.includes('watchlist-panel.is-open'), 'The touch watchlist must remain available as a drawer');

console.log('OpenAlgo Charts Terminal smoke checks: PASS');
console.log('Verified: engine dependency, Indonesian shell, REST + WebSocket feed, no synthetic candles, PWA, workspace adapter.');
