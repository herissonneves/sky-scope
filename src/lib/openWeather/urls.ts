/**
 * URL builders for OpenWeatherMap endpoints, routed through the `/api/openweather` proxy
 * (see `api/openweather.ts`), which adds the API key on the server.
 */

const PROXY = '/api/openweather';

function buildProxyUrl(endpoint: string, params: Record<string, string>): string {
  return `${PROXY}?${new URLSearchParams({ endpoint, ...params })}`;
}

export function buildGeocodingDirectUrl(cityQuery: string, limit: number): string {
  return buildProxyUrl('geo/1.0/direct', { q: cityQuery, limit: String(limit) });
}

export function buildReverseGeocodingUrl(lat: number, lon: number, limit: number): string {
  return buildProxyUrl('geo/1.0/reverse', {
    lat: String(lat),
    lon: String(lon),
    limit: String(limit),
  });
}

export function buildOneCallUrl(lat: number, lon: number): string {
  return buildProxyUrl('data/3.0/onecall', {
    lat: String(lat),
    lon: String(lon),
    exclude: 'minutely,hourly,daily,alerts',
  });
}
