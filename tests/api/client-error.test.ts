// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = typeof import('../../api/client-error').POST;

const fetchMock = vi.fn<typeof fetch>();

async function loadHandler(env: Record<string, string | undefined> = {}): Promise<Handler> {
  const defaults = {
    CLIENT_ERROR_LIMIT_PER_MINUTE: undefined,
    KV_REST_API_URL: undefined,
    KV_REST_API_TOKEN: undefined,
    UPSTASH_REDIS_REST_URL: undefined,
    UPSTASH_REDIS_REST_TOKEN: undefined,
    VERCEL_ENV: undefined,
    ALERT_WEBHOOK_URL: undefined,
  };
  for (const [name, value] of Object.entries({ ...defaults, ...env })) vi.stubEnv(name, value);
  vi.resetModules();
  return (await import('../../api/client-error')).POST;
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
    fetchMock.mockResolvedValueOnce(Response.json([{ result: [1] }]));

    const res = await POST(report(VALID, { 'x-forwarded-for': '1.2.3.4' }));

    expect(res.status).toBe(204);
    const [command] = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)) as [string[]];
    expect(command[0]).toBe('EVAL');
    expect(command[2]).toBe('1');
    expect(command[3]).toMatch(/^client-error:ip:1\.2\.3\.4:m:\d+$/);
    expect(command.slice(4)).toEqual(['120', '10']);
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

  it('sends a fixed-text alert, never the reported text', async () => {
    const POST = await loadHandler({ ALERT_WEBHOOK_URL: 'https://hooks.example.com/alert' });
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await POST(report({ ...VALID, message: 'click http://evil.example' }));

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://hooks.example.com/alert');
    expect(String(init?.body)).not.toContain('evil');
    expect(String(init?.body)).toContain('reportou um erro no frontend');
  });
});
