import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../worker/index.js";

/** A minimal ASSETS binding so the router can serve the shell. */
const ASSETS = {
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/") {
      return new Response("<!doctype html><html><body>desk</body></html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (url.pathname.endsWith(".js")) {
      return new Response("export {}", { headers: { "content-type": "text/javascript" } });
    }
    return new Response("not found", { status: 404 });
  },
};

const ENV = { ASSETS, META_API_KEY: "x".repeat(40) };
const call = (path, init = {}) =>
  worker.fetch(new Request(`https://desk.example${path}`, init), ENV, {});

test("an unknown API route is a JSON 404, not the HTML shell with 200", async () => {
  const r = await call("/api/nonsense");
  assert.equal(r.status, 404);
  assert.match(r.headers.get("content-type"), /application\/json/);
  const body = await r.json();
  assert.match(body.error, /no such endpoint/);
});

test("GET /api/health still works and carries security headers", async () => {
  const r = await call("/api/health");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  const body = await r.json();
  assert.equal(body.status, "ok");
});

test("the app shell gets a CSP", async () => {
  const r = await call("/", { headers: { accept: "text/html" } });
  assert.equal(r.status, 200);
  const csp = r.headers.get("content-security-policy");
  assert.ok(csp, "shell must carry a CSP");
  assert.match(csp, /frame-ancestors 'none'/);
});

test("DELETE /api/health is refused with 405 and an Allow header", async () => {
  const r = await call("/api/health", { method: "DELETE" });
  assert.equal(r.status, 405);
  assert.match(r.headers.get("allow"), /GET/);
});

test("GET /api/errors is refused — it is POST only", async () => {
  const r = await call("/api/errors");
  assert.equal(r.status, 405);
  assert.equal(r.headers.get("allow"), "POST");
});

test("a preflight from a foreign origin is refused 403", async () => {
  const r = await call("/api/health", { method: "OPTIONS", headers: { origin: "https://evil.example" } });
  assert.equal(r.status, 403);
  assert.equal(r.headers.get("access-control-allow-origin"), null);
});

test("a preflight from our own origin is 204 with the origin reflected", async () => {
  const r = await call("/api/health", {
    method: "OPTIONS",
    headers: { origin: "https://amanda.altovexgl.co.ke" },
  });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get("access-control-allow-origin"), "https://amanda.altovexgl.co.ke");
  assert.notEqual(r.headers.get("access-control-allow-origin"), "*");
});

test("a foreign origin doing a real GET does not receive an ACAO header", async () => {
  const r = await call("/api/health", { headers: { origin: "https://evil.example" } });
  assert.equal(r.status, 200, "the request still answers; the browser is what blocks it");
  assert.equal(r.headers.get("access-control-allow-origin"), null);
});

test("static assets are still served for non-API paths", async () => {
  const r = await call("/assets/index-abc.js");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
});

test("the amanda chat route rejects GET", async () => {
  const r = await call("/api/amanda/chat");
  assert.equal(r.status, 405);
  assert.equal(r.headers.get("allow"), "POST");
});

test("worker source declares the hardening it uses", () => {
  const src = fs.readFileSync(new URL("../worker/index.js", import.meta.url), "utf8");
  assert.match(src, /function harden\(/);
  assert.match(src, /function preflight\(/);
  assert.match(src, /function apiNotFound\(/);
  assert.match(src, /isUnclaimedApi\(url\.pathname\)/);
});
