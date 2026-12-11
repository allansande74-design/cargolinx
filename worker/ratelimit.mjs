/**
 * Rate limiting that survives isolate recycling.
 *
 * The original limiter kept a Map in module scope. Cloudflare Workers run many
 * isolates and recycle them freely, so that Map is per-isolate: a caller can
 * multiply their allowance by landing on fresh isolates, and a burst of traffic
 * wipes everyone's counters together. It looks like a limiter and is not one.
 *
 * This module takes a store and behaves honestly:
 *  - With a KV namespace bound (`env.RATE_LIMIT`), counters are shared across
 *    the whole deployment and the window is real.
 *  - Without one, it still limits per isolate — but reports `durable: false` so
 *    the system does not claim a guarantee it cannot keep.
 */

/** A fixed-window counter. Simple, cheap, and good enough at these limits. */
export const LIMIT = { windowMs: 10 * 60 * 1000, max: 40 };

/**
 * In-memory fallback store. Bounded so a flood of distinct IPs cannot exhaust
 * worker memory; expired rows are swept when the map grows.
 */
export function memoryStore({ max = 5000 } = {}) {
  const hits = new Map();
  return {
    durable: false,
    async get(key) {
      return hits.get(key) ?? null;
    },
    async set(key, value) {
      hits.set(key, value);
      if (hits.size > max) {
        const now = Date.now();
        for (const [k, v] of hits) if (now > v.reset) hits.delete(k);
        // Still full of live rows: drop oldest insertions to stay bounded.
        if (hits.size > max) {
          const excess = hits.size - max;
          let i = 0;
          for (const k of hits.keys()) {
            if (i++ >= excess) break;
            hits.delete(k);
          }
        }
      }
    },
    size: () => hits.size,
  };
}

/** A KV-backed store. Read-modify-write is acceptable at this granularity. */
export function kvStore(kv) {
  return {
    durable: true,
    async get(key) {
      const raw = await kv.get(key, "json");
      if (raw == null) return null;
      // Real KV with type "json" returns an object; a plain store may hand back
      // a string. Accept both so this is not coupled to one binding's defaults.
      if (typeof raw === "string") {
        try { return JSON.parse(raw); } catch { return null; }
      }
      return raw;
    },
    async set(key, value) {
      const ttl = Math.max(60, Math.ceil((value.reset - Date.now()) / 1000));
      await kv.put(key, JSON.stringify(value), { expirationTtl: ttl });
    },
    size: () => -1,
  };
}

/** Pick the best store the environment offers. */
export function storeFor(env) {
  if (env && env.RATE_LIMIT && typeof env.RATE_LIMIT.get === "function") {
    return kvStore(env.RATE_LIMIT);
  }
  if (!globalThis.__ccMemoryStore) globalThis.__ccMemoryStore = memoryStore();
  return globalThis.__ccMemoryStore;
}

/**
 * Count one hit for a key. Returns the decision plus whether it is durable.
 * A store failure fails OPEN — an infrastructure fault must not lock out real
 * dispatchers — but it says so, so the caller can log it.
 */
export async function limitHit(store, key, now = Date.now(), config = LIMIT) {
  const windowKey = `rl:${key}`;
  let row;
  try {
    row = await store.get(windowKey);
  } catch {
    return { limited: false, remaining: config.max, reset: now + config.windowMs, durable: store.durable, degraded: true };
  }
  if (!row || now > row.reset) {
    row = { count: 0, reset: now + config.windowMs };
  }
  row.count += 1;
  try {
    await store.set(windowKey, row);
  } catch {
    return { limited: row.count > config.max, remaining: Math.max(0, config.max - row.count), reset: row.reset, durable: store.durable, degraded: true };
  }
  return {
    limited: row.count > config.max,
    remaining: Math.max(0, config.max - row.count),
    reset: row.reset,
    durable: store.durable,
    degraded: false,
  };
}

/** Headers a well-behaved limiter returns so clients can back off politely. */
export function limitHeaders(decision) {
  return {
    "x-ratelimit-limit": String(LIMIT.max),
    "x-ratelimit-remaining": String(decision.remaining),
    "x-ratelimit-reset": String(Math.ceil(decision.reset / 1000)),
    ...(decision.limited ? { "retry-after": String(Math.max(1, Math.ceil((decision.reset - Date.now()) / 1000))) } : {}),
  };
}
