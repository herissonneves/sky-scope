import type { GeoLocationResult, WeatherData } from '../lib/types.js';

export const recifeGeo: GeoLocationResult = {
  name: 'Recife',
  local_names: { pt: 'Recife', en: 'Recife' },
  lat: -8.0476,
  lon: -34.877,
  country: 'BR',
  state: 'Pernambuco',
};

/** One Call payload in standard units: 303.15 K = 30 °C, 5 m/s = 18 km/h. */
export const recifeWeather: WeatherData = {
  lat: -8.0476,
  lon: -34.877,
  timezone: 'America/Recife',
  timezone_offset: -10800,
  current: {
    dt: 1_765_630_800,
    temp: 303.15,
    feels_like: 306.15,
    pressure: 1012,
    humidity: 70,
    dew_point: 297,
    uvi: 9,
    clouds: 20,
    visibility: 10_000,
    wind_speed: 5,
    wind_deg: 120,
    weather: [{ id: 801, main: 'Clouds', description: 'few clouds', icon: '02d' }],
  },
};

export function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
}
