import { FINANCIAL_SOURCES } from '../server/financial-proxy-core.mjs';

export const FINANCIAL_PROBES = [
  { provider: 'okx', path: '/public/time' },
  { provider: 'bybit', path: '/market/time' },
  { provider: 'coinbase', path: '/time' },
  { provider: 'kraken', path: '/Time' },
  { provider: 'gate', path: '/spot/time' },
  { provider: 'bitfinex', path: '/platform/status' },
  { provider: 'bitget', path: '/api/v2/public/time' },
  { provider: 'kucoin', path: '/api/v1/timestamp' },
  { provider: 'mexc', path: '/time' },
  { provider: 'poloniex', path: '/markets' },
  { provider: 'cryptocom', path: '/public/get-instruments' },
  { provider: 'biquote', path: '/quote?symbol=XAUUSD' },
  { provider: 'yahoo', path: '/v8/finance/chart/BTC-USD?interval=1d&range=1d' },
  { provider: 'geckoterminal', path: '/networks' },
  { provider: 'dexpaprika', path: '/coins' },
  { provider: 'coinpaprika', path: '/coins' },
  { provider: 'coingecko', path: '/ping' },
  { provider: 'frankfurter', path: '/v1/latest' },
  { provider: 'bankofcanada', path: '/observations/FXUSDCAD/json' },
  { provider: 'worldbank', path: '/country/us/indicator/SP.POP.TOTL?format=json' },
  { provider: 'fawaz', path: '/npm/@fawazahmed0/currency-api@latest/v1/currencies.json' },
];

export const API_PROVIDER_COUNT = Object.keys(FINANCIAL_SOURCES).length + 1;

export function buildApiProbes() {
  const financialProviders = new Set(FINANCIAL_PROBES.map(({ provider }) => provider));
  const missingProviders = Object.keys(FINANCIAL_SOURCES).filter((provider) => !financialProviders.has(provider));
  const unknownProviders = [...financialProviders].filter((provider) => !Object.hasOwn(FINANCIAL_SOURCES, provider));
  if (missingProviders.length || unknownProviders.length) {
    throw new Error([
      missingProviders.length ? `Probe belum didefinisikan: ${missingProviders.join(', ')}` : '',
      unknownProviders.length ? `Provider probe tidak ada di allowlist: ${unknownProviders.join(', ')}` : '',
    ].filter(Boolean).join('; '));
  }

  return [
    ...FINANCIAL_PROBES.map((probe) => ({ ...probe, route: probe.provider })),
    { provider: 'binance', route: 'spot', path: '/api/market/spot/api/v3/time' },
    { provider: 'binance', route: 'futures', path: '/api/market/futures/fapi/v1/time' },
  ];
}
