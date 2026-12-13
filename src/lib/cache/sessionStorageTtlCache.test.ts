import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_WEATHER_CACHE_TTL_MS,
  readSessionStorageCache,
  writeSessionStorageCache,
} from './sessionStorageTtlCache.js';

const PREFIX = 'sky-scope:cache:v2:';

beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-13T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('sessionStorageTtlCache', () => {
  it('uses a 10-minute default TTL', () => {
    expect(DEFAULT_WEATHER_CACHE_TTL_MS).toBe(600_000);
  });

  it('returns null for a missing key', () => {
    expect(readSessionStorageCache('missing')).toBeNull();
  });

  it('round-trips a value under a namespaced key', () => {
    writeSessionStorageCache('geo:recife', [{ name: 'Recife' }], 1000);

    expect(readSessionStorageCache('geo:recife')).toEqual([{ name: 'Recife' }]);
    expect(sessionStorage.getItem(`${PREFIX}geo:recife`)).not.toBeNull();
  });

  it('serves the value until just before it expires', () => {
    writeSessionStorageCache('k', 'v', 1000);

    vi.advanceTimersByTime(999);
    expect(readSessionStorageCache('k')).toBe('v');
  });

  it('drops the entry once the TTL has passed', () => {
    writeSessionStorageCache('k', 'v', 1000);

    vi.setSystemTime(Date.now() + 1000);

    expect(readSessionStorageCache('k')).toBeNull();
    expect(sessionStorage.getItem(`${PREFIX}k`)).toBeNull();
  });

  it.each([0, -1])('does not store anything with a TTL of %i', (ttl) => {
    writeSessionStorageCache('k', 'v', ttl);

    expect(sessionStorage.length).toBe(0);
  });

  it('removes entries that are not valid JSON', () => {
    sessionStorage.setItem(`${PREFIX}k`, '{not json');

    expect(readSessionStorageCache('k')).toBeNull();
    expect(sessionStorage.getItem(`${PREFIX}k`)).toBeNull();
  });

  it.each([
    ['null', 'null'],
    ['a missing expiry', JSON.stringify({ payload: 1 })],
    ['a non-numeric expiry', JSON.stringify({ expiresAt: 'soon', payload: 1 })],
  ])('removes entries with %s', (_label, raw) => {
    sessionStorage.setItem(`${PREFIX}k`, raw);

    expect(readSessionStorageCache('k')).toBeNull();
    expect(sessionStorage.getItem(`${PREFIX}k`)).toBeNull();
  });

  it('treats storage errors as a cache miss', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });

    expect(readSessionStorageCache('k')).toBeNull();
  });

  it('ignores write failures such as a full quota', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    expect(() => writeSessionStorageCache('k', 'v', 1000)).not.toThrow();
  });

  it('is a no-op where sessionStorage does not exist (e.g. server-side)', () => {
    vi.stubGlobal('sessionStorage', undefined);

    expect(() => writeSessionStorageCache('k', 'v', 1000)).not.toThrow();
    expect(readSessionStorageCache('k')).toBeNull();
  });
});
