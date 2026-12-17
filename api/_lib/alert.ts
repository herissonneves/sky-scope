/**
 * Operational alerts sent to a chat webhook, so problems reach a person instead of only the
 * function logs (which the Vercel Hobby plan keeps for a short time).
 *
 * Set `ALERT_WEBHOOK_URL` to a Discord or Slack incoming-webhook URL. The JSON body carries the
 * text as both `content` (Discord) and `text` (Slack). Without the variable, alerts are only
 * logged (`event: "alert"`), as every alert also is.
 *
 * Alerts never include text sent by clients, so a forged error report can't put words in the
 * channel. Each kind of alert is sent at most once per {@link ALERT_COOLDOWN_MS} per serverless
 * instance, and delivery gives up after {@link ALERT_TIMEOUT_MS}; it never throws.
 */

export type AlertKind =
  | 'quota_warning'
  | 'quota_reached'
  | 'rate_limiter_down'
  | 'upstream_error'
  | 'client_error'
  | 'csp_violation';

export const ALERT_COOLDOWN_MS = 10 * 60_000;
const ALERT_TIMEOUT_MS = 2_000;

const lastSent = new Map<AlertKind, number>();

/** For tests: forget when each alert was last sent. */
export function resetAlerts(): void {
  lastSent.clear();
}

export async function sendAlert(kind: AlertKind, text: string): Promise<void> {
  const now = Date.now();
  const previous = lastSent.get(kind);
  if (previous !== undefined && now - previous < ALERT_COOLDOWN_MS) return;
  lastSent.set(kind, now);

  console.warn(JSON.stringify({ event: 'alert', kind, text }));
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) return;

  const message = `[SkyScope] ${text}`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // `allowed_mentions` keeps Discord from pinging anyone.
      body: JSON.stringify({ content: message, text: message, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(ALERT_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'alert_failed',
        kind,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}
