import { describe, expect, it } from 'vitest';

import {
  buildGeocodingCacheKey,
  buildReverseGeocodingCacheKey,
  buildWeatherCacheKey,
} from './weatherApiCacheKeys.js';

describe('weatherApiCacheKeys', () => {
  it('lower-cases and URL-encodes geocoding queries', () => {
    expect(buildGeocodingCacheKey('São Paulo')).toBe('geo:s%C3%A3o%20paulo');
    expect(buildGeocodingCacheKey('RECIFE')).toBe(buildGeocodingCacheKey('recife'));
  });

  it('rounds weather coordinates to 4 decimals', () => {
    expect(buildWeatherCacheKey(-8.047562, -34.876964)).toBe('weather:-8.0476:-34.8770');
    expect(buildWeatherCacheKey(-8.04756, -34.87696)).toBe(
      buildWeatherCacheKey(-8.047562, -34.876964),
    );
  });

  it('keeps reverse geocoding and weather keys apart for the same point', () => {
    expect(buildReverseGeocodingCacheKey(1, 2)).toBe('reverse:1.0000:2.0000');
    expect(buildReverseGeocodingCacheKey(1, 2)).not.toBe(buildWeatherCacheKey(1, 2));
  });
});
