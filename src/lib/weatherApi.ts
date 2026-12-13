/**
 * Public OpenWeatherMap integration: geocoding, One Call 3.0, and a combined city / coordinates lookup.
 *
 * Behaviour is driven by `VITE_USE_MOCK_API` (see `.env.example`). Live requests go through the
 * `/api/openweather` proxy (see `./openWeather/urls.js`), which holds the API key on the server.
 *
 * **Caching:** when not in mock mode, successful JSON responses are stored in `sessionStorage`
 * with TTL (see {@link ./cache/sessionStorageTtlCache.js}). Mock responses are not cached so
 * randomised demo data is not frozen across calls.
 */

import { mockGeoApi, mockWeatherApi } from '../mocks/weatherApiMocks.js';

import {
  DEFAULT_WEATHER_CACHE_TTL_MS,
  readSessionStorageCache,
  writeSessionStorageCache,
} from './cache/sessionStorageTtlCache.js';
import {
  buildGeocodingCacheKey,
  buildReverseGeocodingCacheKey,
  buildWeatherCacheKey,
} from './cache/weatherApiCacheKeys.js';
import { CityNotFoundError } from './errors.js';
import { isOpenWeatherMockMode } from './openWeather/config.js';
import { fetchOpenWeatherJson } from './openWeather/fetchJson.js';
import { buildGeocodingDirectUrl, buildOneCallUrl, buildReverseGeocodingUrl } from './openWeather/urls.js';
import type {
  CityWeatherSnapshot,
  GeoLocationResult,
  WeatherData,
} from './types.js';

const GEO_RESULTS_LIMIT = 5;

function hasFiniteCoordinates(geo: GeoLocationResult): boolean {
  return Number.isFinite(geo.lat) && Number.isFinite(geo.lon);
}

function fallbackGeoForCoordinates(lat: number, lon: number): GeoLocationResult {
  return {
    name: 'Localização atual',
    lat,
    lon,
    country: '',
  };
}

/**
 * Geocoding API 1.0 — resolves a place name to up to {@link GEO_RESULTS_LIMIT} candidates.
 * Empty or whitespace-only `cityName` yields `[]` without calling the network.
 */
export async function fetchCityCoordinates(cityName: string): Promise<GeoLocationResult[]> {
  const query = cityName.trim();
  if (!query) {
    return [];
  }

  if (isOpenWeatherMockMode()) {
    return mockGeoApi(query);
  }

  const geoCacheKey = buildGeocodingCacheKey(query);
  const cachedGeo = readSessionStorageCache<GeoLocationResult[]>(geoCacheKey);
  if (cachedGeo !== null) {
    return cachedGeo;
  }

  const url = buildGeocodingDirectUrl(query, GEO_RESULTS_LIMIT);
  const geoResults = await fetchOpenWeatherJson<GeoLocationResult[]>(
    url,
    'Geocoding',
  );
  writeSessionStorageCache(geoCacheKey, geoResults, DEFAULT_WEATHER_CACHE_TTL_MS);
  return geoResults;
}

/**
 * One Call API 3.0 — current conditions only, in metric units with Portuguese descriptions
 * (the proxy sets `exclude`, `units` and `lang`).
 */
export async function fetchWeatherData(lat: number, lon: number): Promise<WeatherData> {
  if (isOpenWeatherMockMode()) {
    return mockWeatherApi(lat, lon);
  }

  const weatherCacheKey = buildWeatherCacheKey(lat, lon);
  const cachedWeather = readSessionStorageCache<WeatherData>(weatherCacheKey);
  if (cachedWeather !== null) {
    return cachedWeather;
  }

  const url = buildOneCallUrl(lat, lon);
  const weather = await fetchOpenWeatherJson<WeatherData>(url, 'One Call');
  writeSessionStorageCache(weatherCacheKey, weather, DEFAULT_WEATHER_CACHE_TTL_MS);
  return weather;
}

const REVERSE_GEO_LIMIT = 1;

/**
 * Reverse geocoding — place name for map coordinates. In mock mode returns a synthetic label only.
 */
export async function fetchReverseGeocoding(lat: number, lon: number): Promise<GeoLocationResult | null> {
  if (isOpenWeatherMockMode()) {
    return fallbackGeoForCoordinates(lat, lon);
  }

  const reverseKey = buildReverseGeocodingCacheKey(lat, lon);
  const cached = readSessionStorageCache<GeoLocationResult>(reverseKey);
  if (cached !== null) {
    return cached;
  }

  const url = buildReverseGeocodingUrl(lat, lon, REVERSE_GEO_LIMIT);
  const rows = await fetchOpenWeatherJson<GeoLocationResult[]>(
    url,
    'Reverse geocoding',
  );
  const first = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  if (first && hasFiniteCoordinates(first)) {
    writeSessionStorageCache(reverseKey, first, DEFAULT_WEATHER_CACHE_TTL_MS);
    return first;
  }
  return null;
}

/**
 * Current weather for GPS coordinates: reverse geocode (for label) + One Call payload.
 */
export async function fetchWeatherForCoordinates(lat: number, lon: number): Promise<CityWeatherSnapshot> {
  const [weather, geoFromApi] = await Promise.all([
    fetchWeatherData(lat, lon),
    fetchReverseGeocoding(lat, lon),
  ]);
  const geo = geoFromApi ?? fallbackGeoForCoordinates(lat, lon);
  return { geo, weather };
}

/**
 * Resolves the first geocoding hit with finite coordinates, then loads weather for that point.
 */
export async function fetchCityWeather(cityName: string): Promise<CityWeatherSnapshot> {
  const geoResults = await fetchCityCoordinates(cityName);

  if (!Array.isArray(geoResults) || geoResults.length === 0) {
    throw new CityNotFoundError(`No place found for "${cityName}"`);
  }

  const geo = geoResults.find(hasFiniteCoordinates);
  if (!geo) {
    throw new CityNotFoundError(`No result with coordinates for "${cityName}"`);
  }

  const weather = await fetchWeatherData(geo.lat, geo.lon);
  return { geo, weather };
}
