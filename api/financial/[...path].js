import { resolveFinancialProxyRequest } from '../../server/financial-proxy-core.mjs';

const responseCache = new Map();
const inFlight = new Map();
const MAX_CACHE_ENTRIES = 512;

// Respons "kosong secara data" (mis. OKX mengembalikan data:[] saat burst
// rate-limit) tidak boleh di-cache — meng-cache-nya menyebarkan kegagalan
// transient ke seluruh TTL cache (mis. 15s untuk candle) sehingga retry
// dan request berikutnya menerima hasil kosong yang sama.
function isEffectivelyEmpty(body) {
  if (body.length > 4096) return false;
  const trimmed = body.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
  try {
    const json = JSON.parse(trimmed);
    if (Array.isArray(json)) return json.length === 0;
    if (json && typeof json === 'object' && Array.isArray(json.data)) return json.data.length === 0;
    return false;
  } catch {
    return false;
  }
}

async function requestUpstream(resolved) {
  const timeoutMs = resolved.sourceId === 'biquote' || resolved.sourceId === 'worldbank' ? 15_000 : 10_000;
  const maxAttempts = resolved.sourceId === 'geckoterminal' ? 3 : 2;
  let last = {
    status: 502,
    body: JSON.stringify({ provider: resolved.sourceId, error: 'Upstream timeout' }),
    contentType: 'application/json; charset=utf-8',
  };
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const upstream = await fetch(resolved.upstreamUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/json, application/xml;q=0.9, */*;q=0.5',
          'User-Agent': 'DeddySuperTerminal/2.17.0 (financial-proxy)',
          ...resolved.headers,
        },
        signal: controller.signal,
        redirect: 'error',
      });
      const body = await upstream.text();
      const contentType = upstream.headers.get('content-type') || 'application/json; charset=utf-8';
      const retryAfter = upstream.headers.get('retry-after') || undefined;
      last = { status: upstream.status, body, contentType, retryAfter };
    } catch (err) {
      last = {
        status: 502,
        body: JSON.stringify({ provider: resolved.sourceId, error: `Sumber tidak dapat dijangkau (${err?.name ?? 'error'})` }),
        contentType: 'application/json; charset=utf-8',
      };
    } finally {
      clearTimeout(timeout);
    }
    const retryable = last.status === 429 || last.status === 502 || last.status === 503;
    if (!retryable || attempt === maxAttempts - 1) return last;
    // 429: hormati Retry-After upstream bila wajar; GeckoTerminal (keluarga
    // CoinGecko, 30 req/menit per IP yang di-share di Vercel) butuh backoff
    // lebih panjang agar window rate-limit sempat reset sebelum upaya berikut.
    const retryAfterSec = Number(last.retryAfter);
    const waitMs = last.status === 429
      ? Math.min(
          12_000,
          Number.isFinite(retryAfterSec) && retryAfterSec > 0 && retryAfterSec <= 12
            ? retryAfterSec * 1_000
            : (resolved.sourceId === 'geckoterminal' ? 5_000 : 2_000) * (attempt + 1),
        )
      : 600;
    await new Promise((r) => setTimeout(r, waitMs));
  }
  return last;
}

export const config = { runtime: 'edge' };

export default async function handler(request) {
    if (request.method !== 'GET') {
      return Response.json(
        { provider: 'financial', error: 'Hanya GET yang didukung' },
        { status: 405, headers: { Allow: 'GET' } },
      );
    }

    const resolved = resolveFinancialProxyRequest(request.url);
    if (!resolved.ok) {
      if (resolved.localOnly) {
        return Response.json(resolved.localOnly, {
          status: resolved.status,
          headers: {
            'Cache-Control': 'no-store',
            'X-Data-Provider': resolved.localOnly.provider,
          },
        });
      }
      return Response.json(        { provider: 'financial', error: resolved.error },
        { status: resolved.status, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const key = resolved.upstreamUrl;
    const now = Date.now();
    const cached = responseCache.get(key);
    if (cached && cached.expiresAt > now) {
      return new Response(cached.body, {
        status: 200,
        headers: {
          'Content-Type': cached.contentType,
          'X-Data-Provider': resolved.sourceId,
          'X-Data-Cache': 'HIT',
          'Cache-Control': 'public, s-maxage=5, stale-while-revalidate=10',
        },
      });
    }

    let job = inFlight.get(key);
    if (!job) {
      job = requestUpstream(resolved).finally(() => inFlight.delete(key));
      inFlight.set(key, job);
    }
    const result = await job;

    const headers = new Headers({
      'Content-Type': result.contentType,
      'X-Data-Provider': resolved.sourceId,
      'X-Data-Cache': 'MISS',
      'Cache-Control': 'no-store',
    });
    if (result.retryAfter) headers.set('Retry-After', result.retryAfter);

    if (result.status === 200 && resolved.cacheTtlMs > 0 && !isEffectivelyEmpty(result.body)) {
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
        expiresAt: now + resolved.cacheTtlMs,
      });
    }

    return new Response(result.body, { status: result.status, headers });
}