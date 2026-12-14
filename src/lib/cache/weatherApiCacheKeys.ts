/**
 * Stable `sessionStorage` key segments for {@link ../weatherApi.js} cache entries.
 * Keys are namespaced by type so geocoding and One Call payloads never collide.
 */

import { formatCoordinate, normalizeCityQuery } from '../openWeather/urls.js';

/**
 * Geocoding cache key: the query normalised like the request (see `normalizeCityQuery`), so
 * case and spacing differences hit the same entry.
 */
export function buildGeocodingCacheKey(query: string): string {
  return `geo:${encodeURIComponent(normalizeCityQuery(query))}`;
}

/**
 * One Call cache key: coordinates rounded the same way as the request (2 decimals, about 1 km),
 * so every position that produces the same request shares one entry.
 */
export function buildWeatherCacheKey(lat: number, lon: number): string {
  return `weather:${formatCoordinate(lat)}:${formatCoordinate(lon)}`;
}

/**
 * Reverse geocoding cache key: same rounding as weather so one place → one label cache entry.
 */
export function buildReverseGeocodingCacheKey(lat: number, lon: number): string {
  return `reverse:${formatCoordinate(lat)}:${formatCoordinate(lon)}`;
}
