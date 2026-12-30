import { resolveBinanceProxyRequest } from '../../server/binance-proxy-core.mjs';

const responseCache = new Map();
const inFlight = new Map();
const MAX_CACHE_ENTRIES = 256;

async function requestBinance(upstreams, pathWithQuery) {
  let last = {
    status: 502,
    body: JSON.stringify({ provider: 'market', error: 'Semua sumber data pasar tidak tersedia' }),
    contentType: 'application/json; charset=utf-8',
  };

  for (const base of upstreams) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2_200);
    try {
      const upstream = await fetch(`${base}${pathWithQuery}`, {
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': 'DeddySuperTerminal/2.16.0' },
        signal: controller.signal,
        redirect: 'error',
      });
      const body = await upstream.text();
      const contentType = upstream.headers.get('content-type') || 'application/json; charset=utf-8';
      if (upstream.ok) {
        if (!contentType.toLowerCase().includes('json')) {
          last = { status: 502, body: JSON.stringify({ provider: 'market', error: 'Respons non-JSON ditolak' }), contentType: 'application/json; charset=utf-8' };
          continue;
        }
        return { status: 200, body, contentType };
      }
      const retryAfter = upstream.headers.get('retry-after') || undefined;
      last = { status: upstream.status, body, contentType, retryAfter };
      if (upstream.status === 400 || upstream.status === 404) break;
    } catch {
      // Try the next official Binance REST mirror. No third-party provider is used.
    } finally {
      clearTimeout(timeout);
    }
  }
  return last;
}

export const config = { runtime: 'edge' };

export default async function handler(request) {
    if (request.method !== 'GET') {
      return Response.json(
        { provider: 'market', error: 'Hanya GET yang didukung' },
        { status: 405, headers: { Allow: 'GET' } },
      );
    }

    const route = resolveBinanceProxyRequest(request.url);
    if (!route.ok) {
      return Response.json(
        { provider: 'market', error: route.error },
        { status: route.status, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const key = `${route.market}:${route.pathWithQuery}`;
    const now = Date.now();
    const cached = responseCache.get(key);
    if (cached && cached.expiresAt > now) {
      return new Response(cached.body, {
        status: 200,
        headers: {
          'Content-Type': cached.contentType,
          'X-Data-Provider': 'market',
          'X-Data-Cache': 'HIT',
          'Cache-Control': 'public, s-maxage=1, stale-while-revalidate=2',
        },
      });
    }

    let job = inFlight.get(key);
    if (!job) {
      job = requestBinance(route.upstreams, route.pathWithQuery).finally(() => inFlight.delete(key));
      inFlight.set(key, job);
    }
    const result = await job;
    const headers = new Headers({
      'Content-Type': result.contentType,
      'X-Data-Provider': 'market',
      'X-Data-Cache': 'MISS',
      'Cache-Control': 'no-store',
    });
    if (result.retryAfter) headers.set('Retry-After', result.retryAfter);

    if (result.status === 200 && route.cacheTtlMs > 0) {
      for (const [cacheKey, value] of responseCache) {
        if (value.expiresAt <= now) responseCache.delete(cacheKey);
      }
      if (responseCache.size >= MAX_CACHE_ENTRIES) {
        const oldest = responseCache.keys().next().value;
        if (oldest) responseCache.delete(oldest);
      }
      responseCache.set(key, {
        body: result.body,
        contentType: result.contentType,
        expiresAt: now + route.cacheTtlMs,
      });
    }

    return new Response(result.body, { status: result.status, headers });
}