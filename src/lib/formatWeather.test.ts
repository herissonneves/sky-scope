import { describe, expect, it } from 'vitest';

import { recifeGeo, recifeWeather } from '../test/fixtures.js';

import { formatLocation, formatWeather } from './formatWeather.js';
import type { WeatherCurrent } from './types.js';

function withCurrent(changes: Partial<Record<keyof WeatherCurrent, unknown>>) {
  return { ...recifeWeather, current: { ...recifeWeather.current, ...changes } as WeatherCurrent };
}

describe('formatLocation', () => {
  it('joins the Portuguese name, state and country', () => {
    expect(formatLocation(recifeGeo)).toBe('Recife, Pernambuco, BR');
  });

  it('prefers the Portuguese name and skips missing parts', () => {
    expect(
      formatLocation({
        name: 'Lisbon',
        local_names: { pt: 'Lisboa' },
        lat: 0,
        lon: 0,
        country: 'PT',
      }),
    ).toBe('Lisboa, PT');
    expect(formatLocation({ name: 'Localização atual', lat: 0, lon: 0, country: '' })).toBe(
      'Localização atual',
    );
  });
});

describe('formatWeather', () => {
  it('rounds metric readings and converts wind from m/s to km/h', () => {
    expect(formatWeather(recifeGeo, recifeWeather)).toEqual({
      location: 'Recife, Pernambuco, BR',
      temperature: '30°C',
      feelsLike: '33°C',
      humidity: '70%',
      wind: '18 km/h',
      description: 'Algumas nuvens',
      summary:
        'Recife, Pernambuco, BR: Algumas nuvens, 30°C, sensação 33°C, umidade 70%, vento 18 km/h.',
    });
  });

  it('shows N/A for missing readings and leaves out a missing description', () => {
    const view = formatWeather(
      recifeGeo,
      withCurrent({ feels_like: undefined, humidity: null, wind_speed: Number.NaN, weather: [] }),
    );

    expect(view).toMatchObject({
      feelsLike: 'N/A',
      humidity: 'N/A',
      wind: 'N/A',
      description: '',
      summary: 'Recife, Pernambuco, BR: 30°C, sensação N/A, umidade N/A, vento N/A.',
    });
  });

  it('handles a payload without a weather list', () => {
    expect(formatWeather(recifeGeo, withCurrent({ weather: undefined }))?.description).toBe('');
  });

  it('returns null without a current temperature', () => {
    expect(formatWeather(recifeGeo, withCurrent({ temp: undefined }))).toBeNull();
    expect(
      formatWeather(recifeGeo, {
        ...recifeWeather,
        current: undefined as unknown as WeatherCurrent,
      }),
    ).toBeNull();
  });
});
