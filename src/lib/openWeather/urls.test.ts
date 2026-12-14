import { describe, expect, it } from 'vitest';

import {
  buildGeocodingDirectUrl,
  buildOneCallUrl,
  buildReverseGeocodingUrl,
  formatCoordinate,
  normalizeCityQuery,
} from './urls.js';

function parse(url: string) {
  const parsed = new URL(url, 'https://sky-scope.test');
  return { path: parsed.pathname, params: Object.fromEntries(parsed.searchParams) };
}

describe('OpenWeather proxy URLs', () => {
  it('never put the API key in the browser URL', () => {
    for (const url of [
      buildGeocodingDirectUrl('Recife', 5),
      buildReverseGeocodingUrl(1, 2, 1),
      buildOneCallUrl(1, 2),
    ]) {
      expect(parse(url).path).toBe('/api/openweather');
      expect(parse(url).params).not.toHaveProperty('appid');
    }
  });

  it('builds a direct geocoding URL with an encoded query', () => {
    const url = buildGeocodingDirectUrl('São Paulo & Co', 5);

    expect(parse(url).params).toEqual({
      endpoint: 'geo/1.0/direct',
      q: 'são paulo & co',
      limit: '5',
    });
  });

  it('normalises the city name so every spelling shares one cache entry', () => {
    for (const spelling of ['Recife', ' recife ', 'RECIFE']) {
      expect(parse(buildGeocodingDirectUrl(spelling, 5)).params.q).toBe('recife');
    }
    expect(normalizeCityQuery('  Sa\u0303o \t  PAULO ')).toBe('são paulo');
  });

  it('builds a reverse geocoding URL', () => {
    expect(parse(buildReverseGeocodingUrl(-8.05, -34.88, 1)).params).toEqual({
      endpoint: 'geo/1.0/reverse',
      lat: '-8.05',
      lon: '-34.88',
      limit: '1',
    });
  });

  it('builds a One Call URL (the proxy adds `exclude`)', () => {
    expect(parse(buildOneCallUrl(-8.05, -34.88)).params).toEqual({
      endpoint: 'data/3.0/onecall',
      lat: '-8.05',
      lon: '-34.88',
    });
  });

  it('rounds coordinates to 2 decimals so the exact position never leaves the browser', () => {
    expect(parse(buildOneCallUrl(-8.047562, -34.876964)).params).toMatchObject({
      lat: '-8.05',
      lon: '-34.88',
    });
    expect(parse(buildReverseGeocodingUrl(-0.001, 10, 1)).params).toMatchObject({
      lat: '0',
      lon: '10',
    });
  });
});

describe('formatCoordinate', () => {
  it('keeps at most 2 decimals and drops trailing zeros', () => {
    expect(formatCoordinate(1.005)).toBe('1');
    expect(formatCoordinate(1.234)).toBe('1.23');
    expect(formatCoordinate(-0.004)).toBe('0');
  });
});
