/**
 * URL builders for OpenWeatherMap endpoints, routed through the `/api/openweather` proxy
 * (see `api/openweather.ts`), which validates the parameters and adds the API key on the server.
 */

const PROXY = '/api/openweather';

/**
 * Decimals kept for coordinates (about 1 km). The proxy rounds the same way; rounding here too
 * keeps the exact position off the network and makes nearby users share CDN cache entries.
 */
export const COORDINATE_DECIMALS = 2;

/** Rounds a coordinate to {@link COORDINATE_DECIMALS} decimals as a string (`-0` becomes `0`). */
export function formatCoordinate(value: number): string {
  return String(Number(value.toFixed(COORDINATE_DECIMALS)) + 0);
}

function buildProxyUrl(endpoint: string, params: Record<string, string>): string {
  return `${PROXY}?${new URLSearchParams({ endpoint, ...params })}`;
}

export function buildGeocodingDirectUrl(cityQuery: string, limit: number): string {
  return buildProxyUrl('geo/1.0/direct', { q: cityQuery, limit: String(limit) });
}

export function buildReverseGeocodingUrl(lat: number, lon: number, limit: number): string {
  return buildProxyUrl('geo/1.0/reverse', {
    lat: formatCoordinate(lat),
    lon: formatCoordinate(lon),
    limit: String(limit),
  });
}

/** One Call for current conditions only; the proxy sets `exclude` on the server. */
export function buildOneCallUrl(lat: number, lon: number): string {
  return buildProxyUrl('data/3.0/onecall', {
    lat: formatCoordinate(lat),
    lon: formatCoordinate(lon),
  });
}
