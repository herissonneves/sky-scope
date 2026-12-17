import { beforeEach, describe, expect, it, vi } from 'vitest';

import { jsonResponse } from '../../test/fixtures.js';
import {
  ClientDailyLimitError,
  DailyQuotaError,
  RateLimitedError,
  UpstreamError,
  WeatherServiceUnavailableError,
  WeatherTimeoutError,
} from '../errors.js';

import { fetchOpenWeatherJson } from './fetchJson.js';

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});

describe('fetchOpenWeatherJson', () => {
  it('returns the parsed JSON body', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }));

    await expect(fetchOpenWeatherJson('/api/x', 'Test')).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith('/api/x', {
      signal: expect.any(AbortSignal) as AbortSignal,
    });
  });

  it('throws DailyQuotaError when the proxy answers 429 for the daily cap', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { message: 'Daily API call limit reached', code: 'daily_quota' },
        { status: 429 },
      ),
    );

    await expect(fetchOpenWeatherJson('/api/x', 'Test')).rejects.toBeInstanceOf(DailyQuotaError);
  });

  it('throws RateLimitedError when the proxy answers 429 for the per-minute limit', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { message: 'Too many requests from this client', code: 'client_minute' },
        { status: 429 },
      ),
    );

    await expect(fetchOpenWeatherJson('/api/x', 'Test')).rejects.toBeInstanceOf(RateLimitedError);
  });

  it('throws ClientDailyLimitError when this client used up its day', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { message: 'Daily limit reached for this client', code: 'client_day' },
        { status: 429 },
      ),
    );

    await expect(fetchOpenWeatherJson('/api/x', 'Test')).rejects.toBeInstanceOf(
      ClientDailyLimitError,
    );
  });

  it('goes by the code, not by the message text', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ message: 'Daily API call limit reached' }, { status: 429 }),
    );
    await expect(fetchOpenWeatherJson('/api/x', 'Test')).rejects.toBeInstanceOf(RateLimitedError);
  });

  it('treats a 429 without a JSON body as a per-client limit', async () => {
    fetchMock.mockResolvedValueOnce(new Response('busy', { status: 429 }));

    await expect(fetchOpenWeatherJson('/api/x', 'Test')).rejects.toBeInstanceOf(RateLimitedError);
  });

  it('throws WeatherTimeoutError on timeout', async () => {
    fetchMock.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));

    await expect(fetchOpenWeatherJson('/api/x', 'Test')).rejects.toBeInstanceOf(
      WeatherTimeoutError,
    );
  });

  it('cancels the request when the caller aborts, keeping the timeout', async () => {
    const controller = new AbortController();
    fetchMock.mockImplementationOnce(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error));
        }),
    );

    const request = fetchOpenWeatherJson('/api/x', 'Test', controller.signal);
    const signal = fetchMock.mock.calls[0]![1]!.signal!;
    expect(signal).not.toBe(controller.signal);
    expect(signal.aborted).toBe(false);
    controller.abort();

    const error = await request.catch((e: unknown) => e);
    expect(signal.aborted).toBe(true);
    expect((error as DOMException).name).toBe('AbortError');
  });

  it('still reports a timeout as WeatherTimeoutError when the caller passes a signal', async () => {
    fetchMock.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));

    await expect(
      fetchOpenWeatherJson('/api/x', 'Test', new AbortController().signal),
    ).rejects.toBeInstanceOf(WeatherTimeoutError);
  });

  it('rethrows other network errors as they are', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(fetchOpenWeatherJson('/api/x', 'Test')).rejects.toThrow(TypeError);
  });

  it('throws WeatherServiceUnavailableError when the proxy reports an OpenWeather error', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ message: 'OpenWeather error', code: 'upstream_error' }, { status: 502 }),
    );

    const error = await fetchOpenWeatherJson('/api/x', 'One Call').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(WeatherServiceUnavailableError);
    expect((error as Error).message).toBe('One Call: OpenWeather error (502)');
  });

  it('throws UpstreamError with the status for other HTTP errors', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({}, { status: 503, statusText: 'Service Unavailable' }),
    );

    const error = await fetchOpenWeatherJson('/api/x', 'One Call').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UpstreamError);
    expect((error as UpstreamError).status).toBe(503);
    expect((error as UpstreamError).message).toBe('One Call: 503 Service Unavailable');
    expect((error as UpstreamError).name).toBe('UpstreamError');
  });
});
