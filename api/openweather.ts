/**
 * Vercel Function that forwards requests to OpenWeatherMap and adds the API key on the server,
 * so the key never reaches the browser bundle.
 *
 * Usage: `/api/openweather?endpoint=geo/1.0/direct&q=Recife&limit=5`
 * Requires the `OPEN_WEATHER_API_KEY` environment variable (Vercel project settings or `.env`).
 *
 * One Call is always asked for current conditions only, in metric units, with Portuguese
 * descriptions (`exclude`, `units` and `lang` are set here, not by the client).
 *
 * **Validation:** each endpoint has its own parameter rules. Only validated parameters are
 * forwarded; anything else in the query string is dropped. Coordinates are rounded to
 * {@link COORDINATE_DECIMALS} decimals (about 1 km), which is plenty for current weather, keeps the
 * exact location out of logs and lets the CDN cache serve nearby users from the same entry.
 *
 * **Per-IP limit:** each client IP may make at most `OPEN_WEATHER_IP_LIMIT_PER_MINUTE` requests
 * per minute and `OPEN_WEATHER_IP_LIMIT_PER_DAY` per UTC day, so one client can't use up the
 * shared daily quota for everyone.
 *
 * **Daily cap:** at most `OPEN_WEATHER_DAILY_LIMIT` One Call requests reach OpenWeather per UTC
 * day (One Call 3.0 is billed past 1,000 a day; geocoding has its own free quota and is only
 * covered by the per-IP limit). After that the proxy answers 429.
 *
 * Counters live in Upstash Redis when `KV_REST_API_URL` / `KV_REST_API_TOKEN` (or
 * `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`) are set, so they are shared by every
 * serverless instance. Without them they fall back to in-memory counters, which only hold per
 * instance (fine for `pnpm dev`, not a hard cap in production). If Redis fails or answers
 * something unexpected, the proxy fails closed with 503.
 *
 * **Logs:** every request writes one JSON line (`event: "openweather_proxy"`) to the function
 * logs, and a `"openweather_quota_warning"` line when the daily count crosses 80% of the cap.
 */

type Endpoint = 'geo/1.0/direct' | 'geo/1.0/reverse' | 'data/3.0/onecall';

const COORDINATE_DECIMALS = 2;
const MAX_QUERY_LENGTH = 100;
const MAX_GEO_RESULTS = 5;
const ONE_CALL_EXCLUDE = 'minutely,hourly,daily,alerts';

const UPSTREAM_TIMEOUT_MS = 5_000;
const REDIS_TIMEOUT_MS = 2_000;

/** Share of the daily cap at which a quota warning is logged. */
const QUOTA_WARNING_RATIO = 0.8;

/**
 * Successful responses are cached by the Vercel CDN, so repeated lookups don't spend the quota.
 * Geocoding results (place name ↔ coordinates) don't change, so they are cached much longer.
 */
const CACHE_CONTROL: Record<Endpoint, string> = {
  'geo/1.0/direct': 'public, s-maxage=86400, stale-while-revalidate=3600',
  'geo/1.0/reverse': 'public, s-maxage=86400, stale-while-revalidate=3600',
  'data/3.0/onecall': 'public, s-maxage=600, stale-while-revalidate=60',
};

/** Reads a non-negative integer from the environment; anything else falls back to the default. */
function readLimit(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (Number.isInteger(value) && value >= 0) return value;
  console.error(JSON.stringify({ event: 'openweather_config_error', variable: name, value: raw }));
  return fallback;
}

const DAILY_CALL_LIMIT = readLimit('OPEN_WEATHER_DAILY_LIMIT', 1000);
const IP_LIMIT_PER_MINUTE = readLimit('OPEN_WEATHER_IP_LIMIT_PER_MINUTE', 20);
const IP_LIMIT_PER_DAY = readLimit('OPEN_WEATHER_IP_LIMIT_PER_DAY', 200);

class BadRequest extends Error {}

function parseCoordinate(params: URLSearchParams, name: 'lat' | 'lon', max: number): string {
  const raw = params.get(name);
  const value = raw === null || raw.trim() === '' ? NaN : Number(raw);
  if (!Number.isFinite(value) || Math.abs(value) > max) {
    throw new BadRequest(`Invalid ${name}`);
  }
  // `+ 0` turns -0 into 0 so "-0" and "0" share a cache entry.
  return String(Number(value.toFixed(COORDINATE_DECIMALS)) + 0);
}

function parseLimit(params: URLSearchParams, fallback: number): string {
  const raw = params.get('limit');
  if (raw === null) return String(fallback);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > MAX_GEO_RESULTS) {
    throw new BadRequest('Invalid limit');
  }
  return String(value);
}

/** Builds the upstream query from the validated parameters only. */
function buildUpstreamParams(endpoint: Endpoint, params: URLSearchParams): URLSearchParams {
  switch (endpoint) {
    case 'geo/1.0/direct': {
      const q = (params.get('q') ?? '').trim();
      if (!q || q.length > MAX_QUERY_LENGTH) throw new BadRequest('Invalid q');
      return new URLSearchParams({ q, limit: parseLimit(params, MAX_GEO_RESULTS) });
    }
    case 'geo/1.0/reverse':
      return new URLSearchParams({
        lat: parseCoordinate(params, 'lat', 90),
        lon: parseCoordinate(params, 'lon', 180),
        limit: parseLimit(params, 1),
      });
    case 'data/3.0/onecall':
      return new URLSearchParams({
        lat: parseCoordinate(params, 'lat', 90),
        lon: parseCoordinate(params, 'lon', 180),
        exclude: ONE_CALL_EXCLUDE,
        units: 'metric',
        lang: 'pt_br',
      });
  }
}

function isEndpoint(value: string): value is Endpoint {
  return Object.hasOwn(CACHE_CONTROL, value);
}

/** Vercel sets `x-forwarded-for` itself (client values are overwritten), so its first entry is the client. */
function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || request.headers.get('x-real-ip')?.trim() || 'unknown';
}

// ---------------------------------------------------------------------------------------------
// Counters
// ---------------------------------------------------------------------------------------------

interface Counter {
  key: string;
  ttlSeconds: number;
}

const memoryCounters = new Map<string, { count: number; expiresAt: number }>();

function incrementInMemory(counters: Counter[]): number[] {
  const now = Date.now();
  for (const [key, entry] of memoryCounters) {
    if (entry.expiresAt <= now) memoryCounters.delete(key);
  }
  return counters.map(({ key, ttlSeconds }) => {
    const entry = memoryCounters.get(key) ?? { count: 0, expiresAt: now + ttlSeconds * 1000 };
    entry.count += 1;
    memoryCounters.set(key, entry);
    return entry.count;
  });
}

/**
 * Increments every counter (one Redis round trip) and returns the new totals in order.
 * Throws if Redis fails, times out, or answers anything but an integer for each `INCR`:
 * the Upstash pipeline answers 200 with `{ error }` per failed command, which must not pass.
 */
async function increment(counters: Counter[]): Promise<number[]> {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return incrementInMemory(counters);

  const res = await fetch(`${url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(
      counters.flatMap(({ key, ttlSeconds }) => [
        ['INCR', key],
        ['EXPIRE', key, String(ttlSeconds)],
      ]),
    ),
    signal: AbortSignal.timeout(REDIS_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Redis HTTP ${res.status}`);

  const results = (await res.json()) as unknown;
  if (!Array.isArray(results) || results.length !== counters.length * 2) {
    throw new Error('Unexpected Redis response');
  }
  return counters.map((_, i) => {
    const result = (results[i * 2] as { result?: unknown } | null)?.result;
    if (typeof result !== 'number' || !Number.isInteger(result)) {
      throw new Error('Unexpected Redis INCR result');
    }
    return result;
  });
}

// ---------------------------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------------------------

interface LogFields {
  endpoint: string;
  status: number;
  reason?: string;
  upstreamStatus?: number;
  dailyCount?: number;
  error?: string;
}

function respond(started: number, fields: LogFields, response: Response): Response {
  const line = JSON.stringify({
    event: 'openweather_proxy',
    ...fields,
    durationMs: Date.now() - started,
  });
  if (fields.status >= 500) console.error(line);
  else console.log(line);
  return response;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

export async function GET(request: Request): Promise<Response> {
  const started = Date.now();
  const params = new URL(request.url).searchParams;
  const endpoint = params.get('endpoint') ?? '';
  const apiKey = process.env.OPEN_WEATHER_API_KEY;

  const reject = (status: number, message: string, extra: Partial<LogFields> = {}) =>
    respond(
      started,
      { endpoint, status, reason: message, ...extra },
      Response.json({ message }, { status }),
    );

  if (!isEndpoint(endpoint)) return reject(400, 'Endpoint not allowed');

  // Browsers mark requests made by other sites; only this app's own pages may use the proxy.
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return reject(403, 'Cross-site requests are not allowed');
  }

  let upstreamParams: URLSearchParams;
  try {
    upstreamParams = buildUpstreamParams(endpoint, params);
  } catch (error) {
    // `buildUpstreamParams` only throws `BadRequest`.
    return reject(400, (error as BadRequest).message);
  }

  if (!apiKey) return reject(500, 'API key not configured');

  const day = new Date(started).toISOString().slice(0, 10);
  const minute = Math.floor(started / 60_000);
  const ip = clientIp(request);

  try {
    const [perMinute, perDay] = await increment([
      { key: `openweather:ip:${ip}:m:${minute}`, ttlSeconds: 120 },
      { key: `openweather:ip:${ip}:d:${day}`, ttlSeconds: 172_800 },
    ]);
    if (perMinute > IP_LIMIT_PER_MINUTE || perDay > IP_LIMIT_PER_DAY) {
      return reject(429, 'Too many requests from this client');
    }
  } catch (error) {
    // Fail closed: if the counter can't be read, don't risk going over the limit.
    return reject(503, 'Rate limiter unavailable', { error: errorMessage(error) });
  }

  let dailyCount: number | undefined;
  if (endpoint === 'data/3.0/onecall') {
    try {
      [dailyCount] = await increment([{ key: `openweather:calls:${day}`, ttlSeconds: 172_800 }]);
    } catch (error) {
      return reject(503, 'Rate limiter unavailable', { error: errorMessage(error) });
    }
    if (dailyCount > DAILY_CALL_LIMIT) {
      return reject(429, 'Daily API call limit reached', { dailyCount });
    }
    if (dailyCount === Math.ceil(DAILY_CALL_LIMIT * QUOTA_WARNING_RATIO)) {
      console.warn(
        JSON.stringify({ event: 'openweather_quota_warning', dailyCount, limit: DAILY_CALL_LIMIT }),
      );
    }
  }

  upstreamParams.set('appid', apiKey);
  try {
    const upstream = await fetch(`https://api.openweathermap.org/${endpoint}?${upstreamParams}`, {
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (upstream.ok) headers['Cache-Control'] = CACHE_CONTROL[endpoint];
    return respond(
      started,
      { endpoint, status: upstream.status, upstreamStatus: upstream.status, dailyCount },
      new Response(upstream.body, { status: upstream.status, headers }),
    );
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === 'TimeoutError';
    return timedOut
      ? reject(504, 'OpenWeather timed out', { dailyCount, error: errorMessage(error) })
      : reject(502, 'OpenWeather unreachable', { dailyCount, error: errorMessage(error) });
  }
}
