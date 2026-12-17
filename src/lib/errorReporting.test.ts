import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  installGlobalErrorReporting,
  MAX_REPORTS_PER_PAGE,
  reportError,
  resetErrorReporting,
} from './errorReporting.js';

const sendBeacon = vi.fn<(url: string, data?: BodyInit | null) => boolean>();
const fetchMock = vi.fn<typeof fetch>();

async function beaconBody(call = 0): Promise<Record<string, unknown>> {
  const blob = sendBeacon.mock.calls[call]![1] as Blob;
  return JSON.parse(await blob.text()) as Record<string, unknown>;
}

beforeEach(() => {
  resetErrorReporting();
  sendBeacon.mockReset().mockReturnValue(true);
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
  Object.defineProperty(navigator, 'sendBeacon', { value: sendBeacon, configurable: true });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  Object.defineProperty(navigator, 'sendBeacon', { value: undefined, configurable: true });
});

describe('reportError', () => {
  it('sends an Error with its name, message, stack and the page path', async () => {
    const error = new TypeError('boom');

    reportError(error, 'boundary', { componentStack: 'in App' });

    expect(sendBeacon.mock.calls[0]![0]).toBe('/api/client-error');
    expect(await beaconBody()).toEqual({
      source: 'boundary',
      message: 'TypeError: boom',
      stack: error.stack,
      componentStack: 'in App',
      url: '/',
    });
  });

  it('sends the build release when there is one', async () => {
    vi.stubEnv('VITE_RELEASE', 'a1b2c3d');

    reportError(new Error('x'), 'error');

    expect(await beaconBody()).toMatchObject({ release: 'a1b2c3d' });
  });

  it('leaves out a missing component stack', async () => {
    reportError(new Error('x'), 'boundary', { componentStack: null });

    expect(await beaconBody()).not.toHaveProperty('componentStack');
  });

  it.each([
    ['a string', 'falhou', 'falhou'],
    ['an object', { code: 1 }, '{"code":1}'],
    ['undefined', undefined, 'undefined'],
  ])('describes %s', async (_, value, message) => {
    reportError(value, 'unhandledrejection');

    expect((await beaconBody()).message).toBe(message);
  });

  it('falls back to fetch with keepalive when sendBeacon is missing', () => {
    Object.defineProperty(navigator, 'sendBeacon', { value: undefined, configurable: true });

    reportError(new Error('x'), 'error');

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/client-error',
      expect.objectContaining({ method: 'POST', keepalive: true }),
    );
  });

  it('falls back to fetch when the beacon is refused, and ignores fetch failures', async () => {
    sendBeacon.mockReturnValue(false);
    fetchMock.mockRejectedValue(new TypeError('offline'));

    expect(() => reportError(new Error('x'), 'error')).not.toThrow();
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never throws, even when building the report fails', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    expect(() => reportError(circular, 'error')).not.toThrow();
  });

  it(`sends at most ${MAX_REPORTS_PER_PAGE} reports per page`, () => {
    for (let i = 0; i < MAX_REPORTS_PER_PAGE + 3; i++) reportError(new Error(String(i)), 'error');

    expect(sendBeacon).toHaveBeenCalledTimes(MAX_REPORTS_PER_PAGE);
  });
});

describe('installGlobalErrorReporting', () => {
  it('reports uncaught errors and unhandled rejections until removed', async () => {
    const remove = installGlobalErrorReporting(window);

    window.dispatchEvent(new ErrorEvent('error', { error: new Error('uncaught') }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    const rejection = new Event('unhandledrejection') as PromiseRejectionEvent;
    Object.defineProperty(rejection, 'reason', { value: 'rejected' });
    window.dispatchEvent(rejection);

    expect((await beaconBody(0)).message).toBe('Error: uncaught');
    expect(await beaconBody(1)).toMatchObject({ source: 'error', message: 'Script error.' });
    expect(await beaconBody(2)).toMatchObject({
      source: 'unhandledrejection',
      message: 'rejected',
    });

    remove();
    // Vitest reports window errors that no listener of the test handles.
    const handled = (): void => undefined;
    window.addEventListener('error', handled);
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('after') }));
    window.removeEventListener('error', handled);
    expect(sendBeacon).toHaveBeenCalledTimes(3);
  });

  it('defaults to the global window', () => {
    const add = vi.spyOn(window, 'addEventListener');

    installGlobalErrorReporting()();

    expect(add).toHaveBeenCalledWith('error', expect.any(Function));
  });
});
