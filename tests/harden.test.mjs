import test from "node:test";
import assert from "node:assert/strict";
import {
  harden, corsHeaders, withCors, preflight, apiNotFound, methodNotAllowed,
  isUnclaimedApi, SECURITY_HEADERS, CSP, ALLOWED_ORIGINS,
} from "../worker/harden.mjs";

test("every response carries the security header set", () => {
  const r = harden(new Response("ok", { status: 200 }));
  for (const k of Object.keys(SECURITY_HEADERS)) {
    assert.equal(r.headers.get(k), SECURITY_HEADERS[k], `missing ${k}`);
  }
});

test("nosniff and frame DENY are present — the two that stop MIME sniffing and clickjacking", () => {
  const r = harden(new Response("x"));
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("x-frame-options"), "DENY");
});

test("HTML responses get a CSP; JSON does not", () => {
  const html = harden(new Response("<html></html>", { headers: { "content-type": "text/html" } }));
  assert.equal(html.headers.get("content-security-policy"), CSP);
  const json = harden(new Response("{}", { headers: { "content-type": "application/json" } }));
  assert.equal(json.headers.get("content-security-policy"), null);
});

test("CSP allows OSM tiles — the map would break without it", () => {
  assert.match(CSP, /tile\.openstreetmap\.org/);
  assert.match(CSP, /frame-ancestors 'none'/);
});

test("an existing header is not overwritten by harden", () => {
  const r = harden(new Response("x", { headers: { "x-frame-options": "SAMEORIGIN" } }));
  assert.equal(r.headers.get("x-frame-options"), "SAMEORIGIN");
});

test("an allowed origin gets its own origin reflected, never a wildcard", () => {
  const req = new Request("https://x/api/health", { headers: { origin: ALLOWED_ORIGINS[0] } });
  const h = corsHeaders(req);
  assert.equal(h["access-control-allow-origin"], ALLOWED_ORIGINS[0]);
  assert.notEqual(h["access-control-allow-origin"], "*");
});

test("a foreign origin is not granted access", () => {
  const req = new Request("https://x/api/health", { headers: { origin: "https://evil.example" } });
  const h = corsHeaders(req);
  assert.equal(h["access-control-allow-origin"], undefined);
  assert.equal(h.vary, "origin");
});

test("no origin header means no CORS headers at all", () => {
  const req = new Request("https://x/api/health");
  assert.deepEqual(corsHeaders(req), {});
});

test("preflight from an allowed origin returns 204 with methods", () => {
  const req = new Request("https://x/api/sync", { method: "OPTIONS", headers: { origin: ALLOWED_ORIGINS[1] } });
  const r = preflight(req);
  assert.equal(r.status, 204);
  assert.match(r.headers.get("access-control-allow-methods"), /POST/);
});

test("preflight from a foreign origin is refused", () => {
  const req = new Request("https://x/api/sync", { method: "OPTIONS", headers: { origin: "https://evil.example" } });
  assert.equal(preflight(req).status, 403);
});

test("a non-OPTIONS request is not treated as preflight", () => {
  assert.equal(preflight(new Request("https://x/api/health", { method: "GET" })), null);
});

test("apiNotFound is JSON 404, never HTML and never 200", () => {
  const r = apiNotFound("/api/nonsense");
  assert.equal(r.status, 404);
  assert.match(r.headers.get("content-type"), /application\/json/);
});

test("methodNotAllowed is 405 and lists what is allowed", () => {
  const r = methodNotAllowed(["GET", "POST"]);
  assert.equal(r.status, 405);
  assert.equal(r.headers.get("allow"), "GET, POST");
});

test("isUnclaimedApi recognises /api and /api/* but not the app shell", () => {
  assert.equal(isUnclaimedApi("/api"), true);
  assert.equal(isUnclaimedApi("/api/nothing"), true);
  assert.equal(isUnclaimedApi("/"), false);
  assert.equal(isUnclaimedApi("/assets/index.js"), false);
  assert.equal(isUnclaimedApi("/apix"), false);
});

test("withCors merges into a response for an allowed origin", () => {
  const req = new Request("https://x/api/health", { headers: { origin: ALLOWED_ORIGINS[0] } });
  const r = withCors(new Response("{}", { status: 200 }), req);
  assert.equal(r.headers.get("access-control-allow-origin"), ALLOWED_ORIGINS[0]);
  assert.equal(r.status, 200);
});
