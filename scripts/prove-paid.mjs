// Verify the paid path still answers, unchanged by the free-tier work.
import worker from "/home/amanda/cargolinx-v2/worker/index.js";
import fs from "node:fs";

const env = {};
for (const l of fs.readFileSync("/home/amanda/cargolinx-v2/.env", "utf8").split("\n")) {
  const m = l.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
}

const question = process.argv[2] || "Quote me 300 kg air freight from Guangzhou to Nairobi plus the Kenya levies.";
const req = new Request("https://d.local/api/amanda/chat", {
  method: "POST",
  headers: { "content-type": "application/json", "cf-connecting-ip": "127.0.0.10" },
  body: JSON.stringify({ messages: [{ role: "user", content: question }] }),
});
const r = await worker.fetch(req, env, {});
const o = await r.json();
console.log("HTTP", r.status, "| tier:", o.tier, "| model:", o.model, "| degraded:", o.degraded ?? false);
console.log("facts sent to the model:");
for (const f of o.facts || []) console.log("   -", f);
console.log("reply:", (o.reply || "").replace(/\n/g, " ").slice(0, 300));
