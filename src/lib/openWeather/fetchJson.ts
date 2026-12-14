/**
 * Shared fetch helper for OpenWeatherMap JSON responses (through the `/api/openweather` proxy).
 * Failures are thrown as the typed errors in `../errors.js`.
 */

import {
  ClientDailyLimitError,
  DailyQuotaError,
  RateLimitedError,
  UpstreamError,
  WeatherTimeoutError,
} from '../errors.js';

/** Give up on a request after this long, so the UI never stays stuck on "Buscando...". */
export const FETCH_TIMEOUT_MS = 10_000;

export async function fetchOpenWeatherJson<T>(url: string, what: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw new WeatherTimeoutError(`${what}: timed out after ${FETCH_TIMEOUT_MS} ms`);
    }
    throw error;
  }
  if (response.status === 429) {
    // The proxy sends `code` with every 429 (see `api/openweather.ts`).
    const body = (await response.json().catch(() => null)) as { code?: string } | null;
    if (body?.code === 'daily_quota') throw new DailyQuotaError(`${what}: daily limit reached`);
    if (body?.code === 'client_day') {
      throw new ClientDailyLimitError(`${what}: daily limit reached for this client`);
    }
    throw new RateLimitedError(`${what}: too many requests from this client`);
  }
  if (!response.ok) {
    throw new UpstreamError(
      response.status,
      `${what}: ${response.status} ${response.statusText}`.trim(),
    );
  }
  return (await response.json()) as T;
}
