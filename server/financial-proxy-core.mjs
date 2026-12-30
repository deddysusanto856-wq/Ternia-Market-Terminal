// Financial data proxy core – resolver + allowlist ketat untuk seluruh penyedia
// publik TANPA API key dari katalog laporan riset (21 API utama + legacy no-key).
// Binance memiliki proxy & WS->SSE bridge khusus di /api/market dan /api/stream.
//
// Jaminan keamanan:
//   - strict host allowlist (tidak pernah menjadi open proxy)
//   - path prefix pinning per provider + blokir path traversal / encoded dots
//   - TANPA API key: tidak ada injeksi key, param legacy _pmkey dibuang
//   - redirect ditolak di layer fetch (redirect: 'error')
//   - cache TTL per jenis rute (tick 4s, candle 10-20s, katalog 5min, makro 15min)

export const FINANCIAL_SOURCES = {
  // Crypto exchanges (11 non-Binance; Binance via /api/market)
  okx: { host: 'www.okx.com', base: '/api/v5' },
  bybit: { host: 'api.bybit.com', base: '/v5' },
  coinbase: { host: 'api.exchange.coinbase.com', base: '' },
  kraken: { host: 'api.kraken.com', base: '/0/public' },
  gate: { host: 'api.gateio.ws', base: '/api/v4' },
  bitfinex: { host: 'api-pub.bitfinex.com', base: '/v2' },
  bitget: { host: 'api.bitget.com', base: '' },
  kucoin: { host: 'api.kucoin.com', base: '' },
  mexc: { host: 'api.mexc.com', base: '/api/v3' },
  poloniex: { host: 'api.poloniex.com', base: '' },
  cryptocom: { host: 'api.crypto.com', base: '/exchange/v1' },

  // Multi-asset (Forex, Gold, Indices, Commodities, Global Stocks)
  biquote: { host: 'biquote.io', base: '/api' },
  yahoo: {
    host: 'query1.finance.yahoo.com',
    base: '',
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TerniaMarketTerminal/1.0.0)' },
  },

  // DEX & on-chain / crypto aggregators
  geckoterminal: { host: 'api.geckoterminal.com', base: '/api/v2' },
  dexpaprika: { host: 'api.dexpaprika.com', base: '' },
  coinpaprika: { host: 'api.coinpaprika.com', base: '/v1' },
  coingecko: { host: 'api.coingecko.com', base: '/api/v3' },

  // Reference & Macro
  // Frankfurter: base kosong agar mendukung /v2/rates (laporan 2026) maupun
  // /v1/* (kompatibilitas lama). Path tanpa prefix /v1 atau /v2 diarahkan ke /v1.
  frankfurter: { host: 'api.frankfurter.dev', base: '' },
  bankofcanada: { host: 'www.bankofcanada.ca', base: '/valet' },
  worldbank: { host: 'api.worldbank.org', base: '/v2' },

  // Legacy keyless reference source retained for compatibility
  // fawaz: base kosong – versi (@latest / @<tanggal>) dikirim di path.
  fawaz: { host: 'cdn.jsdelivr.net', base: '' },
};

const KLINE_ROUTE = /(candles|kline|candlesticks|OHLC|ohlc|historical|time_series|market_chart|finance\/chart|prices)/i;
const CATALOG_ROUTE = /(instruments|symbols|products|AssetPairs|currency_pairs|exchangeInfo|markets\b|lists\/series|networks\?page|trending_pools|search\/pools|currencies\b|coins\/markets|\/coins(?:$|\?))/i;
const TICK_ROUTE = /(tickers?|quote|price|orderbook\/level1|bookTicker|allTickers|biquote)/i;export function cacheTtlForPath(pathWithQuery, sourceId = '') {
  // File kurs harian fawaz per-tanggal bersifat immutable
  if (/currency-api@[0-9]{4}-[0-9]{2}-[0-9]{2}\//.test(pathWithQuery)) return 3_600_000;
  if (sourceId === 'geckoterminal' && /(trending_pools|networks\b)/i.test(pathWithQuery) && !KLINE_ROUTE.test(pathWithQuery)) {
    return 600_000;
  }
  if (CATALOG_ROUTE.test(pathWithQuery)) return 300_000;
  if (KLINE_ROUTE.test(pathWithQuery)) {
    // Sub-minute / 1s candles need shorter TTL
    if (/(interval=(1s|5s|10s)|bar=1s|trade:1m|timeframe=1m)/i.test(pathWithQuery)) {
      return sourceId === 'geckoterminal' ? 60_000 : 5_000;
    }
    if (sourceId === 'geckoterminal' || sourceId === 'dexpaprika') return 60_000;
    return 15_000;
  }
  if (sourceId === 'geckoterminal' && /\/pools\//i.test(pathWithQuery)) return 30_000;
  if (TICK_ROUTE.test(pathWithQuery)) return 4_000;
  if (/(series|country|year|indicator|data\/|observations|companyfacts|companyconcept|report_date|format=json|rates\b)/i.test(pathWithQuery)) {
    return 900_000;
  }
  return 60_000;
}

/**
 * Validasi aman terhadap path relatif yang akan diteruskan ke host upstream.
 * Mengizinkan rentang tanggal Frankfurter "YYYY-MM-DD.." namun menolak segmen
 * traversal ('..'), encoding dot/slash, backslash, null byte, dan double slash.
 */
function isSafeProxyPath(rest) {
  if (rest.length > 512) return false;
  if (rest.includes('\\') || rest.includes('//') || rest.includes('\0')) return false;
  const lower = rest.toLowerCase();
  if (lower.includes('%2e') || lower.includes('%2f') || lower.includes('%5c') || lower.includes('%00')) {
    return false;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return false;
  }
  if (decoded.includes('\\') || decoded.includes('//') || decoded.includes('\0')) return false;
  const walksUp = decoded
    .split('/')
    .some((seg) => seg === '..' || seg.startsWith('../') || seg === '.');
  return !walksUp;
}

/**
 * @param {string} url e.g. /api/financial/okx/market/candles?instId=BTC-USDT
 */
export function resolveFinancialProxyRequest(url) {
  let parsed;
  try {
    parsed = new URL(url, 'https://internal.invalid');  } catch {
    return { ok: false, status: 400, error: 'URL tidak valid' };
  }
  const match = parsed.pathname.match(/^\/api\/financial\/([a-z0-9]+)(\/.*)?$/);
  if (!match) {
    return {
      ok: false,
      status: 404,
      error: 'Rute proxy finansial tidak dikenal. Format: /api/financial/<sumber>/<path>',
    };
  }
  const sourceId = match[1];
  const source = FINANCIAL_SOURCES[sourceId];
  if (!source) {
    return {
      ok: false,
      status: 404,
      error: `Sumber "${sourceId}" tidak ada dalam allowlist katalog`,
    };
  }
  let rest = match[2] ?? '';
  if (!isSafeProxyPath(rest)) {
    return { ok: false, status: 400, error: 'Path mengandung karakter terlarang' };
  }

  // Frankfurter: dukung /v2/rates (laporan 2026) dan kompatibilitas /v1/*
  if (sourceId === 'frankfurter' && rest && !/^\/v[12](\/|$)/.test(rest)) {
    rest = `/v1${rest}`;
  }

  const searchParams = new URLSearchParams(parsed.search);
  // Tidak ada key yang diinjeksikan: hanya API publik keyless di allowlist.
  searchParams.delete('_pmkey');
  // Param internal platform (mis. '...path' / '___path' yang ditambahkan
  // runtime serverless untuk rute catch-all) tidak boleh diteruskan —
  // upstream dengan validasi param ketat (mis. DexPaprika, Bank of Canada)
  // akan menolak request dengan HTTP 400.
  for (const k of [...searchParams.keys()]) {
    if (k.endsWith('path')) searchParams.delete(k);
  }
  const query = searchParams.toString();
  const pathWithQuery = `${rest}${query ? `?${query}` : ''}`;
  const upstreamUrl = `https://${source.host}${source.base}${pathWithQuery}`;
  return {
    ok: true,
    sourceId,
    upstreamUrl,
    cacheTtlMs: cacheTtlForPath(pathWithQuery, sourceId),
    headers: source.headers ?? {},
  };
}