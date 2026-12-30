const SPOT_ENDPOINTS = new Set([
  '/api/v3/time',
  '/api/v3/ping',
  '/api/v3/exchangeInfo',
  '/api/v3/ticker/24hr',
  '/api/v3/ticker/price',
  '/api/v3/ticker/bookTicker',
  '/api/v3/ticker',
  '/api/v3/avgPrice',
  '/api/v3/klines',
  '/api/v3/uiKlines',
  '/api/v3/depth',
  '/api/v3/trades',
  '/api/v3/aggTrades',
]);

const FUTURES_ENDPOINTS = new Set([
  '/fapi/v1/time',
  '/fapi/v1/exchangeInfo',
  '/fapi/v1/ticker/24hr',
  '/fapi/v1/ticker/price',
  '/fapi/v1/ticker/bookTicker',
  '/fapi/v1/klines',
  '/fapi/v1/continuousKlines',
  '/fapi/v1/indexPriceKlines',
  '/fapi/v1/markPriceKlines',
  '/fapi/v1/premiumIndex',
  '/fapi/v1/fundingRate',
  '/fapi/v1/openInterest',
  '/fapi/v1/depth',
  '/fapi/v1/trades',
  '/fapi/v1/aggTrades',
]);

const ALLOWED_QUERY_KEYS = new Set([
  'symbol', 'pair', 'contractType', 'interval', 'limit', 'endTime', 'startTime', 'period',
]);
const ALLOWED_INTERVALS = new Set([
  '1s', '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w', '1M',
]);
const ALLOWED_PERIODS = new Set(['5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d']);
const SPOT_UPSTREAMS = [
  'https://data-api.binance.vision',
  'https://api.binance.com',
  'https://api-gcp.binance.com',
];
const FUTURES_UPSTREAMS = [
  'https://fapi.binance.com',
];

function validNumeric(value, maxLength = 16) {
  return new RegExp(`^\\d{1,${maxLength}}$`).test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0;
}

export function resolveBinanceProxyRequest(requestUrl) {
  let url;
  try {
    url = new URL(requestUrl, 'https://app.invalid');
  } catch {
    return { ok: false, status: 400, error: 'Invalid URL' };  }

  /*PROXYFIX*/ for (const k of [...url.searchParams.keys()]) if (k.endsWith('path')) url.searchParams.delete(k);

  const match = url.pathname.match(/^\/api\/market\/(spot|futures)(\/.*)$/);
  if (!match) return { ok: false, status: 404, error: 'Rute data tidak dikenal' };

  const market = match[1];
  const binancePath = match[2];
  const allowed = market === 'spot' ? SPOT_ENDPOINTS : FUTURES_ENDPOINTS;
  if (!allowed.has(binancePath)) return { ok: false, status: 400, error: 'Endpoint data tidak didukung' };
  if (url.search.length > 2048) return { ok: false, status: 400, error: 'Query string too large' };

  const seen = new Set();
  for (const [key, value] of url.searchParams.entries()) {
    if (!ALLOWED_QUERY_KEYS.has(key) || seen.has(key)) {
      return { ok: false, status: 400, error: 'Unsupported or duplicate query parameter' };
    }
    seen.add(key);
    if ((key === 'symbol' || key === 'pair') && !/^[A-Z0-9]{3,24}$/.test(value)) {
      return { ok: false, status: 400, error: `Invalid ${key}` };
    }
    if (key === 'contractType' && !['PERPETUAL', 'CURRENT_QUARTER', 'NEXT_QUARTER'].includes(value)) {
      return { ok: false, status: 400, error: 'Invalid contractType' };
    }
    if (key === 'interval' && (!ALLOWED_INTERVALS.has(value) || (market === 'futures' && value === '1s'))) {
      return { ok: false, status: 400, error: 'Invalid interval' };
    }
    if (key === 'period' && !ALLOWED_PERIODS.has(value)) {
      return { ok: false, status: 400, error: 'Invalid period' };
    }
    if (key === 'limit' && (!/^\d{1,4}$/.test(value) || Number(value) < 1 || Number(value) > 1000)) {
      return { ok: false, status: 400, error: 'Invalid limit' };
    }
    if ((key === 'startTime' || key === 'endTime') && !validNumeric(value)) {
      return { ok: false, status: 400, error: `Invalid ${key}` };
    }
  }

  const search = url.searchParams.toString();
  const pathWithQuery = `${binancePath}${search ? `?${search}` : ''}`;
  return {
    ok: true,
    market,
    binancePath,
    pathWithQuery,
    upstreams: market === 'spot' ? SPOT_UPSTREAMS : FUTURES_UPSTREAMS,
    cacheTtlMs: getCacheTtl(binancePath, url.searchParams),
  };
}

function getCacheTtl(path, params) {
  if (path.includes('/time') || path.includes('/ping')) return 0;
  if (path.includes('/exchangeInfo')) return 60_000;
  if (path.endsWith('/klines') || path.endsWith('/uiKlines')) {
    return params.has('endTime') ? 5_000 : 1_000;
  }
  if (path.includes('/ticker/24hr') || path.includes('/ticker/price') || path.includes('/ticker/bookTicker')) return 1_000;
  if (path.endsWith('/depth')) return 250;
  return 0;
}