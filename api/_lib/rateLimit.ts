/**
 * Shared helpers for the Vercel Functions: request counters (Upstash Redis when configured,
 * in-memory otherwise), the client to count against, and numeric limits from the environment.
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

/**
 * The first 4 groups (64 bits) of an IPv6 address, as `a:b:c:d::/64`, or `null` if `ip` is not
 * IPv6. IPv4-mapped addresses (`::ffff:1.2.3.4`) give back the IPv4 address.
 */
function ipv6Prefix64(ip: string): string | null {
  const [address = ''] = ip.toLowerCase().split('%');
  if (!address.includes(':')) return null;

  const [, mappedIpv4] = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address) ?? [];
  if (mappedIpv4) return mappedIpv4;

  // `before::after`; without `::`, `after` is undefined and the address must have all 8 groups.
  const [before = '', after, ...extra] = address.split('::');
  if (extra.length > 0) return null;
  const groups = (part: string) => (part ? part.split(':') : []);
  const head = groups(before);
  const tail = after === undefined ? [] : groups(after);
  // An embedded IPv4 tail (`64:ff9b::1.2.3.4`) takes the place of 2 groups.
  const tailSize = tail.length + (tail.at(-1)?.includes('.') ? 1 : 0);
  const zeros = after === undefined ? [] : Array<string>(Math.max(8 - head.length - tailSize, 0));
  const first4 = [...head, ...zeros.fill('0'), ...tail].slice(0, 4);
  if (first4.length < 4 || !first4.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return `${first4.map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}

/**
 * Who the per-client limits count against: the client's IPv4 address, or the /64 prefix of its
 * IPv6 address. Every IPv6 user gets a whole /64 and can switch addresses inside it at will, so
 * counting single IPv6 addresses would let one client walk around the limit.
 *
 * Vercel sets `x-forwarded-for` itself (client values are overwritten), so its first entry is the client.
 */
export function clientId(request: Request): string {
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    'unknown';
  return ipv6Prefix64(ip) ?? ip;
}

const REDIS_TIMEOUT_MS = 2_000;

export interface Counter {
  key: string;
  ttlSeconds: number;
  /** The highest count allowed; a count above it blocks the request. */
  limit: number;
}

export interface CountResult {
  /** The new count of each counter that was incremented, in order. */
  counts: number[];
  /** Index of the counter that went over its limit, or `null` when every counter is within it. */
  exceeded: number | null;
}

/**
 * Increments the counters in order and stops at the first one that goes over its limit, so a
 * request blocked by an earlier counter (say, per client) never spends a later one (say, the
 * shared daily cap). Runs as one Lua script: one Redis round trip, atomic.
 * `ARGV` holds `ttl, limit` per key.
 */
const COUNT_SCRIPT = `local counts = {}
for i, key in ipairs(KEYS) do
  local count = redis.call('INCR', key)
  redis.call('EXPIRE', key, ARGV[i * 2 - 1])
  counts[i] = count
  if count > tonumber(ARGV[i * 2]) then return counts end
end
return counts`;

/**
 * The scripts stop at the first counter over its limit, so at most the last count can be over.
 * A missing count (a shorter answer) is never over; `count` checks that case on its own.
 */
function toResult(counters: Counter[], counts: number[]): CountResult {
  const exceeded = counters.findIndex((counter, i) => (counts[i] ?? 0) > counter.limit);
  return { counts, exceeded: exceeded === -1 ? null : exceeded };
}

const memoryCounters = new Map<string, { count: number; expiresAt: number }>();

function countInMemory(counters: Counter[]): CountResult {
  const now = Date.now();
  for (const [key, entry] of memoryCounters) {
    if (entry.expiresAt <= now) memoryCounters.delete(key);
  }
  const counts: number[] = [];
  for (const { key, ttlSeconds, limit } of counters) {
    const entry = memoryCounters.get(key) ?? { count: 0, expiresAt: now + ttlSeconds * 1000 };
    entry.count += 1;
    memoryCounters.set(key, entry);
    counts.push(entry.count);
    if (entry.count > limit) break;
  }
  return toResult(counters, counts);
}

/**
 * Counts one request against each counter (see {@link COUNT_SCRIPT} for the order rule).
 *
 * Uses Upstash Redis when `KV_REST_API_*` or `UPSTASH_REDIS_REST_*` are set. Without them it
 * counts in memory, which only holds per serverless instance: fine for `pnpm dev` and previews,
 * but not a real cap, so in production (`VERCEL_ENV=production`) it throws instead.
 *
 * Throws if Redis is missing in production, fails, times out, or answers anything but a list
 * of integers: the Upstash pipeline answers 200 with `{ error }` per failed command, which must
 * not pass.
 */
export async function count(counters: Counter[]): Promise<CountResult> {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    if (process.env.VERCEL_ENV === 'production') {
      throw new Error('Upstash Redis is not configured (KV_REST_API_URL / KV_REST_API_TOKEN)');
    }
    return countInMemory(counters);
  }

  const res = await fetch(`${url}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify([
      [
        'EVAL',
        COUNT_SCRIPT,
        String(counters.length),
        ...counters.map((c) => c.key),
        ...counters.flatMap((c) => [String(c.ttlSeconds), String(c.limit)]),
      ],
    ]),
    signal: AbortSignal.timeout(REDIS_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Redis HTTP ${res.status}`);

  const results = (await res.json()) as unknown;
  const counts = Array.isArray(results)
    ? (results[0] as { result?: unknown } | null)?.result
    : undefined;
  if (
    !Array.isArray(counts) ||
    counts.length === 0 ||
    counts.length > counters.length ||
    !counts.every((n) => typeof n === 'number' && Number.isInteger(n))
  ) {
    throw new Error('Unexpected Redis response');
  }
  const result = toResult(counters, counts as number[]);
  // The script only stops early when a counter is over its limit.
  if (counts.length < counters.length && result.exceeded === null) {
    throw new Error('Unexpected Redis response');
  }
  return result;
}
