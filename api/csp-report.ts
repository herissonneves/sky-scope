/**
 * Vercel Function that receives Content-Security-Policy violation reports from browsers and
 * writes them to the function logs, so a deploy that breaks under the CSP (or an injected script
 * the CSP blocked) shows up without a third-party service.
 *
 * The CSP in `vercel.json` names this endpoint twice: `report-to csp-endpoint` (Reporting API,
 * with `Reporting-Endpoints: csp-endpoint="/api/csp-report"`), used by browsers that support it,
 * and `report-uri /api/csp-report`, the older form the others still use. So two body formats
 * arrive:
 *
 * - `application/reports+json`: an array of `{ type: "csp-violation", body: { documentURL,
 *   blockedURL, effectiveDirective, disposition, sourceFile, lineNumber, columnNumber, sample } }`;
 * - `application/csp-report`: `{ "csp-report": { "document-uri", "blocked-uri",
 *   "effective-directive" | "violated-directive", ... } }`.
 *
 * Each violation is logged as one JSON line with `"event":"csp_violation"`. URLs lose their query
 * string and fragment (they can hold what the user typed), fields are truncated, and violations
 * caused by browser extensions (`chrome-extension:` and the like) are dropped: they are not this
 * app's problem and would drown the rest. Answers 204.
 *
 * Abuse limits are the same as `/api/client-error`: same-origin requests only, bodies up to
 * {@link MAX_BODY_BYTES}, `CSP_REPORT_LIMIT_PER_MINUTE` requests per client per minute (default
 * 10), at most {@link MAX_REPORTS_PER_REQUEST} violations per request, and an alert only after
 * `REPORT_ALERT_THRESHOLD` requests in `REPORT_ALERT_WINDOW_MINUTES`.
 */

import { readLimit } from './_lib/rateLimit.js';
import { alertOnThreshold, countReport, readCappedBody } from './_lib/reports.js';

const MAX_BODY_BYTES = 16_384;
const MAX_REPORTS_PER_REQUEST = 10;
const LIMIT_PER_MINUTE = readLimit('CSP_REPORT_LIMIT_PER_MINUTE', 10);

const EXTENSION_SCHEME = /^(?:chrome|moz|safari-web|ms-browser)-extension:/i;

interface Violation {
  documentURL?: string;
  blockedURL?: string;
  effectiveDirective?: string;
  disposition?: string;
  sourceFile?: string;
  lineNumber?: number;
  columnNumber?: number;
  sample?: string;
}

function reply(status: number, message?: string): Response {
  return message ? Response.json({ message }, { status }) : new Response(null, { status });
}

function text(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value.slice(0, max) : undefined;
}

function integer(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined;
}

/** A URL without its query string and fragment; keywords such as `inline` or `eval` stay as they are. */
function withoutQuery(value: unknown): string | undefined {
  const raw = text(value, 500);
  return raw?.replace(/[?#].*$/s, '');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The violations in a body of either format; anything that isn't a CSP report is ignored. */
function violationsIn(body: unknown): Violation[] {
  if (Array.isArray(body)) {
    return body
      .filter((report) => isRecord(report) && report.type === 'csp-violation')
      .map((report) => (report as { body?: unknown }).body)
      .filter(isRecord)
      .map((v) => ({
        documentURL: withoutQuery(v.documentURL),
        blockedURL: withoutQuery(v.blockedURL),
        effectiveDirective: text(v.effectiveDirective, 100),
        disposition: text(v.disposition, 20),
        sourceFile: withoutQuery(v.sourceFile),
        lineNumber: integer(v.lineNumber),
        columnNumber: integer(v.columnNumber),
        sample: text(v.sample, 100),
      }));
  }
  const legacy = isRecord(body) ? body['csp-report'] : undefined;
  if (!isRecord(legacy)) return [];
  return [
    {
      documentURL: withoutQuery(legacy['document-uri']),
      blockedURL: withoutQuery(legacy['blocked-uri']),
      effectiveDirective: text(legacy['effective-directive'] ?? legacy['violated-directive'], 100),
      disposition: text(legacy.disposition, 20),
      sourceFile: withoutQuery(legacy['source-file']),
      lineNumber: integer(legacy['line-number']),
      columnNumber: integer(legacy['column-number']),
      sample: text(legacy['script-sample'], 100),
    },
  ];
}

function fromExtension(violation: Violation): boolean {
  return [violation.blockedURL, violation.sourceFile].some(
    (url) => url !== undefined && EXTENSION_SCHEME.test(url),
  );
}

export async function POST(request: Request): Promise<Response> {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return reply(403, 'Cross-site requests are not allowed');
  }

  const raw = await readCappedBody(request, MAX_BODY_BYTES);
  if (raw === null) return reply(413, 'Report too large');

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return reply(400, 'Invalid JSON');
  }

  const violations = violationsIn(body)
    .filter((violation) => !fromExtension(violation))
    .slice(0, MAX_REPORTS_PER_REQUEST);
  // Nothing worth keeping (another report type, or extensions only): accept quietly.
  if (violations.length === 0) return reply(204);

  let windowCount: number | undefined;
  try {
    const counted = await countReport('csp-report', request, LIMIT_PER_MINUTE);
    if (counted.limited) return reply(429, 'Too many reports');
    windowCount = counted.windowCount;
  } catch {
    return reply(503, 'Rate limiter unavailable');
  }

  const userAgent = text(request.headers.get('user-agent'), 300);
  for (const violation of violations) {
    // JSON.stringify leaves out the fields that are undefined.
    console.error(JSON.stringify({ event: 'csp_violation', ...violation, userAgent }));
  }
  await alertOnThreshold(
    'csp_violation',
    windowCount,
    (threshold, minutes) =>
      `${threshold} relatórios de violação da CSP em até ${minutes} minutos. Detalhes nos logs da Vercel (event "csp_violation").`,
  );
  return reply(204);
}
