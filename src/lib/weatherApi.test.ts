import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mockGeoApi, mockWeatherApi } from '../mocks/weatherApiMocks.js';
import { jsonResponse, recifeGeo, recifeWeather } from '../test/fixtures.js';

import { CityNotFoundError, DailyQuotaError } from './errors.js';
import {
  fetchCityCoordinates,
  fetchCityCandidates,
  fetchReverseGeocoding,
  fetchWeatherData,
  fetchWeatherForCoordinates,
  fetchWeatherForPlace,
} from './weatherApi.js';

vi.mock('../mocks/weatherApiMocks.js', () => ({
  mockGeoApi: vi.fn(),
  mockWeatherApi: vi.fn(),
}));

const fetchMock = vi.fn<typeof fetch>();

/** The URL a `fetch` call asked for (the client only passes strings, but `fetch` accepts more). */
function requestUrl(input: RequestInfo | URL): URL {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return new URL(href, 'https://sky-scope.test');
}

function endpointOf(input: RequestInfo | URL): string {
  return requestUrl(input).searchParams.get('endpoint') ?? '';
}

function calledEndpoints(): string[] {
  return fetchMock.mock.calls.map(([input]) => endpointOf(input));
}

beforeEach(() => {
  sessionStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('VITE_USE_MOCK_API', 'false');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-13T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('fetchCityCoordinates', () => {
  it('returns [] for a blank query without calling the network', async () => {
    await expect(fetchCityCoordinates('   ')).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('queries the proxy with the normalised name and a limit of 5', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([recifeGeo]));

    await expect(fetchCityCoordinates('  Recife ')).resolves.toEqual([recifeGeo]);

    const url = requestUrl(fetchMock.mock.calls[0]![0]);
    expect(url.searchParams.get('q')).toBe('recife');
    expect(url.searchParams.get('limit')).toBe('5');
  });

  it('serves repeated searches from the session cache, ignoring case', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([recifeGeo]));

    await fetchCityCoordinates('Recife');
    await expect(fetchCityCoordinates('RECIFE')).resolves.toEqual([recifeGeo]);
    await expect(fetchCityCoordinates(' recife ')).resolves.toEqual([recifeGeo]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('calls the network again after the 10-minute cache expires', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse([recifeGeo])));

    await fetchCityCoordinates('Recife');
    vi.setSystemTime(Date.now() + 10 * 60 * 1000);
    await fetchCityCoordinates('Recife');

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not cache failed requests', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({}, { status: 500, statusText: 'Internal Server Error' }))
      .mockResolvedValueOnce(jsonResponse([recifeGeo]));

    await expect(fetchCityCoordinates('Recife')).rejects.toThrow('Geocoding: 500');
    await expect(fetchCityCoordinates('Recife')).resolves.toEqual([recifeGeo]);
  });

  it('uses the mock API in mock mode', async () => {
    vi.stubEnv('VITE_USE_MOCK_API', 'true');
    vi.mocked(mockGeoApi).mockResolvedValueOnce([recifeGeo]);

    await expect(fetchCityCoordinates(' Recife ')).resolves.toEqual([recifeGeo]);
    expect(mockGeoApi).toHaveBeenCalledWith('Recife');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('fetchWeatherData', () => {
  it('fetches One Call data and caches it by rounded coordinates', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(recifeWeather));

    await expect(fetchWeatherData(-8.047562, -34.876964)).resolves.toEqual(recifeWeather);
    await expect(fetchWeatherData(-8.04756, -34.87696)).resolves.toEqual(recifeWeather);

    expect(calledEndpoints()).toEqual(['data/3.0/onecall']);
  });

  it('surfaces the daily limit from the proxy as DailyQuotaError', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { message: 'Daily API call limit reached', code: 'daily_quota' },
        { status: 429 },
      ),
    );

    await expect(fetchWeatherData(1, 2)).rejects.toBeInstanceOf(DailyQuotaError);
  });

  it('does not cache mock data', async () => {
    vi.stubEnv('VITE_USE_MOCK_API', 'true');
    vi.mocked(mockWeatherApi).mockResolvedValue(recifeWeather);

    await fetchWeatherData(1, 2);
    await fetchWeatherData(1, 2);

    expect(mockWeatherApi).toHaveBeenCalledTimes(2);
    expect(sessionStorage.length).toBe(0);
  });
});

describe('fetchReverseGeocoding', () => {
  it('returns and caches the first result', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([recifeGeo, { ...recifeGeo, name: 'Olinda' }]));

    await expect(fetchReverseGeocoding(-8.05, -34.88)).resolves.toEqual(recifeGeo);
    await expect(fetchReverseGeocoding(-8.05, -34.88)).resolves.toEqual(recifeGeo);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(calledEndpoints()).toEqual(['geo/1.0/reverse']);
  });

  it.each([
    ['an empty list', []],
    ['a result without coordinates', [{ ...recifeGeo, lat: Number.NaN }]],
  ])('returns null for %s and does not cache it', async (_label, body) => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(body)));

    await expect(fetchReverseGeocoding(1, 2)).resolves.toBeNull();
    await fetchReverseGeocoding(1, 2);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns a generic label in mock mode', async () => {
    vi.stubEnv('VITE_USE_MOCK_API', 'true');

    await expect(fetchReverseGeocoding(1, 2)).resolves.toEqual({
      name: 'Localização atual',
      lat: 1,
      lon: 2,
      country: '',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('fetchWeatherForCoordinates', () => {
  function respondByEndpoint(reverse: unknown) {
    fetchMock.mockImplementation((input) =>
      Promise.resolve(
        jsonResponse(endpointOf(input) === 'geo/1.0/reverse' ? reverse : recifeWeather),
      ),
    );
  }

  it('combines the place name and the weather', async () => {
    respondByEndpoint([recifeGeo]);

    await expect(fetchWeatherForCoordinates(-8.05, -34.88)).resolves.toEqual({
      geo: recifeGeo,
      weather: recifeWeather,
    });
  });

  it('falls back to a generic label when reverse geocoding finds nothing', async () => {
    respondByEndpoint([]);

    const { geo } = await fetchWeatherForCoordinates(-8.05, -34.88);

    expect(geo).toEqual({ name: 'Localização atual', lat: -8.05, lon: -34.88, country: '' });
  });

  it.each([
    ['answers an HTTP error', () => jsonResponse({}, { status: 503 })],
    ['hits the per-client limit', () => jsonResponse({ code: 'ip_limit' }, { status: 429 })],
  ])('still shows the weather when reverse geocoding %s', async (_, reverse) => {
    fetchMock.mockImplementation((input) =>
      Promise.resolve(
        endpointOf(input) === 'geo/1.0/reverse' ? reverse() : jsonResponse(recifeWeather),
      ),
    );

    await expect(fetchWeatherForCoordinates(-8.05, -34.88)).resolves.toEqual({
      geo: { name: 'Localização atual', lat: -8.05, lon: -34.88, country: '' },
      weather: recifeWeather,
    });
  });

  it('fails when the weather itself fails, even if the place name loads', async () => {
    fetchMock.mockImplementation((input) =>
      Promise.resolve(
        endpointOf(input) === 'geo/1.0/reverse'
          ? jsonResponse([recifeGeo])
          : jsonResponse(
              { message: 'Daily API call limit reached', code: 'daily_quota' },
              { status: 429 },
            ),
      ),
    );

    await expect(fetchWeatherForCoordinates(-8.05, -34.88)).rejects.toBeInstanceOf(DailyQuotaError);
  });
});

describe('fetchCityCandidates', () => {
  const santaMariaRS = {
    name: 'Santa Maria',
    lat: -29.68,
    lon: -53.8,
    country: 'BR',
    state: 'Rio Grande do Sul',
  };
  const santaMariaDF = { ...santaMariaRS, lat: -16.0, lon: -48.0, state: 'Distrito Federal' };

  it('returns every distinct place with coordinates', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([santaMariaRS, santaMariaDF]));

    await expect(fetchCityCandidates('Santa Maria')).resolves.toEqual([santaMariaRS, santaMariaDF]);
  });

  it('drops repeats with the same label and results without coordinates', async () => {
    const repeat = { ...santaMariaRS, lat: -29.69 };
    const broken = { ...santaMariaDF, lat: Number.NaN };
    fetchMock.mockResolvedValueOnce(jsonResponse([santaMariaRS, repeat, broken]));

    await expect(fetchCityCandidates('Santa Maria')).resolves.toEqual([santaMariaRS]);
  });

  it('throws CityNotFoundError when no city matches', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([]));

    await expect(fetchCityCandidates('Atlantis')).rejects.toBeInstanceOf(CityNotFoundError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('throws CityNotFoundError when no result has coordinates', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse([{ ...recifeGeo, lon: Number.NaN }]));

    await expect(fetchCityCandidates('Recife')).rejects.toBeInstanceOf(CityNotFoundError);
  });

  it('throws CityNotFoundError when the API answers something that is not a list', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ cod: 200 }));

    await expect(fetchCityCandidates('Recife')).rejects.toBeInstanceOf(CityNotFoundError);
  });
});

describe('fetchWeatherForPlace', () => {
  it('loads the weather for the chosen place', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(recifeWeather));

    await expect(fetchWeatherForPlace(recifeGeo)).resolves.toEqual({
      geo: recifeGeo,
      weather: recifeWeather,
    });

    const weatherUrl = requestUrl(fetchMock.mock.calls[0]![0]);
    expect(weatherUrl.searchParams.get('lat')).toBe('-8.05');
    expect(weatherUrl.searchParams.get('lon')).toBe('-34.88');
  });
});

describe('cancelling', () => {
  /** Answers like the proxy, and rejects with the signal's reason once the caller aborts. */
  function respondUntilAborted() {
    fetchMock.mockImplementation((input, init) => {
      const signal = init!.signal!;
      if (signal.aborted) return Promise.reject(signal.reason as Error);
      return Promise.resolve(
        jsonResponse(endpointOf(input) === 'data/3.0/onecall' ? recifeWeather : [recifeGeo]),
      );
    });
  }

  it.each([
    ['fetchCityCandidates', (signal: AbortSignal) => fetchCityCandidates('Recife', signal)],
    ['fetchWeatherForPlace', (signal: AbortSignal) => fetchWeatherForPlace(recifeGeo, signal)],
    [
      'fetchWeatherForCoordinates',
      (signal: AbortSignal) => fetchWeatherForCoordinates(-8.05, -34.88, signal),
    ],
  ])('%s passes the signal to every request', async (_, call) => {
    respondUntilAborted();
    const controller = new AbortController();
    controller.abort();

    const error = await call(controller.signal).catch((e: unknown) => e);

    expect((error as DOMException).name).toBe('AbortError');
    expect(fetchMock).toHaveBeenCalled();
    for (const [, init] of fetchMock.mock.calls) expect(init!.signal!.aborted).toBe(true);
  });
});
