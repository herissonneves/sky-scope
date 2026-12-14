/**
 * Browser geolocation with session-scoped caching. Uses the same 5-minute window as
 * `maximumAge` so repeated loads in the same tab reuse the last successful fix.
 *
 * The app only asks for the position when the user presses "Usar minha localização", or on load
 * when the browser says permission was already granted (see {@link getGeolocationPermission}).
 */

import {
  readSessionStorageCache,
  writeSessionStorageCache,
} from './cache/sessionStorageTtlCache.js';

const GEO_CACHE_KEY = 'geolocation';

/** Aligns with `maximumAge` — cache TTL matches accepted stale positions from the browser. */
const GEO_CACHE_TTL_MS = 300_000;

/** City-level precision is enough (coordinates are rounded to ~1 km anyway); high accuracy is slower and costs battery. */
const GEO_OPTIONS: PositionOptions = {
  enableHighAccuracy: false,
  timeout: 10_000,
  maximumAge: 300_000,
};

export type GeolocationPermission = PermissionState | 'unsupported';

/** True when the browser has a geolocation API at all. */
export function isGeolocationSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.geolocation);
}

/**
 * The geolocation permission, without prompting the user. Browsers without the Permissions API
 * (or that refuse the query) report `prompt`, so the app falls back to asking on a button press.
 */
export async function getGeolocationPermission(): Promise<GeolocationPermission> {
  if (!isGeolocationSupported()) return 'unsupported';
  try {
    const status = await navigator.permissions?.query({ name: 'geolocation' });
    return status?.state ?? 'prompt';
  } catch {
    return 'prompt';
  }
}

export interface CachedGeolocation {
  latitude: number;
  longitude: number;
  accuracy?: number;
}

/**
 * Returns a cached position if still valid, otherwise requests one and stores it.
 * Resolves with `null` if the API is missing, permission is denied, or positioning fails.
 */
export function getCachedGeolocation(): Promise<CachedGeolocation | null> {
  return new Promise((resolve) => {
    if (!isGeolocationSupported()) {
      resolve(null);
      return;
    }

    const cached = readSessionStorageCache<CachedGeolocation>(GEO_CACHE_KEY);
    if (cached) {
      resolve(cached);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const payload: CachedGeolocation = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        };
        writeSessionStorageCache(GEO_CACHE_KEY, payload, GEO_CACHE_TTL_MS);
        resolve(payload);
      },
      () => {
        resolve(null);
      },
      GEO_OPTIONS,
    );
  });
}
