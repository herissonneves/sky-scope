import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getCachedGeolocation } from './geolocation.js';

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
