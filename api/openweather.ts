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
 * **Per-client limit:** each client (IPv4 address, or IPv6 /64 prefix, see `clientId`) may make
 * at most `OPEN_WEATHER_IP_LIMIT_PER_MINUTE` requests per minute (default 20) and
 * `OPEN_WEATHER_IP_LIMIT_PER_DAY` per UTC day (default 60, about 30 lookups), so a handful of
 * clients can't use up the shared daily quota for everyone.
 *
 * **Daily cap:** at most `OPEN_WEATHER_DAILY_LIMIT` One Call requests reach OpenWeather per UTC
 * day (One Call 3.0 is billed past 1,000 a day; geocoding has its own free quota and is only
 * covered by the per-IP limit). After that the proxy answers 429.
 *
 * Counters live in Upstash Redis when `KV_REST_API_URL` / `KV_REST_API_TOKEN` (or
 * `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`) are set, so they are shared by every
 * serverless instance; all of a request's counters take one Redis round trip. Without them they
 * fall back to in-memory counters, which only hold per instance: fine for `pnpm dev` and
 * previews, so in production (`VERCEL_ENV=production`) the proxy refuses with 503 instead. If
 * Redis fails or answers something unexpected, the proxy also fails closed with 503.
 *
 * **OpenWeather errors:** an error status from OpenWeather is never passed to the browser as is.
 * The proxy answers 502 with `code: "upstream_error"` (or the same code on the 502 for an
 * unreachable OpenWeather), and the original status only goes to the log (`upstreamStatus`). 401,
 * 403, 429 and 5xx mean the app is down for everyone (key revoked, One Call subscription off,
 * OpenWeather's own limit, outage), so they also send the `upstream_error` alert.
 *
 * **Logs:** every request writes one JSON line (`event: "openweather_proxy"`) to the function
 * logs, and a `"openweather_quota_warning"` line when the daily count crosses 80% of the cap.
 *
 * **Alerts:** reaching 80% of the cap, using it up, Redis failing and OpenWeather errors go to
 * `ALERT_WEBHOOK_URL` when set (see `./_lib/alert.ts`).
 */

import { sendAlert } from './_lib/alert.js';
import { clientId, count, readLimit, type Counter } from './_lib/rateLimit.js';

type Endpoint = 'geo/1.0/direct' | 'geo/1.0/reverse' | 'data/3.0/onecall';

const COORDINATE_DECIMALS = 2;
const MAX_QUERY_LENGTH = 100;
const MAX_GEO_RESULTS = 5;
const ONE_CALL_EXCLUDE = 'minutely,hourly,daily,alerts';

const UPSTREAM_TIMEOUT_MS = 5_000;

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

const DAILY_CALL_LIMIT = readLimit('OPEN_WEATHER_DAILY_LIMIT', 1000);
const IP_LIMIT_PER_MINUTE = readLimit('OPEN_WEATHER_IP_LIMIT_PER_MINUTE', 20);
const IP_LIMIT_PER_DAY = readLimit('OPEN_WEATHER_IP_LIMIT_PER_DAY', 60);

/**
 * Machine-readable reason sent with each 429 and with OpenWeather failures, so the browser can
 * tell what went wrong without matching the message text: the shared daily cap, this client's
 * per-minute or per-day limit (wait a minute, or wait for the next UTC day), or OpenWeather itself.
 */
type ErrorCode = 'daily_quota' | 'client_minute' | 'client_day' | 'upstream_error';

/** OpenWeather statuses that mean the app is down for everyone, so a person must hear about them. */
function isAlertingUpstreamStatus(status: number): boolean {
  return status === 401 || status === 403 || status === 429 || status >= 500;
}

/** Fixed alert text per status (never OpenWeather's own body), with the likely cause. */
function upstreamAlertText(endpoint: Endpoint, status: number): string {
  const cause =
    status === 401
      ? 'chave inválida ou revogada, ou assinatura da One Call 3.0 inativa'
      : status === 403
        ? 'acesso negado pela OpenWeather'
        : status === 429
          ? 'limite da própria OpenWeather atingido'
          : 'instabilidade na OpenWeather';
  return `A OpenWeather respondeu HTTP ${status} em ${endpoint} (${cause}). As buscas estão falhando com 502.`;
}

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
      // Same normalisation as the browser (`normalizeCityQuery` in `src/lib/openWeather/urls.ts`).
      const q = (params.get('q') ?? '')
        .normalize('NFC')
        .trim()
        .replace(/\s+/g, ' ')
        .toLocaleLowerCase('pt-BR');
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

  const reject = (
    status: number,
    message: string,
    extra: Partial<LogFields> = {},
    code?: ErrorCode,
  ) =>
    respond(
      started,
      { endpoint, status, reason: message, ...extra },
      Response.json(code ? { message, code } : { message }, { status }),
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
  const client = clientId(request);

  const counters: Counter[] = [
    { key: `openweather:ip:${client}:m:${minute}`, ttlSeconds: 120, limit: IP_LIMIT_PER_MINUTE },
    { key: `openweather:ip:${client}:d:${day}`, ttlSeconds: 172_800, limit: IP_LIMIT_PER_DAY },
  ];
  if (endpoint === 'data/3.0/onecall') {
    counters.push({
      key: `openweather:calls:${day}`,
      ttlSeconds: 172_800,
      limit: DAILY_CALL_LIMIT,
    });
  }

  let dailyCount: number | undefined;
  try {
    // One round trip; a request blocked per client never reaches the shared daily count.
    const { counts, exceeded } = await count(counters);
    dailyCount = counts[2];
    if (exceeded === 2) {
      // Only the first refused call of the day sends the alert (the count is shared in Redis).
      if (dailyCount === DAILY_CALL_LIMIT + 1) {
        await sendAlert(
          'quota_reached',
          `Cota diária da One Call esgotada (${DAILY_CALL_LIMIT} chamadas). O app recusa buscas até 00:00 UTC.`,
        );
      }
      return reject(429, 'Daily API call limit reached', { dailyCount }, 'daily_quota');
    }
    if (exceeded === 1) {
      return reject(429, 'Daily limit reached for this client', {}, 'client_day');
    }
    if (exceeded === 0) {
      return reject(429, 'Too many requests from this client', {}, 'client_minute');
    }
  } catch (error) {
    // Fail closed: if the counter can't be read, don't risk going over the limit.
    await sendAlert(
      'rate_limiter_down',
      `O proxy está recusando buscas (503): o contador no Redis falhou. Causa: ${errorMessage(error)}`,
    );
    return reject(503, 'Rate limiter unavailable', { error: errorMessage(error) });
  }
  if (dailyCount === Math.ceil(DAILY_CALL_LIMIT * QUOTA_WARNING_RATIO)) {
    console.warn(
      JSON.stringify({ event: 'openweather_quota_warning', dailyCount, limit: DAILY_CALL_LIMIT }),
    );
    await sendAlert(
      'quota_warning',
      `${dailyCount} de ${DAILY_CALL_LIMIT} chamadas diárias da One Call já foram usadas hoje (UTC).`,
    );
  }

  upstreamParams.set('appid', apiKey);
  try {
    const upstream = await fetch(`https://api.openweathermap.org/${endpoint}?${upstreamParams}`, {
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!upstream.ok) {
      // OpenWeather's body is dropped: it can describe the key or the account.
      await upstream.body?.cancel();
      if (isAlertingUpstreamStatus(upstream.status)) {
        await sendAlert('upstream_error', upstreamAlertText(endpoint, upstream.status));
      }
      return reject(
        502,
        'OpenWeather error',
        { upstreamStatus: upstream.status, dailyCount },
        'upstream_error',
      );
    }
    return respond(
      started,
      { endpoint, status: upstream.status, upstreamStatus: upstream.status, dailyCount },
      new Response(upstream.body, {
        status: upstream.status,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': CACHE_CONTROL[endpoint] },
      }),
    );
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === 'TimeoutError';
    return timedOut
      ? reject(504, 'OpenWeather timed out', { dailyCount, error: errorMessage(error) })
      : reject(
          502,
          'OpenWeather unreachable',
          { dailyCount, error: errorMessage(error) },
          'upstream_error',
        );
  }
}
