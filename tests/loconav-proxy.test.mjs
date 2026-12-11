import test from "node:test";
import assert from "node:assert/strict";
import { upstream, safeVehicleId, proxyRead, scrub, PROXY_HOSTS } from "../worker/loconav-proxy.mjs";

test("vehicle ids that could alter the path are refused", () => {
  for (const bad of ["../admin", "a/b", "a\\b", "..", "%2e%2e", "", "x".repeat(65), "a?b", "a#b"]) {
    assert.equal(safeVehicleId(bad), null, `${JSON.stringify(bad)} must be refused`);
  }
});

test("ordinary registrations pass", () => {
  for (const ok of ["KDG 123A", "KDA-456X", "TRUCK_01", "KE1234"]) {
    assert.equal(safeVehicleId(ok), ok.trim());
  }
});

test("the vehicles URL is built on the allowlisted path", () => {
  const u = upstream("vehicles", { region: "global", page: 1, pageSize: 50 });
  assert.match(u, /^https:\/\/api\.a\.loconav\.com\/integration\/api\/v1\/vehicles\?/);
  assert.match(u, /pagination=/);
});

test("page size is capped so one call cannot ask for the world", () => {
  const u = upstream("vehicles", { region: "global", pageSize: 99999 });
  assert.match(u, /pageSize%22%3A200|pageSize":200/);
});

test("a location URL encodes the id and stays inside the path", () => {
  const u = upstream("location", { vehicleId: "KDG 123A", region: "global" });
  assert.match(u, /\/vehicles\/KDG%20123A\/location$/);
  assert.ok(!u.includes(".."));
});

test("an unsupported kind yields no URL", () => {
  assert.equal(upstream("admin", {}), null);
});

test("an unknown region yields no URL", () => {
  assert.equal(upstream("vehicles", { region: "mars" }), null);
});

test("no token means 401 and LocoNav is never called", async () => {
  let called = false;
  const r = await proxyRead("vehicles", {}, null, async () => { called = true; });
  assert.equal(r.status, 401);
  assert.equal(called, false);
});

test("a good read passes the token in the right header and returns the body", async () => {
  let seen = null;
  const r = await proxyRead("vehicles", {}, "tok123", async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify([{ vehicleId: "A" }]), { status: 200 });
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, [{ vehicleId: "A" }]);
  assert.equal(seen.init.headers["User-Authentication"], "tok123");
});

test("401 from LocoNav surfaces as 401, not a confusing 502", async () => {
  const r = await proxyRead("vehicles", {}, "bad", async () => new Response("no", { status: 401 }));
  assert.equal(r.status, 401);
  assert.match(r.body.error, /rejected/);
});

test("404 from LocoNav surfaces as 404 with the confirm hint", async () => {
  const r = await proxyRead("location", { vehicleId: "KDG 1" }, "t", async () => new Response("no", { status: 404 }));
  assert.equal(r.status, 404);
  assert.match(r.body.error, /SPOC/);
});

test("a network failure is 502, not a crash", async () => {
  const r = await proxyRead("vehicles", {}, "t", async () => { throw new Error("ECONNREFUSED"); });
  assert.equal(r.status, 502);
  assert.match(r.body.error, /unreachable/);
});

test("scrub removes the token from any response shape", () => {
  const body = { a: "prefix tok12345 suffix", list: ["tok12345"], nested: { t: "tok12345" } };
  const out = scrub(body, "tok12345");
  assert.equal(JSON.stringify(out).includes("tok12345"), false);
  assert.equal(out.a, "prefix [redacted] suffix");
});

test("a very short token is not string-replaced, so ordinary words survive", () => {
  // A 1-char token would turn "unsupported" into "unsuppor[redacted]ed".
  const out = scrub({ error: "unsupported LocoNav read" }, "t");
  assert.equal(out.error, "unsupported LocoNav read");
});

test("scrub leaves a response alone when there is no token", () => {
  const body = { a: "hello" };
  assert.deepEqual(scrub(body, null), body);
});

test("the global host is the documented one", () => {
  assert.equal(PROXY_HOSTS.global, "https://api.a.loconav.com");
});
