import { test } from "node:test";
import assert from "node:assert/strict";
import { ingestFix, ingestLine, boardInput, trimLog } from "../engine/feed-ingest.mjs";
import { buildBoard } from "../engine/fleet-board.mjs";
import { parseWebhook as parseWebhookForTest } from "../engine/loconav.mjs";

const NOW = new Date("2026-12-12T12:00:00Z");
const good = { vehicleId: "KDG 123A", lat: -1.2921, lng: 36.8219, speed: 54, timestamp: Math.floor(NOW.getTime() / 1000) };

test("a real fix is accepted and the vehicle joins the fleet", () => {
  const r = ingestFix({}, good, { now: NOW });
  assert.equal(r.added, true);
  assert.equal(r.vehicles.length, 1);
  assert.equal(r.fixes["KDG 123A"].lat, -1.2921);
  assert.match(ingestLine(r), /plotted at -1\.2921/);
});

test("the board draws a live pin from an ingested fix — no LocoNav token involved", () => {
  const r = ingestFix({}, good, { now: NOW });
  const board = buildBoard({ ...boardInput(r, { now: NOW }) });
  assert.equal(board.counts.total, 1);
  assert.equal(board.counts.live, 1);
  assert.equal(board.markers.length, 1);
  assert.deepEqual(board.markers[0].position, { lat: -1.2921, lng: 36.8219 });
});

test("a payload with no coordinates is refused, not guessed", () => {
  const r = ingestFix({}, { vehicleId: "KBZ 999X" }, { now: NOW });
  assert.equal(r.added, false);
  assert.match(r.reason, /no usable position/);
  assert.equal((r.vehicles ?? []).length, 0, "an untracked vehicle is not invented");
});

test("out-of-range coordinates are refused", () => {
  const r = ingestFix({}, { vehicleId: "X", lat: 999, lng: 36 }, { now: NOW });
  assert.equal(r.added, false);
});

test("a payload with no vehicle id is refused", () => {
  const r = ingestFix({}, { lat: -1.2, lng: 36.8 }, { now: NOW });
  assert.equal(r.added, false);
  assert.match(r.reason, /no vehicle identifier/);
});

test("a second fix for the same truck updates it, it does not duplicate", () => {
  const a = ingestFix({}, good, { now: NOW });
  const b = ingestFix(a, { ...good, lat: 0.3476, lng: 32.5825 }, { now: NOW });
  assert.equal(b.vehicles.length, 1);
  assert.equal(b.fixes["KDG 123A"].lat, 0.3476);
});

test("an old fix is plotted but marked stale, never presented as live", () => {
  const old = { ...good, timestamp: Math.floor((NOW.getTime() - 9 * 3600 * 1000) / 1000) };
  const r = ingestFix({}, old, { now: NOW });
  const board = buildBoard({ ...boardInput(r, { now: NOW }) });
  assert.equal(board.counts.stale, 1);
  assert.equal(board.counts.live, 0);
  assert.match(board.rows[0].detail, /do not present this as live/i);
});

test("a vehicle with a fix and one without both stay on the board", () => {
  let s = ingestFix({}, good, { now: NOW });
  s.vehicles.push({ vehicleId: "T 789C", regNo: "T 789C" }); // known, no fix
  const board = buildBoard({ ...boardInput(s, { now: NOW }) });
  assert.equal(board.counts.total, 2);
  assert.equal(board.counts.live, 1);
  assert.equal(board.counts.none, 1);
  assert.equal(board.markers.length, 1, "no pin for the vehicle with no position");
});

test("the fix log is bounded", () => {
  const big = Array.from({ length: 610 }, (_, i) => i);
  assert.equal(trimLog(big).length, 500);
  assert.equal(trimLog(big)[499], 609, "keeps the newest");
});

test("REGRESSION: an already-parsed fix keeps its old timestamp (not re-stamped as now)", () => {
  const oldIso = "2026-12-12T01:00:00.000Z";
  const parsed = {
    valid: true,
    vehicleId: "T 789C",
    lat: -4.0435,
    lng: 39.6682,
    speedKph: 0,
    at: oldIso,
  };
  const r = ingestFix({}, parsed, { now: NOW });
  assert.equal(r.added, true);
  assert.equal(r.fixes["T 789C"].at, oldIso, "the feed's own time survives ingestion");
  const board = buildBoard({ ...boardInput(r, { now: NOW }) });
  assert.equal(board.counts.stale, 1, "an 11-hour-old fix is stale, not live");
  assert.equal(board.counts.live, 0);
});

test("a raw webhook payload and its parsed form give the same board state", () => {
  const ts = Math.floor((NOW.getTime() - 9 * 3600 * 1000) / 1000);
  const raw = { vehicleId: "KDG 123A", lat: -1.2921, lng: 36.8219, speed: 54, timestamp: ts };
  const fromRaw = ingestFix({}, raw, { now: NOW });
  const fromParsed = ingestFix({}, parseWebhookForTest(raw), { now: NOW });
  assert.equal(fromRaw.fixes["KDG 123A"].at, fromParsed.fixes["KDG 123A"].at);
  assert.equal(fromRaw.fixes["KDG 123A"].at, "2026-12-12T03:00:00.000Z");
});
