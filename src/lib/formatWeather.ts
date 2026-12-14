/**
 * Turns a geocoding result and a One Call payload into the strings the page shows.
 * One Call is requested with `units=metric&lang=pt_br` (the proxy sets both), so temperatures
 * are already °C, wind is m/s and the condition description is in Portuguese.
 */

import type { GeoLocationResult, WeatherData } from './types.js';

export interface WeatherView {
  /** "Recife, Pernambuco, BR" (Portuguese name when the API has one). */
  location: string;
  temperature: string;
  feelsLike: string;
  humidity: string;
  wind: string;
  /** Condition, e.g. "Céu limpo"; empty when the API sends none. */
  description: string;
  /** One sentence read by screen readers once the weather loads. */
  summary: string;
}

const NOT_AVAILABLE = 'N/A';

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function capitalise(text: string): string {
  return text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1);
}

export function formatLocation(geo: GeoLocationResult): string {
  return [geo.local_names?.pt || geo.name, geo.state, geo.country].filter(Boolean).join(', ');
}

/** Returns `null` when the payload has no current temperature to show. */
export function formatWeather(geo: GeoLocationResult, data: WeatherData): WeatherView | null {
  const current = data.current;
  if (!current || !isNumber(current.temp)) return null;

  const location = formatLocation(geo);
  const temperature = `${Math.round(current.temp)}°C`;
  const feelsLike = isNumber(current.feels_like)
    ? `${Math.round(current.feels_like)}°C`
    : NOT_AVAILABLE;
  const humidity = isNumber(current.humidity) ? `${current.humidity}%` : NOT_AVAILABLE;
  const wind = isNumber(current.wind_speed)
    ? `${Math.round(current.wind_speed * 3.6)} km/h`
    : NOT_AVAILABLE;
  const description = capitalise(current.weather?.[0]?.description ?? '');

  const condition = description ? `${description}, ` : '';
  return {
    location,
    temperature,
    feelsLike,
    humidity,
    wind,
    description,
    summary: `${location}: ${condition}${temperature}, sensação ${feelsLike}, umidade ${humidity}, vento ${wind}.`,
  };
}
