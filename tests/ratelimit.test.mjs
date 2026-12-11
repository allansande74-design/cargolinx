import test from "node:test";
import assert from "node:assert/strict";
import { memoryStore, kvStore, storeFor, limitHit, limitHeaders, LIMIT } from "../worker/ratelimit.mjs";

const CFG = { windowMs: 1000, max: 3 };

test("within the limit is allowed and counts down", async () => {
  const s = memoryStore();
  const t = 1_000_000;
  const a = await limitHit(s, "1.2.3.4", t, CFG);
  assert.equal(a.limited, false);
  assert.equal(a.remaining, 2);
  const b = await limitHit(s, "1.2.3.4", t + 10, CFG);
  assert.equal(b.remaining, 1);
});

test("over the limit is refused", async () => {
  const s = memoryStore();
  const t = 2_000_000;
  for (let i = 0; i < 3; i++) await limitHit(s, "ip", t + i, CFG);
  const over = await limitHit(s, "ip", t + 5, CFG);
  assert.equal(over.limited, true);
  assert.equal(over.remaining, 0);
});

test("the window resets and the caller is allowed again", async () => {
  const s = memoryStore();
  const t = 3_000_000;
  for (let i = 0; i < 4; i++) await limitHit(s, "ip", t, CFG);
  const after = await limitHit(s, "ip", t + CFG.windowMs + 1, CFG);
  assert.equal(after.limited, false, "a new window must grant a fresh allowance");
});

test("separate callers have separate counters", async () => {
  const s = memoryStore();
  const t = 4_000_000;
  for (let i = 0; i < 3; i++) await limitHit(s, "A", t, CFG);
  const b = await limitHit(s, "B", t, CFG);
  assert.equal(b.limited, false, "one noisy caller must not exhaust another");
});

test("the memory store reports itself as not durable", async () => {
  const s = memoryStore();
  const d = await limitHit(s, "ip", 5_000_000, CFG);
  assert.equal(d.durable, false, "an in-memory limiter must not claim durability");
});

test("the memory store stays bounded under many distinct keys", async () => {
  const s = memoryStore({ max: 50 });
  const t = 6_000_000;
  for (let i = 0; i < 500; i++) await limitHit(s, `ip${i}`, t, CFG);
  assert.ok(s.size() <= 50, `store grew to ${s.size()}, expected <= 50`);
});

test("a KV store reports durable and round-trips a counter", async () => {
  const backing = new Map();
  const fakeKv = {
    async get(k) { return backing.has(k) ? backing.get(k) : null; },
    async put(k, v) { backing.set(k, v); },
  };
  const s = kvStore(fakeKv);
  const t = 7_000_000;
  await limitHit(s, "ip", t, CFG);
  const second = await limitHit(s, "ip", t + 1, CFG);
  assert.equal(s.durable, true);
  assert.equal(second.remaining, 1, "the KV store must see its own prior write");
});

test("storeFor picks KV when the env binds one", () => {
  const fakeKv = { async get() { return null; }, async put() {} };
  assert.equal(storeFor({ RATE_LIMIT: fakeKv }).durable, true);
});

test("storeFor falls back to the memory store when nothing is bound", () => {
  assert.equal(storeFor({}).durable, false);
});

test("a failing store fails open but flags degradation", async () => {
  const broken = {
    durable: true,
    async get() { throw new Error("kv down"); },
    async set() {},
  };
  const d = await limitHit(broken, "ip", 8_000_000, CFG);
  assert.equal(d.limited, false, "an infra fault must not lock out dispatchers");
  assert.equal(d.degraded, true, "but the fault must be visible");
});

test("limit headers tell the client where it stands", async () => {
  const s = memoryStore();
  const d = await limitHit(s, "ip", 9_000_000, CFG);
  const h = limitHeaders(d);
  assert.equal(h["x-ratelimit-remaining"], "2");
  assert.ok(h["x-ratelimit-reset"]);
  assert.equal(h["retry-after"], undefined, "no retry-after when not limited");
});

test("a limited response carries retry-after", async () => {
  const s = memoryStore();
  const t = 10_000_000;
  for (let i = 0; i < 4; i++) await limitHit(s, "ip", t, CFG);
  const d = await limitHit(s, "ip", t, CFG);
  assert.ok(limitHeaders(d)["retry-after"]);
});

test("default LIMIT is 40 per 10 minutes", () => {
  assert.equal(LIMIT.max, 40);
  assert.equal(LIMIT.windowMs, 600000);
});
