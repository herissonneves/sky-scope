/**
 * Vercel Function that forwards requests to OpenWeatherMap and adds the API key on the server,
 * so the key never reaches the browser bundle.
 *
 * Usage: `/api/openweather?endpoint=geo/1.0/direct&q=Recife&limit=5`
 * Requires the `OPEN_WEATHER_API_KEY` environment variable (Vercel project settings or `.env`).
 */

const ALLOWED_ENDPOINTS = new Set(['geo/1.0/direct', 'geo/1.0/reverse', 'data/3.0/onecall']);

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

  params.delete('endpoint');
  params.set('appid', apiKey);
  try {
    const upstream = await fetch(`https://api.openweathermap.org/${endpoint}?${params}`);
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch {
    return Response.json({ message: 'OpenWeather unreachable' }, { status: 502 });
  }
}
