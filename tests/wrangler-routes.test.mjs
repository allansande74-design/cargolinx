import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Cloudflare answers a static asset before it ever calls the Worker. A route that lives in the
// Worker but is not routed to the Worker returns index.html with a 200 instead of JSON - a health
// check that always says "fine" is worse than no health check, and this test exists because that
// happened. A declared wildcard satisfies every route it covers.
const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");

function workerFirstPaths() {
  const match = config.match(/"run_worker_first"\s*:\s*\[([^\]]*)\]/);
  assert.ok(match, "wrangler.jsonc must declare run_worker_first");
  return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

/** Does a declared path cover a concrete route? Exact match or a trailing /* prefix. */
function covers(declared, route) {
  if (declared === route) return true;
  if (declared.endsWith("/*")) return route.startsWith(declared.slice(0, -1));
  return false;
}

test("every API route in the Worker reaches the Worker first", () => {
  const paths = workerFirstPaths();
  const routes = [
    "/api/health", "/api/errors", "/api/meta", "/api/meta/*",
    "/api/amanda/chat", "/api/sync", "/api/nonsense",
  ];
  for (const route of routes) {
    assert.ok(
      paths.some((d) => covers(d, route)),
      `${route} is served by the Worker but is not covered by run_worker_first (declared: ${paths.join(", ")})`
    );
  }
});

test("an unknown /api path is routed to the Worker so it can 404 as JSON, not the shell", () => {
  const paths = workerFirstPaths();
  assert.ok(
    paths.some((d) => covers(d, "/api/anything-at-all")),
    "without a wildcard an unknown API path falls to the SPA and answers 200 HTML"
  );
});

test("media still runs through the Worker so a range request gets a 206", () => {
  assert.ok(workerFirstPaths().some((d) => covers(d, "/demo/film.mp4")));
});
