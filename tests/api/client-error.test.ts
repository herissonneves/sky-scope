// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = typeof import('../../api/client-error').POST;

const fetchMock = vi.fn<typeof fetch>();
let resetAlerts: () => void = () => {};

async function loadHandler(env: Record<string, string | undefined> = {}): Promise<Handler> {
  const defaults = {
    CLIENT_ERROR_LIMIT_PER_MINUTE: undefined,
    REPORT_ALERT_THRESHOLD: undefined,
    REPORT_ALERT_WINDOW_MINUTES: undefined,
    KV_REST_API_URL: undefined,
    KV_REST_API_TOKEN: undefined,
    UPSTASH_REDIS_REST_URL: undefined,
    UPSTASH_REDIS_REST_TOKEN: undefined,
    VERCEL_ENV: undefined,
    ALERT_WEBHOOK_URL: undefined,
  };
  for (const [name, value] of Object.entries({ ...defaults, ...env })) vi.stubEnv(name, value);
  vi.resetModules();
  const handler = (await import('../../api/client-error')).POST;
  // Same module instance as the handler (after resetModules), so the cooldown starts empty.
  resetAlerts = (await import('../../api/_lib/alert')).resetAlerts;
  return handler;
}

function report(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('https://sky-scope.test/api/client-error', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function logged(): Record<string, unknown>[] {
  return vi
    .mocked(console.error)
    .mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
}

const VALID = { source: 'error', message: 'TypeError: x is undefined' };
const WEBHOOK = 'https://hooks.example.com/alert';

function fromIp(ip: string): Record<string, string> {
  return { 'x-forwarded-for': ip };
}

/** Texts sent to the alert webhook. */
function alertBodies(): string[] {
  return fetchMock.mock.calls
    .filter(([url]) => url === WEBHOOK)
    .map(([, init]) => (JSON.parse(String(init?.body)) as { content: string }).content);
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('POST /api/client-error', () => {
  it('logs a valid report as one JSON line and answers 204', async () => {
    const POST = await loadHandler();

    const res = await POST(
      report(
        { ...VALID, stack: 'at a (b.js:1)', componentStack: 'in App', url: '/', extra: 'dropped' },
        { 'user-agent': 'Test/1.0' },
      ),
    );

    expect(res.status).toBe(204);
    expect(logged()).toEqual([
      {
        event: 'client_error',
        source: 'error',
        message: 'TypeError: x is undefined',
        stack: 'at a (b.js:1)',
        componentStack: 'in App',
        url: '/',
        userAgent: 'Test/1.0',
      },
    ]);
  });

  it('truncates long fields', async () => {
    const POST = await loadHandler();

    await POST(report({ ...VALID, message: 'm'.repeat(600), stack: 's'.repeat(5000) }));

    const line = logged()[0]!;
    expect(String(line.message)).toHaveLength(500);
    expect(String(line.stack)).toHaveLength(4000);
  });

  it.each([
    ['invalid JSON', '{nope'],
    ['a JSON array', '[1]'],
    ['JSON null', 'null'],
    ['an unknown source', { source: 'console', message: 'x' }],
    ['a missing message', { source: 'error' }],
    ['an empty message', { source: 'error', message: '' }],
    ['a non-string source', { source: 1, message: 'x' }],
  ])('rejects %s with 400', async (_, body) => {
    const POST = await loadHandler();

    expect((await POST(report(body))).status).toBe(400);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('rejects bodies over 16 KB with 413', async () => {
    const POST = await loadHandler();

    const res = await POST(report({ ...VALID, stack: 'x'.repeat(17_000) }));

    expect(res.status).toBe(413);
  });

  it('rejects a Content-Length over 16 KB without reading the body', async () => {
    const POST = await loadHandler();
    const request = report(VALID, { 'content-length': '20000' });
    const read = vi.spyOn(request, 'text');

    const res = await POST(request);

    expect(res.status).toBe(413);
    expect(read).not.toHaveBeenCalled();
    expect(request.bodyUsed).toBe(false);
  });

  it('rejects a request with no body as invalid JSON', async () => {
    const POST = await loadHandler();

    const res = await POST(
      new Request('https://sky-scope.test/api/client-error', { method: 'POST' }),
    );

    expect(res.status).toBe(400);
  });

  it('rejects cross-site browser requests', async () => {
    const POST = await loadHandler();

    const res = await POST(report(VALID, { 'sec-fetch-site': 'cross-site' }));

    expect(res.status).toBe(403);
  });

  it('accepts 10 reports per IP per minute by default, then answers 429', async () => {
    const POST = await loadHandler();

    for (let i = 0; i < 10; i++) {
      expect((await POST(report(VALID, { 'x-forwarded-for': '1.1.1.1' }))).status).toBe(204);
    }

    expect((await POST(report(VALID, { 'x-forwarded-for': '1.1.1.1' }))).status).toBe(429);
    expect((await POST(report(VALID, { 'x-forwarded-for': '2.2.2.2' }))).status).toBe(204);
  });

  it('answers 503 without logging when the shared counter fails', async () => {
    const POST = await loadHandler({
      KV_REST_API_URL: 'https://redis.example.com',
      KV_REST_API_TOKEN: 'token',
    });
    fetchMock.mockResolvedValueOnce(Response.json([{ error: 'down' }]));

    const res = await POST(report(VALID));

    expect(res.status).toBe(503);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('counts reports in Redis under a per-IP, per-minute key', async () => {
    const POST = await loadHandler({
      KV_REST_API_URL: 'https://redis.example.com',
      KV_REST_API_TOKEN: 'token',
    });
    fetchMock.mockResolvedValueOnce(Response.json([{ result: [1, 1] }]));

    const res = await POST(report(VALID, { 'x-forwarded-for': '1.2.3.4' }));

    expect(res.status).toBe(204);
    const [command] = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)) as [string[]];
    expect(command[0]).toBe('EVAL');
    expect(command[2]).toBe('2');
    expect(command[3]).toMatch(/^client-error:ip:1\.2\.3\.4:m:\d+$/);
    // The shared alert window: every client's reports, 10-minute buckets, never blocking.
    expect(command[4]).toMatch(/^client-error:all:w10:\d+$/);
    expect(command.slice(5)).toEqual(['120', '10', '1200', String(Number.MAX_SAFE_INTEGER)]);
  });

  it('answers 429 when the Redis count is over the limit', async () => {
    const POST = await loadHandler({
      KV_REST_API_URL: 'https://redis.example.com',
      KV_REST_API_TOKEN: 'token',
    });
    fetchMock.mockResolvedValueOnce(Response.json([{ result: [11] }]));

    expect((await POST(report(VALID))).status).toBe(429);
  });

  it('logs the release when it looks like a build id, and drops it otherwise', async () => {
    const POST = await loadHandler();

    await POST(report({ ...VALID, release: 'a1b2c3d' }, { 'x-forwarded-for': '7.7.7.7' }));
    await POST(report({ ...VALID, release: '<script>' }, { 'x-forwarded-for': '7.7.7.7' }));

    expect(logged().map((line) => line.release)).toEqual(['a1b2c3d', undefined]);
  });

  it('alerts once the reports in the window reach the threshold, with fixed text', async () => {
    const POST = await loadHandler({
      ALERT_WEBHOOK_URL: WEBHOOK,
      REPORT_ALERT_THRESHOLD: '3',
      REPORT_ALERT_WINDOW_MINUTES: '5',
    });
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    for (const ip of ['1.1.1.1', '2.2.2.2']) {
      await POST(report({ ...VALID, message: 'click http://evil.example' }, fromIp(ip)));
    }
    expect(alertBodies()).toEqual([]);

    await POST(report(VALID, fromIp('3.3.3.3')));
    await POST(report(VALID, fromIp('4.4.4.4')));

    expect(alertBodies()).toEqual([
      '[SkyScope] 3 erros do frontend reportados em até 5 minutos. Detalhes nos logs da Vercel (event "client_error").',
    ]);
  });

  it('does not alert for a single report by default', async () => {
    const POST = await loadHandler({ ALERT_WEBHOOK_URL: WEBHOOK });
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await POST(report(VALID));

    expect(alertBodies()).toEqual([]);
  });

  it('starts a new alert window after the window length', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T12:00:00Z'));
    const POST = await loadHandler({ ALERT_WEBHOOK_URL: WEBHOOK, REPORT_ALERT_THRESHOLD: '1' });
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await POST(report(VALID, fromIp('1.1.1.1')));
    await POST(report(VALID, fromIp('2.2.2.2')));
    vi.setSystemTime(new Date('2026-12-17T12:10:00Z'));
    resetAlerts();
    await POST(report(VALID, fromIp('3.3.3.3')));
    vi.useRealTimers();

    expect(alertBodies()).toHaveLength(2);
  });
});
