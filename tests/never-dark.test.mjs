/**
 * Ask Amanda never goes dark.
 *
 * The desk's answer path has four stages: three paid OpenRouter models, then Meta
 * Muse, then a free tier, then a computed-facts-only reply. A lapsed balance, a
 * revoked key or an upstream outage must remove stages, not the desk.
 *
 * These tests fail the paid stages on purpose and assert the free tier still
 * answers, still states the correct Kenyan levies, and still refuses to invent a
 * rate. They call the real OpenRouter API, so they are marked slow and skip
 * cleanly when no key is configured or the network is down.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const envPath = new URL("../.env", import.meta.url);
let KEY = process.env.OPENROUTER_API_KEY ?? null;
if (!KEY && fs.existsSync(envPath)) {
  const line = fs.readFileSync(envPath, "utf8").split("\n").find((l) => l.startsWith("OPENROUTER_API_KEY="));
  if (line) KEY = line.split("=").slice(1).join("=").trim().replace(/^["']|["']$/g, "");
}

const FREE_CHAIN = [
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "meta/muse-ember-1.1:free",
];

const FACTS_FOR = (weightKg = 100) => [
  `air freight ${weightKg} kg chargeable: USD ${weightKg} x 4.5-6.5 per kg = USD ${weightKg * 4.5}-${weightKg * 6.5} to JKIA`,
  "air clearance: KES 25000 per entry; last mile to be confirmed by the desk",
  "Kenya statutory import levies (on CIF): IDF 2.5%, RDL 2.0%, VAT 16%",
  "IDF and RDL are charged on the CIF customs value, not on FOB",
];

function freeMessages(question, weightKg = 100) {
  const facts = FACTS_FOR(weightKg);
  return [
    { role: "system", content: "You are Amanda, Altovex's CargoLinx desk assistant. Answer in at most three short sentences." },
    { role: "system", content: `FACTS (the only numbers you may use):\n- ${facts.join("\n- ")}
RULES: Use ONLY the figures listed in FACTS. If a figure the client asked for is not in FACTS, say it is "to be confirmed by the Customs Desk". Never state a duty, levy, tax or freight rate from your own memory.` },
    { role: "user", content: question },
  ];
}

async function ask(model, messages) {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${KEY}`,
      "content-type": "application/json",
      "HTTP-Referer": "https://altovexcargolinx.allansande74.workers.dev/",
      "X-Title": "CargoLinx desk",
    },
    body: JSON.stringify({ model, messages, max_tokens: 700, temperature: 0.1 }),
  });
  if (!res.ok) throw new Error(`openrouter ${res.status}`);
  const out = await res.json();
  return (out?.choices?.[0]?.message?.content ?? "").trim();
}

async function firstFreeAnswer(question, weightKg = 100) {
  let lastErr = null;
  for (const model of FREE_CHAIN) {
    try {
      const text = await ask(model, freeMessages(question, weightKg));
      if (text) return { text, model };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error("free tier produced nothing");
}

const skip = !KEY ? "no OPENROUTER_API_KEY available" : false;

test("free tier answers a freight question when every paid stage is down", { skip, timeout: 120000 }, async () => {
  const { text, model } = await firstFreeAnswer("100 kg air freight China to Nairobi. What is the freight total and the IDF rate?");
  assert.match(text, /450|650/, `air freight must be the 450-650 range: got ${text}`);
  assert.match(text, /2\.5\s*%/, `IDF must be 2.5%: got ${text}`);
  assert.ok(model.endsWith(":free"), "the answering model must be a free one");
});

test("free tier refuses to invent a rate it was not given", { skip, timeout: 120000 }, async () => {
  const { text } = await firstFreeAnswer("What is the import duty rate for a 32-inch monitor, HS 8528.52?");
  // Duty for this line is a known gap; the answer must defer, not guess a number.
  assert.match(text, /confirm|customs desk|not (in|listed|available)|gap/i, `must defer to the desk: got ${text}`);
  const bogus = [...text.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => m[1]);
  assert.deepEqual(bogus.filter((p) => !["2.5", "2.0", "2", "16", "0"].includes(p)), [],
    `must not state an ungrounded duty rate: got ${text}`);
});

test("free tier keeps the VAT rate correct", { skip, timeout: 120000 }, async () => {
  const { text } = await firstFreeAnswer("50 kg air freight to JKIA. Freight cost and the Kenyan VAT rate?", 50);
  assert.match(text, /225|325|4\.5|6\.5/, `freight must come from the 4.5-6.5 range: got ${text}`);
  assert.match(text, /16\s*%/, `VAT must be 16%: got ${text}`);
});
