/**
 * Vercel Function that forwards requests to OpenWeatherMap and adds the API key on the server,
 * so the key never reaches the browser bundle.
 *
 * Usage: `/api/openweather?endpoint=geo/1.0/direct&q=Recife&limit=5`
 * Requires the `OPEN_WEATHER_API_KEY` environment variable (Vercel project settings or `.env`).
 *
 * **Daily cap:** at most `DAILY_CALL_LIMIT` calls reach OpenWeather per UTC day; after that the
 * proxy answers 429. The counter lives in Upstash Redis when `KV_REST_API_URL` /
 * `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`) are set, so it
 * is shared by every serverless instance. Without them it falls back to an in-memory counter,
 * which only holds per instance (fine for `pnpm dev`, not a hard cap in production).
 */

const ALLOWED_ENDPOINTS = new Set(['geo/1.0/direct', 'geo/1.0/reverse', 'data/3.0/onecall']);

const DAILY_CALL_LIMIT = Number(process.env.OPEN_WEATHER_DAILY_LIMIT ?? 1000);

/** Successful responses are cached by the Vercel CDN, so repeated lookups don't spend the quota. */
const CACHE_CONTROL = 'public, s-maxage=600, stale-while-revalidate=60';

const memoryCounter = { day: '', count: 0 };

/** Counts one call for today (UTC) and returns the new total. */
async function countCall(): Promise<number> {
  const day = new Date().toISOString().slice(0, 10);
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    if (memoryCounter.day !== day) Object.assign(memoryCounter, { day, count: 0 });
    return ++memoryCounter.count;
  }

  const key = `openweather:calls:${day}`;
  const res = await fetch(`${url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify([
      ['INCR', key],
      ['EXPIRE', key, '172800'],
    ]),
  });
  if (!res.ok) throw new Error(`Redis ${res.status}`);
  const [incr] = (await res.json()) as [{ result: number }];
  return incr.result;
}

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const endpoint = params.get('endpoint') ?? '';
  const apiKey = process.env.OPEN_WEATHER_API_KEY;

  if (!ALLOWED_ENDPOINTS.has(endpoint)) {
    return Response.json({ message: 'Endpoint not allowed' }, { status: 400 });
  }
  if (!apiKey) {
    return Response.json({ message: 'API key not configured' }, { status: 500 });
  }

  let calls: number;
  try {
    calls = await countCall();
  } catch {
    // Fail closed: if the counter can't be read, don't risk going over the limit.
    return Response.json({ message: 'Rate limiter unavailable' }, { status: 503 });
  }
  if (calls > DAILY_CALL_LIMIT) {
    return Response.json({ message: 'Daily API call limit reached' }, { status: 429 });
  }

  params.delete('endpoint');
  params.set('appid', apiKey);
  try {
    const upstream = await fetch(`https://api.openweathermap.org/${endpoint}?${params}`);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (upstream.ok) headers['Cache-Control'] = CACHE_CONTROL;
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return Response.json({ message: 'OpenWeather unreachable' }, { status: 502 });
  }
}
