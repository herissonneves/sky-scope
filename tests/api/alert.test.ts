// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ALERT_COOLDOWN_MS, resetAlerts, sendAlert } from '../../api/_lib/alert';

const WEBHOOK = 'https://hooks.example.com/alert';
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  resetAlerts();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('ALERT_WEBHOOK_URL', WEBHOOK);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-14T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('sendAlert', () => {
  it('posts the text for Discord and Slack, without mentions, with a timeout', async () => {
    await sendAlert('quota_warning', 'Cota em 80%');

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(WEBHOOK);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init?.body))).toEqual({
      content: '[SkyScope] Cota em 80%',
      text: '[SkyScope] Cota em 80%',
      allowed_mentions: { parse: [] },
    });
    expect(console.warn).toHaveBeenCalledWith(
      JSON.stringify({ event: 'alert', kind: 'quota_warning', text: 'Cota em 80%' }),
    );
  });

  it('sends each kind at most once per cooldown', async () => {
    await sendAlert('client_error', 'a');
    await sendAlert('client_error', 'b');
    await sendAlert('quota_reached', 'c');
    vi.setSystemTime(Date.now() + ALERT_COOLDOWN_MS);
    await sendAlert('client_error', 'd');

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('only logs when no webhook is set', async () => {
    vi.stubEnv('ALERT_WEBHOOK_URL', undefined);

    await sendAlert('quota_warning', 'x');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledOnce();
  });

  it.each([
    [
      'an HTTP error',
      () => fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 })),
      'HTTP 404',
    ],
    [
      'a network error',
      () => fetchMock.mockRejectedValueOnce(new TypeError('fetch failed')),
      'fetch failed',
    ],
    ['a non-Error failure', () => fetchMock.mockRejectedValueOnce('boom'), 'boom'],
  ])('logs %s from the webhook and never throws', async (_, fail, error) => {
    fail();

    await expect(sendAlert('rate_limiter_down', 'x')).resolves.toBeUndefined();

    expect(console.error).toHaveBeenCalledWith(
      JSON.stringify({ event: 'alert_failed', kind: 'rate_limiter_down', error }),
    );
  });
});
