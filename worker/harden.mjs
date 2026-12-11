/**
 * Edge hardening for the CargoLinx desk.
 *
 * Four things every enterprise API edge must do, and this desk did none of:
 *  1. Send security headers on every response.
 *  2. Answer an unknown /api/* route with 404, not the HTML app shell.
 *  3. Refuse a method the route does not implement with 405 + Allow.
 *  4. Not reflect an arbitrary Origin in CORS.
 *
 * The rules live here as pure functions so they can be tested without a Worker.
 */

/** Headers applied to every response that leaves the worker. */
export const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "geolocation=(), microphone=(), camera=()",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "cross-origin-opener-policy": "same-origin",
};

/**
 * Content-Security-Policy for the app shell. The map needs OpenStreetMap tiles
 * and data: URLs for Leaflet markers; the model bridge is same-origin.
 * 'unsafe-inline' is required by the Vite-inlined bootstrap style block.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://*.tile.openstreetmap.org https://tile.openstreetmap.org",
  "connect-src 'self' https://*.tile.openstreetmap.org",
  "font-src 'self' data:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

/** Which origins may call the API from a browser cross-origin. Explicit, never '*'. */
export const ALLOWED_ORIGINS = [
  "https://altovexcargolinx.allansande74.workers.dev",
  "https://amanda.altovexgl.co.ke",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
];

/**
 * Apply the security header set to a response. Returns a NEW response; the
 * original body stream is preserved.
 */
export function harden(response) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  const ct = headers.get("content-type") || "";
  if (ct.includes("text/html") && !headers.has("content-security-policy")) {
    headers.set("content-security-policy", CSP);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * CORS decision for one request. Returns the headers to attach (possibly none).
 * A disallowed origin gets no ACAO header at all — the browser then blocks it.
 */
export function corsHeaders(request, allowed = ALLOWED_ORIGINS) {
  const origin = request.headers.get("origin");
  if (!origin) return {};
  if (!allowed.includes(origin)) return { vary: "origin" };
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, authorization",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

/**
 * Merge CORS headers into a response — used for the API surface only.
 */
export function withCors(response, request, allowed = ALLOWED_ORIGINS) {
  const add = corsHeaders(request, allowed);
  if (Object.keys(add).length === 0) return response;
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(add)) headers.set(k, v);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Auto-answer a CORS preflight. Returns null when the request is not a preflight
 * so the router can carry on.
 */
export function preflight(request, allowed = ALLOWED_ORIGINS) {
  if (request.method !== "OPTIONS") return null;
  const origin = request.headers.get("origin");
  const add = corsHeaders(request, allowed);
  const ok = origin && Object.keys(add).includes("access-control-allow-origin");
  return new Response(null, {
    status: ok ? 204 : 403,
    headers: ok ? { ...add, "content-length": "0" } : { vary: "origin" },
  });
}

/** A JSON 404 for an unknown API route. Never the HTML shell. */
export function apiNotFound(pathname) {
  return new Response(
    JSON.stringify({ error: "no such endpoint", path: pathname }),
    {
      status: 404,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    }
  );
}

/** A 405 with an Allow header. */
export function methodNotAllowed(allow) {
  return new Response(null, {
    status: 405,
    headers: { allow: allow.join(", "), "cache-control": "no-store" },
  });
}

/**
 * True when a request hits /api/* and no route claimed it. The router uses this
 * so an unknown endpoint cannot fall through to the static asset handler and
 * impersonate the app with a 200.
 */
export function isUnclaimedApi(pathname) {
  return pathname === "/api" || pathname.startsWith("/api/");
}
