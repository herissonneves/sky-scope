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
    OPEN_WEATHER_IP_LIMIT_PER_MINUTE: undefined,
    OPEN_WEATHER_IP_LIMIT_PER_DAY: undefined,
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

function proxyRequest(query: string, headers: Record<string, string> = {}): Request {
  return new Request(`https://sky-scope.test/api/openweather?${query}`, { headers });
}

const GEO_QUERY = 'endpoint=geo/1.0/direct&q=Recife&limit=5';
const ONE_CALL_QUERY = 'endpoint=data/3.0/onecall&lat=-8.05&lon=-34.88';

/** Per-IP limits high enough to stay out of the way of tests about the daily cap. */
const NO_IP_LIMIT = {
  OPEN_WEATHER_IP_LIMIT_PER_MINUTE: '100000',
  OPEN_WEATHER_IP_LIMIT_PER_DAY: '100000',
};

function upstreamOk(body: unknown = [{ name: 'Recife' }]): Response {
  return Response.json(body, { status: 200 });
}

/** Pipeline answer for the per-IP counters (minute, day): INCR + EXPIRE for each. */
function redisIpCounts(perMinute = 1, perDay = 1): Response {
  return Response.json([{ result: perMinute }, { result: 1 }, { result: perDay }, { result: 1 }]);
}

/** Pipeline answer for the daily One Call counter. */
function redisIncrResult(count: number): Response {
  return Response.json([{ result: count }, { result: 1 }]);
}

function redisBody(call: number): string[][] {
  return JSON.parse(String(fetchMock.mock.calls[call][1]?.body)) as string[][];
}

/** Calls whose URL targets OpenWeather (as opposed to the Redis REST API). */
function upstreamCalls(): string[] {
  return fetchMock.mock.calls
    .map(([input]) => String(input))
    .filter((url) => url.startsWith('https://api.openweathermap.org/'));
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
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

  it.each([
    ['a missing city', 'endpoint=geo/1.0/direct', 'Invalid q'],
    ['a blank city', 'endpoint=geo/1.0/direct&q=%20%20', 'Invalid q'],
    ['a city over 100 characters', `endpoint=geo/1.0/direct&q=${'a'.repeat(101)}`, 'Invalid q'],
    ['a limit over 5', 'endpoint=geo/1.0/direct&q=Recife&limit=50', 'Invalid limit'],
    ['a zero limit', 'endpoint=geo/1.0/direct&q=Recife&limit=0', 'Invalid limit'],
    ['a fractional limit', 'endpoint=geo/1.0/reverse&lat=1&lon=2&limit=1.5', 'Invalid limit'],
    ['a missing latitude', 'endpoint=data/3.0/onecall&lon=2', 'Invalid lat'],
    ['a blank latitude', 'endpoint=data/3.0/onecall&lat=&lon=2', 'Invalid lat'],
    ['a latitude over 90', 'endpoint=data/3.0/onecall&lat=91&lon=2', 'Invalid lat'],
    ['a longitude over 180', 'endpoint=geo/1.0/reverse&lat=1&lon=-181', 'Invalid lon'],
    ['a non-numeric longitude', 'endpoint=data/3.0/onecall&lat=1&lon=abc', 'Invalid lon'],
  ])('rejects %s with 400 without counting or calling anything', async (_, query, message) => {
    const GET = await loadProxy();

    const res = await GET(proxyRequest(query));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ message });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects requests that browsers mark as cross-site', async () => {
    const GET = await loadProxy();

    const res = await GET(proxyRequest(GEO_QUERY, { 'sec-fetch-site': 'cross-site' }));

    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts same-origin browser requests', async () => {
    const GET = await loadProxy();
    fetchMock.mockResolvedValueOnce(upstreamOk());

    const res = await GET(proxyRequest(GEO_QUERY, { 'sec-fetch-site': 'same-origin' }));

    expect(res.status).toBe(200);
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
  it.each([
    ['geo/1.0/direct', 'q=Recife&limit=5', { q: 'Recife', limit: '5' }],
    ['geo/1.0/reverse', 'lat=1&lon=2&limit=1', { lat: '1', lon: '2', limit: '1' }],
    [
      'data/3.0/onecall',
      'lat=1&lon=2',
      {
        lat: '1',
        lon: '2',
        exclude: 'minutely,hourly,daily,alerts',
        units: 'metric',
        lang: 'pt_br',
      },
    ],
  ])('forwards %s to OpenWeather with the server-side key', async (endpoint, query, expected) => {
    const GET = await loadProxy();
    fetchMock.mockResolvedValueOnce(upstreamOk());

    await GET(proxyRequest(`endpoint=${endpoint}&${query}`));

    const url = new URL(upstreamCalls()[0]);
    expect(url.origin + url.pathname).toBe(`https://api.openweathermap.org/${endpoint}`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ ...expected, appid: 'test-key' });
  });

  it('drops parameters that are not part of the endpoint rules', async () => {
    const GET = await loadProxy();
    fetchMock.mockResolvedValueOnce(upstreamOk());

    await GET(proxyRequest(`${ONE_CALL_QUERY}&exclude=current&units=imperial&foo=bar`));

    expect(Object.fromEntries(new URL(upstreamCalls()[0]).searchParams)).toEqual({
      lat: '-8.05',
      lon: '-34.88',
      exclude: 'minutely,hourly,daily,alerts',
      units: 'metric',
      lang: 'pt_br',
      appid: 'test-key',
    });
  });

  it('rounds coordinates to 2 decimals before forwarding', async () => {
    const GET = await loadProxy();
    fetchMock.mockResolvedValueOnce(upstreamOk());

    await GET(proxyRequest('endpoint=data/3.0/onecall&lat=-8.047562&lon=-0.001'));

    const params = new URL(upstreamCalls()[0]).searchParams;
    expect(params.get('lat')).toBe('-8.05');
    expect(params.get('lon')).toBe('0');
  });

  it('defaults the geocoding limits when the client sends none', async () => {
    const GET = await loadProxy();
    fetchMock.mockImplementation(async () => upstreamOk());

    await GET(proxyRequest('endpoint=geo/1.0/direct&q=Recife'));
    await GET(proxyRequest('endpoint=geo/1.0/reverse&lat=1&lon=2'));

    const [direct, reverse] = upstreamCalls().map((url) => new URL(url).searchParams);
    expect(direct.get('limit')).toBe('5');
    expect(reverse.get('limit')).toBe('1');
  });

  it('trims the city query', async () => {
    const GET = await loadProxy();
    fetchMock.mockResolvedValueOnce(upstreamOk());

    await GET(proxyRequest('endpoint=geo/1.0/direct&q=%20Recife%20'));

    expect(new URL(upstreamCalls()[0]).searchParams.get('q')).toBe('Recife');
  });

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

  it('answers 504 when OpenWeather does not answer in time', async () => {
    const GET = await loadProxy();
    fetchMock.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));

    const res = await GET(proxyRequest(GEO_QUERY));

    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({ message: 'OpenWeather timed out' });
  });

  it('gives every upstream request a timeout', async () => {
    const GET = await loadProxy();
    fetchMock.mockResolvedValueOnce(upstreamOk());

    await GET(proxyRequest(GEO_QUERY));

    expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe('GET /api/openweather — CDN cache headers', () => {
  it('caches current weather for 10 minutes at the edge', async () => {
    const GET = await loadProxy();
    fetchMock.mockResolvedValueOnce(upstreamOk());

    const res = await GET(proxyRequest(ONE_CALL_QUERY));

    expect(res.headers.get('Cache-Control')).toBe(
      'public, s-maxage=600, stale-while-revalidate=60',
    );
  });

  it.each([GEO_QUERY, 'endpoint=geo/1.0/reverse&lat=1&lon=2'])(
    'caches geocoding for a day at the edge (%s)',
    async (query) => {
      const GET = await loadProxy();
      fetchMock.mockResolvedValueOnce(upstreamOk());

      const res = await GET(proxyRequest(query));

      expect(res.headers.get('Cache-Control')).toBe(
        'public, s-maxage=86400, stale-while-revalidate=3600',
      );
    },
  );

  it.each([401, 404, 500])('does not cache upstream %i errors', async (status) => {
    const GET = await loadProxy();
    fetchMock.mockResolvedValueOnce(Response.json({ message: 'error' }, { status }));

    const res = await GET(proxyRequest(GEO_QUERY));

    expect(res.status).toBe(status);
    expect(res.headers.get('Cache-Control')).toBeNull();
  });

  it('does not cache the 429 sent when the daily limit is reached', async () => {
    const GET = await loadProxy({ OPEN_WEATHER_DAILY_LIMIT: '0' });

    const res = await GET(proxyRequest(ONE_CALL_QUERY));

    expect(res.status).toBe(429);
    expect(res.headers.get('Cache-Control')).toBeNull();
  });
});

describe('GET /api/openweather — daily One Call cap with the in-memory counter', () => {
  it('defaults to 1000 One Call requests per day', async () => {
    const GET = await loadProxy(NO_IP_LIMIT);
    fetchMock.mockImplementation(async () => upstreamOk());

    for (let i = 0; i < 1000; i++) {
      expect((await GET(proxyRequest(ONE_CALL_QUERY))).status).toBe(200);
    }
    const blocked = await GET(proxyRequest(ONE_CALL_QUERY));

    expect(blocked.status).toBe(429);
    expect(upstreamCalls()).toHaveLength(1000);
  });

  it('answers 429 once the configured limit is used, without calling OpenWeather', async () => {
    const GET = await loadProxy({ OPEN_WEATHER_DAILY_LIMIT: '2' });
    fetchMock.mockImplementation(async () => upstreamOk());

    expect((await GET(proxyRequest(ONE_CALL_QUERY))).status).toBe(200);
    expect((await GET(proxyRequest(ONE_CALL_QUERY))).status).toBe(200);
    const blocked = await GET(proxyRequest(ONE_CALL_QUERY));

    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ message: 'Daily API call limit reached' });
    expect(upstreamCalls()).toHaveLength(2);
  });

  it('does not count geocoding against the One Call cap', async () => {
    const GET = await loadProxy({ OPEN_WEATHER_DAILY_LIMIT: '1' });
    fetchMock.mockImplementation(async () => upstreamOk());

    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(200);
    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(200);
    expect((await GET(proxyRequest(ONE_CALL_QUERY))).status).toBe(200);
    expect((await GET(proxyRequest(ONE_CALL_QUERY))).status).toBe(429);
  });

  it('starts a new count on the next UTC day', async () => {
    const GET = await loadProxy({ OPEN_WEATHER_DAILY_LIMIT: '1' });
    fetchMock.mockImplementation(async () => upstreamOk());

    vi.setSystemTime(new Date('2026-12-13T23:59:59Z'));
    expect((await GET(proxyRequest(ONE_CALL_QUERY))).status).toBe(200);
    expect((await GET(proxyRequest(ONE_CALL_QUERY))).status).toBe(429);

    vi.setSystemTime(new Date('2026-12-14T00:00:00Z'));
    expect((await GET(proxyRequest(ONE_CALL_QUERY))).status).toBe(200);
  });

  it('does not count rejected requests against the limit', async () => {
    const GET = await loadProxy({ OPEN_WEATHER_DAILY_LIMIT: '1' });
    fetchMock.mockImplementation(async () => upstreamOk());

    await GET(proxyRequest('endpoint=not-allowed'));
    await GET(proxyRequest('endpoint=data/3.0/onecall&lat=abc&lon=1'));

    expect((await GET(proxyRequest(ONE_CALL_QUERY))).status).toBe(200);
  });

  it.each(['abc', '-1', '1.5', '1e400'])(
    'falls back to 1000 and logs an error when the limit is set to %s',
    async (value) => {
      const GET = await loadProxy({ ...NO_IP_LIMIT, OPEN_WEATHER_DAILY_LIMIT: value });
      fetchMock.mockImplementation(async () => upstreamOk());

      for (let i = 0; i < 1000; i++) await GET(proxyRequest(ONE_CALL_QUERY));

      expect((await GET(proxyRequest(ONE_CALL_QUERY))).status).toBe(429);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('"event":"config_error"'));
    },
  );

  it('treats a blank limit as unset', async () => {
    const GET = await loadProxy({ ...NO_IP_LIMIT, OPEN_WEATHER_DAILY_LIMIT: ' ' });
    fetchMock.mockImplementation(async () => upstreamOk());

    expect((await GET(proxyRequest(ONE_CALL_QUERY))).status).toBe(200);
    expect(console.error).not.toHaveBeenCalled();
  });
});

describe('GET /api/openweather — per-IP limit with the in-memory counter', () => {
  const fromIp = (ip: string) => ({ 'x-forwarded-for': `${ip}, 10.0.0.1` });

  it('allows 20 requests per minute per IP by default', async () => {
    const GET = await loadProxy();
    fetchMock.mockImplementation(async () => upstreamOk());

    for (let i = 0; i < 20; i++) {
      expect((await GET(proxyRequest(GEO_QUERY, fromIp('1.1.1.1')))).status).toBe(200);
    }
    const blocked = await GET(proxyRequest(GEO_QUERY, fromIp('1.1.1.1')));

    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({ message: 'Too many requests from this client' });
    expect(upstreamCalls()).toHaveLength(20);
  });

  it('counts each IP separately', async () => {
    const GET = await loadProxy({ OPEN_WEATHER_IP_LIMIT_PER_MINUTE: '1' });
    fetchMock.mockImplementation(async () => upstreamOk());

    expect((await GET(proxyRequest(GEO_QUERY, fromIp('1.1.1.1')))).status).toBe(200);
    expect((await GET(proxyRequest(GEO_QUERY, fromIp('2.2.2.2')))).status).toBe(200);
    expect((await GET(proxyRequest(GEO_QUERY, { 'x-real-ip': '3.3.3.3' }))).status).toBe(200);
    expect((await GET(proxyRequest(GEO_QUERY, fromIp('1.1.1.1')))).status).toBe(429);
  });

  it('opens a new window every minute', async () => {
    const GET = await loadProxy({ OPEN_WEATHER_IP_LIMIT_PER_MINUTE: '1' });
    fetchMock.mockImplementation(async () => upstreamOk());

    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(200);
    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(429);

    vi.setSystemTime(new Date('2026-12-13T12:01:00Z'));
    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(200);
  });

  it('also caps each IP per day', async () => {
    const GET = await loadProxy({
      OPEN_WEATHER_IP_LIMIT_PER_MINUTE: '100',
      OPEN_WEATHER_IP_LIMIT_PER_DAY: '2',
    });
    fetchMock.mockImplementation(async () => upstreamOk());

    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(200);
    vi.setSystemTime(new Date('2026-12-13T13:00:00Z'));
    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(200);
    vi.setSystemTime(new Date('2026-12-13T14:00:00Z'));
    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(429);
  });

  it('does not spend the shared daily cap on requests blocked per IP', async () => {
    const GET = await loadProxy({
      OPEN_WEATHER_IP_LIMIT_PER_MINUTE: '1',
      OPEN_WEATHER_DAILY_LIMIT: '1',
    });
    fetchMock.mockImplementation(async () => upstreamOk());

    expect((await GET(proxyRequest(GEO_QUERY, fromIp('1.1.1.1')))).status).toBe(200);
    expect((await GET(proxyRequest(ONE_CALL_QUERY, fromIp('1.1.1.1')))).status).toBe(429);

    expect((await GET(proxyRequest(ONE_CALL_QUERY, fromIp('2.2.2.2')))).status).toBe(200);
  });
});

describe('GET /api/openweather — counters in Upstash Redis', () => {
  const redisEnv = { KV_REST_API_URL: REDIS_URL, KV_REST_API_TOKEN: REDIS_TOKEN };

  it('increments both per-IP keys in one pipeline call with expiries', async () => {
    const GET = await loadProxy(redisEnv);
    fetchMock.mockResolvedValueOnce(redisIpCounts()).mockResolvedValueOnce(upstreamOk());

    const res = await GET(proxyRequest(GEO_QUERY, { 'x-forwarded-for': '1.2.3.4' }));

    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${REDIS_URL}/pipeline`);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ Authorization: `Bearer ${REDIS_TOKEN}` });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const minute = Math.floor(Date.parse('2026-12-13T12:00:00Z') / 60_000);
    expect(redisBody(0)).toEqual([
      ['INCR', `openweather:ip:1.2.3.4:m:${minute}`],
      ['EXPIRE', `openweather:ip:1.2.3.4:m:${minute}`, '120'],
      ['INCR', 'openweather:ip:1.2.3.4:d:2026-12-13'],
      ['EXPIRE', 'openweather:ip:1.2.3.4:d:2026-12-13', '172800'],
    ]);
    expect(upstreamCalls()).toHaveLength(1);
  });

  it('increments the daily One Call key with a 2-day expiry', async () => {
    const GET = await loadProxy(redisEnv);
    fetchMock
      .mockResolvedValueOnce(redisIpCounts())
      .mockResolvedValueOnce(redisIncrResult(1))
      .mockResolvedValueOnce(upstreamOk());

    const res = await GET(proxyRequest(ONE_CALL_QUERY));

    expect(res.status).toBe(200);
    expect(redisBody(1)).toEqual([
      ['INCR', 'openweather:calls:2026-12-13'],
      ['EXPIRE', 'openweather:calls:2026-12-13', '172800'],
    ]);
  });

  it('uses the UTC date for the keys', async () => {
    const GET = await loadProxy(redisEnv);
    // 23:30 on the 13th in São Paulo is already the 14th in UTC.
    vi.setSystemTime(new Date('2026-12-14T02:30:00Z'));
    fetchMock
      .mockResolvedValueOnce(redisIpCounts())
      .mockResolvedValueOnce(redisIncrResult(1))
      .mockResolvedValueOnce(upstreamOk());

    await GET(proxyRequest(ONE_CALL_QUERY));

    expect(redisBody(0)[2]).toEqual(['INCR', 'openweather:ip:unknown:d:2026-12-14']);
    expect(redisBody(1)[0]).toEqual(['INCR', 'openweather:calls:2026-12-14']);
  });

  it('allows the call that reaches the limit exactly', async () => {
    const GET = await loadProxy({ ...redisEnv, OPEN_WEATHER_DAILY_LIMIT: '1000' });
    fetchMock
      .mockResolvedValueOnce(redisIpCounts())
      .mockResolvedValueOnce(redisIncrResult(1000))
      .mockResolvedValueOnce(upstreamOk());

    const res = await GET(proxyRequest(ONE_CALL_QUERY));

    expect(res.status).toBe(200);
    expect(upstreamCalls()).toHaveLength(1);
  });

  it('answers 429 when the shared counter is over the limit', async () => {
    const GET = await loadProxy({ ...redisEnv, OPEN_WEATHER_DAILY_LIMIT: '1000' });
    fetchMock.mockResolvedValueOnce(redisIpCounts()).mockResolvedValueOnce(redisIncrResult(1001));

    const res = await GET(proxyRequest(ONE_CALL_QUERY));

    expect(res.status).toBe(429);
    expect(upstreamCalls()).toHaveLength(0);
  });

  it.each([
    ['minute', redisIpCounts(21, 21)],
    ['day', redisIpCounts(1, 201)],
  ])('answers 429 when the per-IP %s counter is over the limit', async (_, counts) => {
    const GET = await loadProxy(redisEnv);
    fetchMock.mockResolvedValueOnce(counts);

    const res = await GET(proxyRequest(ONE_CALL_QUERY));

    expect(res.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('accepts the UPSTASH_REDIS_REST_* variable names', async () => {
    const GET = await loadProxy({
      UPSTASH_REDIS_REST_URL: 'https://upstash.example.com',
      UPSTASH_REDIS_REST_TOKEN: 'upstash-token',
    });
    fetchMock.mockResolvedValueOnce(redisIpCounts()).mockResolvedValueOnce(upstreamOk());

    await GET(proxyRequest(GEO_QUERY));

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://upstash.example.com/pipeline');
    expect(init?.headers).toEqual({ Authorization: 'Bearer upstash-token' });
  });

  it('falls back to the in-memory counter when only the URL is set', async () => {
    const GET = await loadProxy({ KV_REST_API_URL: REDIS_URL, OPEN_WEATHER_DAILY_LIMIT: '1' });
    fetchMock.mockImplementation(async () => upstreamOk());

    expect((await GET(proxyRequest(ONE_CALL_QUERY))).status).toBe(200);
    expect((await GET(proxyRequest(ONE_CALL_QUERY))).status).toBe(429);
    expect(fetchMock.mock.calls.every(([url]) => !String(url).startsWith(REDIS_URL))).toBe(true);
  });

  it.each([
    ['answers an HTTP error', () => new Response('unauthorized', { status: 401 })],
    [
      'answers 200 with an error per command',
      () =>
        Response.json([
          { error: 'WRONGTYPE' },
          { result: 1 },
          { error: 'WRONGTYPE' },
          { result: 1 },
        ]),
    ],
    [
      'answers a non-integer count',
      () => Response.json([{ result: '5' }, { result: 1 }, { result: 5 }, { result: 1 }]),
    ],
    ['answers fewer results than commands', () => Response.json([{ result: 1 }])],
    ['answers something that is not a list', () => Response.json({ result: 1 })],
    ['answers null entries', () => Response.json([null, null, null, null])],
  ])('fails closed with 503 when Redis %s', async (_, redisResponse) => {
    const GET = await loadProxy(redisEnv);
    fetchMock.mockResolvedValueOnce(redisResponse());

    const res = await GET(proxyRequest(GEO_QUERY));

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ message: 'Rate limiter unavailable' });
    expect(upstreamCalls()).toHaveLength(0);
  });

  it('fails closed with 503 when the daily counter answers an error', async () => {
    const GET = await loadProxy(redisEnv);
    fetchMock
      .mockResolvedValueOnce(redisIpCounts())
      .mockResolvedValueOnce(Response.json([{ error: 'OOM' }, { result: 1 }]));

    const res = await GET(proxyRequest(ONE_CALL_QUERY));

    expect(res.status).toBe(503);
    expect(upstreamCalls()).toHaveLength(0);
  });

  it('fails closed with 503 when Redis is unreachable or times out', async () => {
    const GET = await loadProxy(redisEnv);
    fetchMock
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));

    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(503);
    expect((await GET(proxyRequest(GEO_QUERY))).status).toBe(503);
    expect(upstreamCalls()).toHaveLength(0);
  });
});

describe('GET /api/openweather — logs', () => {
  function loggedLines(spy: unknown): Record<string, unknown>[] {
    return vi
      .mocked(spy as typeof console.log)
      .mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
  }

  it('writes one JSON line per request with the outcome', async () => {
    const GET = await loadProxy();
    fetchMock.mockResolvedValueOnce(upstreamOk());

    await GET(proxyRequest(ONE_CALL_QUERY));

    expect(loggedLines(console.log)).toEqual([
      {
        event: 'openweather_proxy',
        endpoint: 'data/3.0/onecall',
        status: 200,
        upstreamStatus: 200,
        dailyCount: 1,
        durationMs: 0,
      },
    ]);
  });

  it('logs rejections with the reason', async () => {
    const GET = await loadProxy();

    await GET(proxyRequest('endpoint=nope'));

    expect(loggedLines(console.log)[0]).toMatchObject({
      endpoint: 'nope',
      status: 400,
      reason: 'Endpoint not allowed',
    });
  });

  it('logs server-side failures as errors, with the cause', async () => {
    const GET = await loadProxy();
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));

    await GET(proxyRequest(GEO_QUERY));

    expect(loggedLines(console.error)[0]).toMatchObject({
      status: 502,
      error: 'TypeError: fetch failed',
    });
  });

  it('logs non-Error failures too', async () => {
    const GET = await loadProxy();
    fetchMock.mockRejectedValueOnce('boom');

    await GET(proxyRequest(GEO_QUERY));

    expect(loggedLines(console.error)[0]).toMatchObject({ status: 502, error: 'boom' });
  });

  it('warns once when the daily count reaches 80% of the cap', async () => {
    const GET = await loadProxy({ OPEN_WEATHER_DAILY_LIMIT: '5' });
    fetchMock.mockImplementation(async () => upstreamOk());

    for (let i = 0; i < 5; i++) await GET(proxyRequest(ONE_CALL_QUERY));

    expect(loggedLines(console.warn)).toEqual([
      { event: 'openweather_quota_warning', dailyCount: 4, limit: 5 },
    ]);
  });
});
