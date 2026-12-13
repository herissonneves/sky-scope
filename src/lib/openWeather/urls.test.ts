import { describe, expect, it } from 'vitest';

import { buildGeocodingDirectUrl, buildOneCallUrl, buildReverseGeocodingUrl } from './urls.js';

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
      q: 'São Paulo & Co',
      limit: '5',
    });
  });

  it('builds a reverse geocoding URL', () => {
    expect(parse(buildReverseGeocodingUrl(-8.05, -34.88, 1)).params).toEqual({
      endpoint: 'geo/1.0/reverse',
      lat: '-8.05',
      lon: '-34.88',
      limit: '1',
    });
  });

  it('builds a One Call URL that only asks for current conditions', () => {
    expect(parse(buildOneCallUrl(-8.05, -34.88)).params).toEqual({
      endpoint: 'data/3.0/onecall',
      lat: '-8.05',
      lon: '-34.88',
      exclude: 'minutely,hourly,daily,alerts',
    });
  });
});
