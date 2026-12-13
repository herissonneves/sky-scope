import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  mockGeoApi,
  mockGeoData,
  mockWeatherApi,
  mockWeatherData,
  simulateApiDelay,
} from './weatherApiMocks.js';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Runs a mock call to completion by flushing its simulated latency. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return promise;
}

describe('simulateApiDelay', () => {
  it('waits 500 ms by default', async () => {
    const done = vi.fn();
    void simulateApiDelay().then(done);

    await vi.advanceTimersByTimeAsync(499);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalled();
  });
});

describe('mockGeoApi', () => {
  it('waits about 300 ms like a real request', async () => {
    const done = vi.fn();
    void mockGeoApi('Recife').then(done);

    await vi.advanceTimersByTimeAsync(299);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalled();
  });

  it('matches the city name ignoring case and surrounding spaces', async () => {
    const result = await settle(mockGeoApi('  SÃO PAULO '));

    expect(result.map((city) => city.name)).toEqual(['São Paulo']);
  });

  it('matches partial names', async () => {
    const result = await settle(mockGeoApi('rio'));

    expect(result.map((city) => city.name)).toEqual(['Rio de Janeiro']);
  });

  it('matches accented names', async () => {
    const result = await settle(mockGeoApi('brasília'));

    expect(result.map((city) => city.name)).toEqual(['Brasília']);
  });

  it('only searches the Portuguese and English local names', async () => {
    // "Río de Janeiro" exists only under `local_names.es`.
    await expect(settle(mockGeoApi('Río de'))).resolves.toEqual([]);
  });

  it('returns [] when nothing matches', async () => {
    await expect(settle(mockGeoApi('Atlantis'))).resolves.toEqual([]);
  });

  it('returns a copy, so callers cannot change the fixtures', async () => {
    const result = await settle(mockGeoApi('a'));

    expect(result).not.toBe(mockGeoData);
    expect(result.length).toBe(mockGeoData.length);
  });
});

describe('mockWeatherApi', () => {
  it('uses the requested coordinates', async () => {
    const result = await settle(mockWeatherApi(-8.05, -34.88));

    expect(result.lat).toBe(-8.05);
    expect(result.lon).toBe(-34.88);
    expect(result.timezone).toBe(mockWeatherData.timezone);
  });

  it('varies the readings within fixed bounds around the fixture', async () => {
    const base = mockWeatherData.current;

    for (const random of [0, 0.5, 0.9999]) {
      vi.spyOn(Math, 'random').mockReturnValue(random);
      const { current } = await settle(mockWeatherApi(0, 0));

      expect(current.temp).toBeGreaterThanOrEqual(base.temp - 5);
      expect(current.temp).toBeLessThan(base.temp + 5);
      expect(current.feels_like).toBeGreaterThanOrEqual(base.feels_like - 5);
      expect(current.feels_like).toBeLessThan(base.feels_like + 5);
      expect(Number.isInteger(current.humidity)).toBe(true);
      expect(Math.abs(current.humidity - base.humidity)).toBeLessThanOrEqual(10);
      expect(Math.abs(current.wind_speed - base.wind_speed)).toBeLessThanOrEqual(1);
      expect(current.weather).toEqual(base.weather);
    }
  });

  it('returns the fixture values when the random offset is zero', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);

    const { current } = await settle(mockWeatherApi(0, 0));

    expect(current.temp).toBeCloseTo(mockWeatherData.current.temp);
    expect(current.humidity).toBe(mockWeatherData.current.humidity);
    expect(current.wind_speed).toBeCloseTo(mockWeatherData.current.wind_speed);
  });
});
