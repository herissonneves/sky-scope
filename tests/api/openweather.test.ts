// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type ProxyModule = typeof import('../../api/openweather');

const REDIS_URL = 'https://redis.example.com';
const REDIS_TOKEN = 'redis-token';

const fetchMock = vi.fn<typeof fetch>();

/** The proxy keeps its limit and in-memory counter at module scope, so each test gets a fresh copy. */
async function loadProxy(
  env: Record<string, string | undefined> = {},
): Promise<ProxyModule['GET']> {
  const defaults: Record<string, string | undefined> = {
    OPEN_WEATHER_API_KEY: 'test-key',
    OPEN_WEATHER_DAILY_LIMIT: undefined,
    KV_REST_API_URL: undefined,
    KV_REST_API_TOKEN: undefined,
    UPSTASH_REDIS_REST_URL: undefined,
    UPSTASH_REDIS_REST_TOKEN: undefined,
  };
  for (const [name, value] of Object.entries({ ...defaults, ...env })) {
    vi.stubEnv(name, value);
  }
  vi.resetModules();
  const mod: ProxyModule = await import('../../api/openweather');
  return mod.GET;
}

function proxyRequest(query: string): Request {
  return new Request(`https://sky-scope.test/api/openweather?${query}`);
}

const GEO_QUERY = 'endpoint=geo/1.0/direct&q=Recife&limit=5';

function upstreamOk(body: unknown = [{ name: 'Recife' }]): Response {
  return Response.json(body, { status: 200 });
}

function redisIncrResult(count: number): Response {
  return Response.json([{ result: count }, { result: 1 }]);
}

/** Calls whose URL targets OpenWeather (as opposed to the Redis REST API). */
function upstreamCalls(): string[] {
  return fetchMock.mock.calls
    .map(([input]) => String(input))
    .filter((url) => url.startsWith('https://api.openweathermap.org/'));
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-13T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('GET /api/openweather — request validation', () => {
  it('rejects endpoints outside the allow-list without calling anything', async () => {
    const GET = await loadProxy();

    const res = await GET(proxyRequest('endpoint=data/2.5/weather&q=Recife'));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ message: 'Endpoint not allowed' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects requests with no endpoint', async () => {
    const GET = await loadProxy();

    const res = await GET(proxyRequest('q=Recife'));

    expect(res.status).toBe(400);
  });

  it('answers 500 when the API key is not configured', async () => {
    const GET = await loadProxy({ OPEN_WEATHER_API_KEY: undefined });

    const res = await GET(proxyRequest(GEO_QUERY));

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ message: 'API key not configured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('GET /api/openweather — forwarding', () => {
  it.each(['geo/1.0/direct', 'geo/1.0/reverse', 'data/3.0/onecall'])(
    'forwards %s to OpenWeather with the server-side key',
    async (endpoint) => {
      const GET = await loadProxy();
      fetchMock.mockResolvedValueOnce(upstreamOk());

      await GET(proxyRequest(`endpoint=${endpoint}&lat=1&lon=2`));

      const [called] = upstreamCalls();
      const url = new URL(called);
      expect(url.origin + url.pathname).toBe(`https://api.openweathermap.org/${endpoint}`);
      expect(url.searchParams.get('appid')).toBe('test-key');
      expect(url.searchParams.get('lat')).toBe('1');
      expect(url.searchParams.get('lon')).toBe('2');
      expect(url.searchParams.has('endpoint')).toBe(false);
    },
  );

  it('overrides any appid sent by the client', async () => {
    const GET = await loadProxy();
    fetchMock.mockResolvedValueOnce(upstreamOk());

    await GET(proxyRequest(`${GEO_QUERY}&appid=client-key`));

    expect(new URL(upstreamCalls()[0]).searchParams.getAll('appid')).toEqual(['test-key']);
  });

  it('returns the upstream body and status as JSON', async () => {
    const GET = await loadProxy();
    fetchMock.mockResolvedValueOnce(upstreamOk([{ name: 'Recife', lat: -8, lon: -34 }]));

    const res = await GET(proxyRequest(GEO_QUERY));

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/json');
    expect(await res.json()).toEqual([{ name: 'Recife', lat: -8, lon: -34 }]);
  });

  it('answers 502 when OpenWeather is unreachable', async () => {
    const GET = await loadProxy();
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));

    const res = await GET(proxyRequest(GEO_QUERY));

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ message: 'OpenWeather unreachable' });
  });
});

describe('GET /api/openweather — CDN cache headers', () => {
  it('marks successful responses cacheable for 10 minutes at the edge', async () => {
    const GET = await loadProxy();
    fetchMock.mockResolvedValueOnce(upstreamOk());

    const res = await GET(proxyRequest(GEO_QUERY));

    expect(res.headers.get('Cache-Control')).toBe(
      'public, s-maxage=600, stale-while-revalidate=60',
    );
  });

  it.each([401, 404, 500])('does not cache upstream %i errors', async (status) => {
    const GET = await loadProxy();
    fetchMock.mockResolvedValueOnce(Response.json({ message: 'error' }, { status }));

    const res = await GET(proxyRequest(GEO_QUERY));

    expect(res.status).toBe(status);
    expect(res.headers.get('Cache-Control')).toBeNull();
  });

  it('does not cache the 429 sent when the daily limit is reached', async () => {
    const GET = await loadProxy({ OPEN_WEATHER_DAILY_LIMIT: '0' });

    const res = await GET(proxyRequest(GEO_QUERY));

    expect(res.status).toBe(429);
    expect(res.headers.get('Cache-Control')).toBeNull();
  });
});

describe('GET /api/openweather — daily limit with the in-memory counter', () => {
  it('defaults to 1000 calls per day', async () => {
    const GET = await loadProxy();
    fetchMock.mockImplementation(async () => upstreamOk());

    for (let i = 0; i < 1000; i++) {
      expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(200);
    }
    const blocked = await GET(proxyRequest(GEO_QUERY));

    expect(blocked.status).toBe(429);
    expect(upstreamCalls()).toHaveLength(1000);
  });

  it('answers 429 once the configured limit is used, without calling OpenWeather', async () => {
    const GET = await loadProxy({ OPEN_WEATHER_DAILY_LIMIT: '2' });
    fetchMock.mockImplementation(async () => upstreamOk());

    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(200);
    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(200);
    const blocked = await GET(proxyRequest(GEO_QUERY));

    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ message: 'Daily API call limit reached' });
    expect(upstreamCalls()).toHaveLength(2);
  });

  it('starts a new count on the next UTC day', async () => {
    const GET = await loadProxy({ OPEN_WEATHER_DAILY_LIMIT: '1' });
    fetchMock.mockImplementation(async () => upstreamOk());

    vi.setSystemTime(new Date('2026-12-13T23:59:59Z'));
    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(200);
    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(429);

    vi.setSystemTime(new Date('2026-12-14T00:00:00Z'));
    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(200);
  });

  it('does not count rejected requests against the limit', async () => {
    const GET = await loadProxy({ OPEN_WEATHER_DAILY_LIMIT: '1' });
    fetchMock.mockImplementation(async () => upstreamOk());

    await GET(proxyRequest('endpoint=not-allowed'));
    await GET(proxyRequest('endpoint=not-allowed'));

    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(200);
  });
});

describe('GET /api/openweather — daily limit with Upstash Redis', () => {
  const redisEnv = { KV_REST_API_URL: REDIS_URL, KV_REST_API_TOKEN: REDIS_TOKEN };

  it('increments a per-day key with a 2-day expiry in a single pipeline call', async () => {
    const GET = await loadProxy(redisEnv);
    fetchMock.mockResolvedValueOnce(redisIncrResult(1)).mockResolvedValueOnce(upstreamOk());

    const res = await GET(proxyRequest(GEO_QUERY));

    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${REDIS_URL}/pipeline`);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ Authorization: `Bearer ${REDIS_TOKEN}` });
    expect(JSON.parse(String(init?.body))).toEqual([
      ['INCR', 'openweather:calls:2026-12-13'],
      ['EXPIRE', 'openweather:calls:2026-12-13', '172800'],
    ]);
  });

  it('uses the UTC date for the key', async () => {
    const GET = await loadProxy(redisEnv);
    // 23:30 on the 13th in São Paulo is already the 14th in UTC.
    vi.setSystemTime(new Date('2026-12-14T02:30:00Z'));
    fetchMock.mockResolvedValueOnce(redisIncrResult(1)).mockResolvedValueOnce(upstreamOk());

    await GET(proxyRequest(GEO_QUERY));

    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as string[][];
    expect(body[0]).toEqual(['INCR', 'openweather:calls:2026-12-14']);
  });

  it('allows the call that reaches the limit exactly', async () => {
    const GET = await loadProxy({ ...redisEnv, OPEN_WEATHER_DAILY_LIMIT: '1000' });
    fetchMock.mockResolvedValueOnce(redisIncrResult(1000)).mockResolvedValueOnce(upstreamOk());

    const res = await GET(proxyRequest(GEO_QUERY));

    expect(res.status).toBe(200);
    expect(upstreamCalls()).toHaveLength(1);
  });

  it('answers 429 when the shared counter is over the limit', async () => {
    const GET = await loadProxy({ ...redisEnv, OPEN_WEATHER_DAILY_LIMIT: '1000' });
    fetchMock.mockResolvedValueOnce(redisIncrResult(1001));

    const res = await GET(proxyRequest(GEO_QUERY));

    expect(res.status).toBe(429);
    expect(upstreamCalls()).toHaveLength(0);
  });

  it('accepts the UPSTASH_REDIS_REST_* variable names', async () => {
    const GET = await loadProxy({
      UPSTASH_REDIS_REST_URL: 'https://upstash.example.com',
      UPSTASH_REDIS_REST_TOKEN: 'upstash-token',
    });
    fetchMock.mockResolvedValueOnce(redisIncrResult(1)).mockResolvedValueOnce(upstreamOk());

    await GET(proxyRequest(GEO_QUERY));

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://upstash.example.com/pipeline');
    expect(init?.headers).toEqual({ Authorization: 'Bearer upstash-token' });
  });

  it('falls back to the in-memory counter when only the URL is set', async () => {
    const GET = await loadProxy({ KV_REST_API_URL: REDIS_URL, OPEN_WEATHER_DAILY_LIMIT: '1' });
    fetchMock.mockImplementation(async () => upstreamOk());

    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(200);
    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(429);
    expect(fetchMock.mock.calls.every(([url]) => !String(url).startsWith(REDIS_URL))).toBe(true);
  });

  it('fails closed with 503 when Redis answers an error', async () => {
    const GET = await loadProxy(redisEnv);
    fetchMock.mockResolvedValueOnce(new Response('unauthorized', { status: 401 }));

    const res = await GET(proxyRequest(GEO_QUERY));

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ message: 'Rate limiter unavailable' });
    expect(upstreamCalls()).toHaveLength(0);
  });

  it('fails closed with 503 when Redis is unreachable', async () => {
    const GET = await loadProxy(redisEnv);
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));

    const res = await GET(proxyRequest(GEO_QUERY));

    expect(res.status).toBe(503);
    expect(upstreamCalls()).toHaveLength(0);
  });
});
