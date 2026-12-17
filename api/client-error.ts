/**
 * Vercel Function that receives errors from the browser and writes them to the function logs,
 * so frontend crashes show up next to the proxy logs without a third-party service.
 *
 * Usage: `POST /api/client-error` with JSON `{ source, message, stack?, componentStack?, url?, release? }`
 * (sent by `src/lib/errorReporting.ts`). Answers 204.
 *
 * Abuse limits: same-origin browser requests only, bodies up to {@link MAX_BODY_BYTES} (checked
 * against `Content-Length` before reading, and while reading), and at most
 * `CLIENT_ERROR_LIMIT_PER_MINUTE` reports per client IP per minute (default 10). Fields are
 * truncated before logging. Each accepted report is one JSON line with `"event":"client_error"`.
 *
 * Alert: a fixed-text message to `ALERT_WEBHOOK_URL` once `REPORT_ALERT_THRESHOLD` reports
 * (default 5) arrive within `REPORT_ALERT_WINDOW_MINUTES` (default 10), from any clients. A single
 * report, real or forged, doesn't alert anyone (see `./_lib/reports.ts`).
 */

import { readLimit } from './_lib/rateLimit.js';
import { alertOnThreshold, countReport, readCappedBody } from './_lib/reports.js';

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

  const raw = await readCappedBody(request, MAX_BODY_BYTES);
  if (raw === null) return reply(413, 'Report too large');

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

  let windowCount: number | undefined;
  try {
    const counted = await countReport('client-error', request, LIMIT_PER_MINUTE);
    if (counted.limited) return reply(429, 'Too many reports');
    windowCount = counted.windowCount;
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
  await alertOnThreshold(
    'client_error',
    windowCount,
    (threshold, minutes) =>
      `${threshold} erros do frontend reportados em até ${minutes} minutos. Detalhes nos logs da Vercel (event "client_error").`,
  );
  return reply(204);
}
