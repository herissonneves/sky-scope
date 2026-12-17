// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = typeof import('../../api/csp-report').POST;

const fetchMock = vi.fn<typeof fetch>();
const WEBHOOK = 'https://hooks.example.com/alert';

async function loadHandler(env: Record<string, string | undefined> = {}): Promise<Handler> {
  const defaults = {
    CSP_REPORT_LIMIT_PER_MINUTE: undefined,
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
  return (await import('../../api/csp-report')).POST;
}

function post(
  body: unknown,
  { type = 'application/reports+json', headers = {} as Record<string, string> } = {},
): Request {
  return new Request('https://sky-scope.test/api/csp-report', {
    method: 'POST',
    headers: { 'content-type': type, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** A Reporting API report (`report-to`), as Chromium sends it. */
function reportingApi(body: Record<string, unknown>) {
  return [{ type: 'csp-violation', age: 10, url: 'https://sky-scope.test/', body }];
}

const VIOLATION = {
  documentURL: 'https://sky-scope.test/?q=Recife#top',
  blockedURL: 'inline',
  effectiveDirective: 'script-src-elem',
  disposition: 'enforce',
  sourceFile: 'https://sky-scope.test/assets/index-abc.js?v=1',
  lineNumber: 12,
  columnNumber: 34,
  sample: 'alert(1)',
  originalPolicy: "default-src 'self'",
};

function logged(): Record<string, unknown>[] {
  return vi
    .mocked(console.error)
    .mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
}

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

describe('POST /api/csp-report', () => {
  it('logs a Reporting API violation without query strings and answers 204', async () => {
    const POST = await loadHandler();

    const res = await POST(
      post(reportingApi(VIOLATION), { headers: { 'user-agent': 'Test/1.0' } }),
    );

    expect(res.status).toBe(204);
    expect(logged()).toEqual([
      {
        event: 'csp_violation',
        documentURL: 'https://sky-scope.test/',
        blockedURL: 'inline',
        effectiveDirective: 'script-src-elem',
        disposition: 'enforce',
        sourceFile: 'https://sky-scope.test/assets/index-abc.js',
        lineNumber: 12,
        columnNumber: 34,
        sample: 'alert(1)',
        userAgent: 'Test/1.0',
      },
    ]);
  });

  it('logs a legacy report-uri violation', async () => {
    const POST = await loadHandler();

    const res = await POST(
      post(
        {
          'csp-report': {
            'document-uri': 'https://sky-scope.test/?x=1',
            'blocked-uri': 'https://evil.example/x.js?token=abc',
            'violated-directive': 'script-src-elem',
            'source-file': 'https://sky-scope.test/',
            'line-number': 3,
            'column-number': '9',
            'script-sample': '',
          },
        },
        { type: 'application/csp-report' },
      ),
    );

    expect(res.status).toBe(204);
    expect(logged()).toEqual([
      {
        event: 'csp_violation',
        documentURL: 'https://sky-scope.test/',
        blockedURL: 'https://evil.example/x.js',
        effectiveDirective: 'script-src-elem',
        sourceFile: 'https://sky-scope.test/',
        lineNumber: 3,
      },
    ]);
  });

  it('prefers effective-directive in legacy reports', async () => {
    const POST = await loadHandler();

    await POST(
      post({
        'csp-report': { 'effective-directive': 'img-src', 'violated-directive': 'default-src' },
      }),
    );

    expect(logged()[0]).toMatchObject({ effectiveDirective: 'img-src' });
  });

  it('drops violations caused by browser extensions', async () => {
    const POST = await loadHandler();

    const res = await POST(
      post([
        ...reportingApi({ ...VIOLATION, blockedURL: 'chrome-extension://abc/inject.js' }),
        ...reportingApi({ ...VIOLATION, sourceFile: 'moz-extension://abc/content.js' }),
        ...reportingApi({ ...VIOLATION, blockedURL: 'safari-web-extension://abc/x.js' }),
      ]),
    );

    expect(res.status).toBe(204);
    expect(logged()).toEqual([]);
  });

  it('ignores other report types and malformed entries', async () => {
    const POST = await loadHandler();

    const res = await POST(
      post([
        { type: 'deprecation', body: { id: 'x' } },
        { type: 'csp-violation', body: 'not an object' },
        null,
        'text',
      ]),
    );

    expect(res.status).toBe(204);
    expect(logged()).toEqual([]);
  });

  it.each([
    ['an object without csp-report', { other: 1 }],
    ['a csp-report that is not an object', { 'csp-report': 'x' }],
    ['JSON null', null],
  ])('accepts %s quietly', async (_, body) => {
    const POST = await loadHandler();

    expect((await POST(post(body))).status).toBe(204);
    expect(logged()).toEqual([]);
  });

  it('logs at most 10 violations per request', async () => {
    const POST = await loadHandler();

    await POST(post(Array.from({ length: 15 }, () => reportingApi(VIOLATION)[0])));

    expect(logged()).toHaveLength(10);
  });

  it('truncates long fields', async () => {
    const POST = await loadHandler();

    await POST(
      post(reportingApi({ ...VIOLATION, sample: 's'.repeat(300), blockedURL: 'b'.repeat(900) })),
    );

    const line = logged()[0]!;
    expect(String(line.sample)).toHaveLength(100);
    expect(String(line.blockedURL)).toHaveLength(500);
  });

  it('rejects invalid JSON with 400', async () => {
    const POST = await loadHandler();

    expect((await POST(post('{nope'))).status).toBe(400);
  });

  it('rejects bodies over 16 KB with 413', async () => {
    const POST = await loadHandler();

    expect((await POST(post(reportingApi({ sample: 'x'.repeat(17_000) })))).status).toBe(413);
  });

  it('rejects cross-site browser requests', async () => {
    const POST = await loadHandler();

    const res = await POST(
      post(reportingApi(VIOLATION), { headers: { 'sec-fetch-site': 'cross-site' } }),
    );

    expect(res.status).toBe(403);
  });

  it('accepts 10 reports per IP per minute by default, then answers 429', async () => {
    const POST = await loadHandler();
    const fromIp = (ip: string) =>
      post(reportingApi(VIOLATION), { headers: { 'x-forwarded-for': ip } });

    for (let i = 0; i < 10; i++) expect((await POST(fromIp('1.1.1.1'))).status).toBe(204);

    expect((await POST(fromIp('1.1.1.1'))).status).toBe(429);
    expect((await POST(fromIp('2.2.2.2'))).status).toBe(204);
  });

  it('answers 503 without logging when the shared counter fails', async () => {
    const POST = await loadHandler({
      KV_REST_API_URL: 'https://redis.example.com',
      KV_REST_API_TOKEN: 'token',
    });
    fetchMock.mockResolvedValueOnce(Response.json([{ error: 'down' }]));

    expect((await POST(post(reportingApi(VIOLATION)))).status).toBe(503);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('alerts once the reports in the window reach the threshold, with fixed text', async () => {
    const POST = await loadHandler({ ALERT_WEBHOOK_URL: WEBHOOK, REPORT_ALERT_THRESHOLD: '2' });
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await POST(post(reportingApi({ ...VIOLATION, sample: 'visit evil.example' })));
    expect(alertBodies()).toEqual([]);
    await POST(post(reportingApi(VIOLATION)));
    await POST(post(reportingApi(VIOLATION)));

    expect(alertBodies()).toEqual([
      '[SkyScope] 2 relatórios de violação da CSP em até 10 minutos. Detalhes nos logs da Vercel (event "csp_violation").',
    ]);
  });
});
