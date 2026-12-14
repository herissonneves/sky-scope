/**
 * Vercel Function that receives errors from the browser and writes them to the function logs,
 * so frontend crashes show up next to the proxy logs without a third-party service.
 *
 * Usage: `POST /api/client-error` with JSON `{ source, message, stack?, componentStack?, url?, release? }`
 * (sent by `src/lib/errorReporting.ts`). Answers 204.
 *
 * Abuse limits: same-origin browser requests only, bodies up to {@link MAX_BODY_BYTES}, and at
 * most `CLIENT_ERROR_LIMIT_PER_MINUTE` reports per client IP per minute (default 10). Fields are
 * truncated before logging. Each accepted report is one JSON line with `"event":"client_error"`,
 * and a fixed-text alert to `ALERT_WEBHOOK_URL` (at most one per 10 minutes per instance).
 */

import { sendAlert } from './_lib/alert.js';
import { clientId, count, readLimit } from './_lib/rateLimit.js';

const MAX_BODY_BYTES = 16_384;
const LIMIT_PER_MINUTE = readLimit('CLIENT_ERROR_LIMIT_PER_MINUTE', 10);

/** Build id sent by the browser (short commit SHA or `dev`). */
const RELEASE_PATTERN = /^[\w.-]+$/;

const SOURCES = new Set(['boundary', 'error', 'unhandledrejection']);

const FIELD_LIMITS = {
  message: 500,
  stack: 4_000,
  componentStack: 4_000,
  url: 500,
} as const;

type Field = keyof typeof FIELD_LIMITS;

function reply(status: number, message?: string): Response {
  return message ? Response.json({ message }, { status }) : new Response(null, { status });
}

function text(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value.slice(0, max) : undefined;
}

export async function POST(request: Request): Promise<Response> {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return reply(403, 'Cross-site requests are not allowed');
  }

  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
    return reply(413, 'Report too large');
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return reply(400, 'Invalid JSON');
  }

  const source = body.source;
  const message = text(body.message, FIELD_LIMITS.message);
  if (typeof source !== 'string' || !SOURCES.has(source) || !message) {
    return reply(400, 'Invalid report');
  }

  try {
    const minute = Math.floor(Date.now() / 60_000);
    const { exceeded } = await count([
      {
        key: `client-error:ip:${clientId(request)}:m:${minute}`,
        ttlSeconds: 120,
        limit: LIMIT_PER_MINUTE,
      },
    ]);
    if (exceeded !== null) return reply(429, 'Too many reports');
  } catch {
    return reply(503, 'Rate limiter unavailable');
  }

  const report: Record<string, string> = { source, message };
  for (const field of ['stack', 'componentStack', 'url'] as Field[]) {
    const value = text(body[field], FIELD_LIMITS[field]);
    if (value) report[field] = value;
  }
  const release = text(body.release, 40);
  if (release && RELEASE_PATTERN.test(release)) report.release = release;
  const userAgent = text(request.headers.get('user-agent'), 300);
  if (userAgent) report.userAgent = userAgent;

  console.error(JSON.stringify({ event: 'client_error', ...report }));
  // Fixed text only: the report itself comes from the browser and could be forged.
  await sendAlert(
    'client_error',
    'Um navegador reportou um erro no frontend. Detalhes nos logs da Vercel (event "client_error").',
  );
  return reply(204);
}
