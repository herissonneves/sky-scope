/**
 * Shared fetch helper for OpenWeatherMap JSON responses (through the `/api/openweather` proxy).
 * Failures are thrown as the typed errors in `../errors.js`.
 */

import {
  ClientDailyLimitError,
  DailyQuotaError,
  RateLimitedError,
  UpstreamError,
  WeatherServiceUnavailableError,
  WeatherTimeoutError,
} from '../errors.js';

/** The `code` the proxy sends with its error answers (see `api/openweather.ts`). */
async function errorCode(response: Response): Promise<string | undefined> {
  const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
  return typeof body?.code === 'string' ? body.code : undefined;
}

/** Give up on a request after this long, so the UI never stays stuck on "Buscando...". */
export const FETCH_TIMEOUT_MS = 10_000;

/**
 * `signal` cancels the request (e.g. when the user starts another search); the request then
 * rejects with the signal's `AbortError`, which callers drop. The timeout applies either way.
 */
export async function fetchOpenWeatherJson<T>(
  url: string,
  what: string,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, { signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw new WeatherTimeoutError(`${what}: timed out after ${FETCH_TIMEOUT_MS} ms`);
    }
    throw error;
  }
  if (response.status === 429) {
    // The proxy sends `code` with every 429 (see `api/openweather.ts`).
    const code = await errorCode(response);
    if (code === 'daily_quota') throw new DailyQuotaError(`${what}: daily limit reached`);
    if (code === 'client_day') {
      throw new ClientDailyLimitError(`${what}: daily limit reached for this client`);
    }
    throw new RateLimitedError(`${what}: too many requests from this client`);
  }
  if (!response.ok) {
    if ((await errorCode(response)) === 'upstream_error') {
      throw new WeatherServiceUnavailableError(`${what}: OpenWeather error (${response.status})`);
    }
    throw new UpstreamError(
      response.status,
      `${what}: ${response.status} ${response.statusText}`.trim(),
    );
  }
  return (await response.json()) as T;
}
