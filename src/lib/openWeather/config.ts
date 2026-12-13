/**
 * OpenWeatherMap client configuration from Vite env.
 * The API key is not configured here: it lives on the server (see `api/openweather.ts`).
 */

/** When true, network calls are replaced by mock implementations under `src/mocks/`. */
export function isOpenWeatherMockMode(): boolean {
  return import.meta.env.VITE_USE_MOCK_API === 'true';
}
