/**
 * Shared plumbing for the endpoints that receive reports from browsers (`/api/client-error` and
 * `/api/csp-report`): a size-capped body reader, the per-client limit, and an alert that only
 * fires once enough reports arrive in a short window, so one odd browser doesn't ping anyone.
 */

import { sendAlert, type AlertKind } from './alert.js';
import { clientId, count, readLimit } from './rateLimit.js';

/** Reports from all clients that must arrive within the window before an alert goes out. */
const ALERT_THRESHOLD = Math.max(readLimit('REPORT_ALERT_THRESHOLD', 5), 1);
/** Length of the alert window, in minutes. */
const ALERT_WINDOW_MINUTES = Math.max(readLimit('REPORT_ALERT_WINDOW_MINUTES', 10), 1);

/** Higher than any real count: the shared window counter only counts, it never blocks. */
const NO_LIMIT = Number.MAX_SAFE_INTEGER;

/**
 * Reads the request body as text, or returns `null` as soon as it passes
 * `maxBytes`. A `Content-Length` over the cap is refused before anything is read; a body sent
 * without one (or with a wrong one) is still cut off while streaming.
 */
export async function readCappedBody(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get('content-length'));
  if (declared > maxBytes) return null;

  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export interface ReportCount {
  /** This client went over its per-minute limit: answer 429 and log nothing. */
  limited: boolean;
  /** Reports from every client in the current alert window, this one included. */
  windowCount?: number;
}

/**
 * Counts one report against the client's per-minute limit and, if it passes, against the shared
 * alert window. One Redis round trip; throws if the counter fails (the caller answers 503).
 */
export async function countReport(
  prefix: string,
  request: Request,
  limitPerMinute: number,
  now: number = Date.now(),
): Promise<ReportCount> {
  const minute = Math.floor(now / 60_000);
  const window = Math.floor(minute / ALERT_WINDOW_MINUTES);
  const { counts, exceeded } = await count([
    {
      key: `${prefix}:ip:${clientId(request)}:m:${minute}`,
      ttlSeconds: 120,
      limit: limitPerMinute,
    },
    {
      key: `${prefix}:all:w${ALERT_WINDOW_MINUTES}:${window}`,
      ttlSeconds: ALERT_WINDOW_MINUTES * 60 * 2,
      limit: NO_LIMIT,
    },
  ]);
  return exceeded === null ? { limited: false, windowCount: counts[1] } : { limited: true };
}

/**
 * Sends `text` when the window reaches the alert threshold. The count is shared (Redis), so this
 * happens once per window across all instances, however many reports follow.
 */
export async function alertOnThreshold(
  kind: AlertKind,
  windowCount: number | undefined,
  text: (threshold: number, minutes: number) => string,
): Promise<void> {
  if (windowCount !== ALERT_THRESHOLD) return;
  await sendAlert(kind, text(ALERT_THRESHOLD, ALERT_WINDOW_MINUTES));
}
