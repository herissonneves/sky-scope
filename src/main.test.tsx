import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./lib/geolocation.js', () => ({
  getCachedGeolocation: vi.fn(() => Promise.resolve(null)),
  getGeolocationPermission: vi.fn(() => Promise.resolve('prompt')),
  isGeolocationSupported: vi.fn(() => true),
}));

beforeEach(() => {
  vi.resetModules();
  document.body.innerHTML = '';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('main entry point', () => {
  it('mounts the app into #app', async () => {
    document.body.innerHTML = '<div id="app"></div>';

    await import('./main.js');

    expect(await screen.findByPlaceholderText('Digite o nome da cidade...')).toBeTruthy();
  });

  it('does nothing when the page has no #app element', async () => {
    await import('./main.js');

    await waitFor(() => expect(document.body.innerHTML).toBe(''));
  });
});
