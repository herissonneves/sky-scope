/**
 * Typed errors thrown by the weather client. The UI decides what to tell the user from the
 * error's class (see `src/hooks/weatherMessages.ts`); messages here are for logs and debugging.
 */

export class WeatherError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** Geocoding returned nothing usable for the query. */
export class CityNotFoundError extends WeatherError {}

/** The proxy's daily One Call cap is used up (429 with `code: "daily_quota"`). */
export class DailyQuotaError extends WeatherError {}

/** This client used up its own daily allowance on the proxy (429 with `code: "client_day"`). */
export class ClientDailyLimitError extends WeatherError {}

/** This client hit the proxy's per-minute limit (any other 429). */
export class RateLimitedError extends WeatherError {}

/** The request took longer than the client timeout. */
export class WeatherTimeoutError extends WeatherError {}

/**
 * OpenWeather failed or could not be reached (the proxy answers 502 with
 * `code: "upstream_error"`; the real status stays in the server log).
 */
export class WeatherServiceUnavailableError extends WeatherError {}

/** The proxy answered with any other HTTP error. */
export class UpstreamError extends WeatherError {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
