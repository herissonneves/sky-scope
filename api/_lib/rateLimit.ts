/**
 * Shared helpers for the Vercel Functions: request counters (Upstash Redis when configured,
 * in-memory otherwise), the client IP and numeric limits from the environment.
 *
 * Files under `api/_lib/` are not deployed as functions (Vercel skips `_`-prefixed paths).
 */

/** Reads a non-negative integer from the environment; anything else falls back to the default. */
export function readLimit(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (Number.isInteger(value) && value >= 0) return value;
  console.error(JSON.stringify({ event: 'config_error', variable: name, value: raw }));
  return fallback;
}

/** Vercel sets `x-forwarded-for` itself (client values are overwritten), so its first entry is the client. */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || request.headers.get('x-real-ip')?.trim() || 'unknown';
}

const REDIS_TIMEOUT_MS = 2_000;

export interface Counter {
  key: string;
  ttlSeconds: number;
}

const memoryCounters = new Map<string, { count: number; expiresAt: number }>();

function incrementInMemory(counters: Counter[]): number[] {
  const now = Date.now();
  for (const [key, entry] of memoryCounters) {
    if (entry.expiresAt <= now) memoryCounters.delete(key);
  }
  return counters.map(({ key, ttlSeconds }) => {
    const entry = memoryCounters.get(key) ?? { count: 0, expiresAt: now + ttlSeconds * 1000 };
    entry.count += 1;
    memoryCounters.set(key, entry);
    return entry.count;
  });
}

/**
 * Increments every counter (one Redis round trip) and returns the new totals in order.
 * Throws if Redis fails, times out, or answers anything but an integer for each `INCR`:
 * the Upstash pipeline answers 200 with `{ error }` per failed command, which must not pass.
 */
export async function increment(counters: Counter[]): Promise<number[]> {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return incrementInMemory(counters);

  const res = await fetch(`${url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(
      counters.flatMap(({ key, ttlSeconds }) => [
        ['INCR', key],
        ['EXPIRE', key, String(ttlSeconds)],
      ]),
    ),
    signal: AbortSignal.timeout(REDIS_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Redis HTTP ${res.status}`);

  const results = (await res.json()) as unknown;
  if (!Array.isArray(results) || results.length !== counters.length * 2) {
    throw new Error('Unexpected Redis response');
  }
  return counters.map((_, i) => {
    const result = (results[i * 2] as { result?: unknown } | null)?.result;
    if (typeof result !== 'number' || !Number.isInteger(result)) {
      throw new Error('Unexpected Redis INCR result');
    }
    return result;
  });
}
