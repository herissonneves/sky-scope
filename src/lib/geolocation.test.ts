import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getCachedGeolocation,
  getGeolocationPermission,
  isGeolocationSupported,
} from './geolocation.js';

const getCurrentPosition = vi.fn<Geolocation['getCurrentPosition']>();

function succeedWith(latitude: number, longitude: number, accuracy = 10) {
  getCurrentPosition.mockImplementation((onSuccess) =>
    onSuccess({ coords: { latitude, longitude, accuracy } } as GeolocationPosition),
  );
}

beforeEach(() => {
  sessionStorage.clear();
  getCurrentPosition.mockReset();
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-13T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('getCachedGeolocation', () => {
  it('resolves null when the browser has no geolocation API', async () => {
    vi.stubGlobal('navigator', {});

    await expect(getCachedGeolocation()).resolves.toBeNull();
  });

  it('resolves null when the user denies permission', async () => {
    getCurrentPosition.mockImplementation((_onSuccess, onError) =>
      onError?.({ code: 1 } as GeolocationPositionError),
    );

    await expect(getCachedGeolocation()).resolves.toBeNull();
  });

  it('returns the position and reuses it for 5 minutes', async () => {
    succeedWith(-8.05, -34.88);

    await expect(getCachedGeolocation()).resolves.toEqual({
      latitude: -8.05,
      longitude: -34.88,
      accuracy: 10,
    });
    await getCachedGeolocation();
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 5 * 60 * 1000);
    await getCachedGeolocation();
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
  });
});

describe('isGeolocationSupported', () => {
  it('is true only when the browser has the API', () => {
    expect(isGeolocationSupported()).toBe(true);
    vi.stubGlobal('navigator', {});
    expect(isGeolocationSupported()).toBe(false);
  });
});

describe('getGeolocationPermission', () => {
  function withPermissions(query: (descriptor: PermissionDescriptor) => Promise<unknown>) {
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition }, permissions: { query } });
  }

  it('reports unsupported when there is no geolocation API', async () => {
    vi.stubGlobal('navigator', {});

    await expect(getGeolocationPermission()).resolves.toBe('unsupported');
  });

  it.each(['granted', 'prompt', 'denied'] as const)(
    'reports %s from the Permissions API',
    async (state) => {
      const query = vi.fn(() => Promise.resolve({ state }));
      withPermissions(query);

      await expect(getGeolocationPermission()).resolves.toBe(state);
      expect(query).toHaveBeenCalledWith({ name: 'geolocation' });
    },
  );

  it('reports prompt when there is no Permissions API', async () => {
    await expect(getGeolocationPermission()).resolves.toBe('prompt');
  });

  it('reports prompt when the query fails', async () => {
    withPermissions(() => Promise.reject(new TypeError('not supported')));

    await expect(getGeolocationPermission()).resolves.toBe('prompt');
  });

  it('reports prompt when the query resolves to nothing', async () => {
    withPermissions(() => Promise.resolve(undefined));

    await expect(getGeolocationPermission()).resolves.toBe('prompt');
  });
});

describe('position options', () => {
  it('does not ask for high accuracy (city level is enough)', async () => {
    succeedWith(1, 2);

    await getCachedGeolocation();

    expect(getCurrentPosition.mock.calls[0]![2]).toMatchObject({ enableHighAccuracy: false });
  });
});
