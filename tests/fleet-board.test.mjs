import test from "node:test";
import assert from "node:assert/strict";
import {
  boardRow, buildBoard, dispatchLine, fitView, HOME_VIEW, CORRIDOR_VIEWS, STATE_STYLE,
} from "../engine/fleet-board.mjs";

const NOW = new Date("2026-12-11T10:00:00Z");
const fixAt = (minsAgo) => ({
  valid: true,
  lat: -1.29,
  lng: 36.82,
  at: new Date(NOW.getTime() - minsAgo * 60000).toISOString(),
  vehicleId: "KDG 123A",
  speedKph: 54,
});

test("a fresh fix is live and green", () => {
  const r = boardRow({ regNo: "KDG 123A" }, fixAt(3), NOW);
  assert.equal(r.state, "live");
  assert.equal(r.style.colour, STATE_STYLE.live.colour);
  assert.deepEqual(r.position, { lat: -1.29, lng: 36.82 });
});

test("a fix older than 15 minutes is stale and amber, not live", () => {
  const r = boardRow({ regNo: "KDG 123A" }, fixAt(40), NOW);
  assert.equal(r.state, "stale");
  assert.equal(r.stale, true);
  assert.equal(r.style.colour, STATE_STYLE.stale.colour);
});

test("exactly at the threshold counts as fresh boundary check", () => {
  const r = boardRow({ regNo: "X" }, fixAt(15), NOW);
  assert.equal(r.state, "live", "15 minutes is the boundary, not past it");
  const r2 = boardRow({ regNo: "X" }, fixAt(16), NOW);
  assert.equal(r2.state, "stale");
});

test("no fix means no marker and no position — never 0,0", () => {
  const b = buildBoard({ vehicles: [{ regNo: "KDD 999X" }], fixes: {}, now: NOW });
  assert.equal(b.rows.length, 1);
  assert.equal(b.rows[0].state, "none");
  assert.equal(b.rows[0].position, null);
  assert.equal(b.markers.length, 0);
});

test("an invalid fix (out of range) is rejected like no fix", () => {
  const bad = { valid: false, lat: 999, lng: 999, at: NOW.toISOString() };
  const r = boardRow({ regNo: "Y" }, bad, NOW);
  assert.equal(r.state, "none");
  assert.equal(r.position, null);
});

test("board counts add up to the fleet size", () => {
  const vehicles = [
    { regNo: "A", vehicleId: "A" },
    { regNo: "B", vehicleId: "B" },
    { regNo: "C", vehicleId: "C" },
    { regNo: "D", vehicleId: "D" },
  ];
  const fixes = { A: fixAt(2), B: fixAt(60), C: { valid: true, lat: 1, lng: 1, at: NOW.toISOString() } };
  const b = buildBoard({ vehicles, fixes, now: NOW });
  assert.equal(b.counts.total, 4);
  assert.equal(b.counts.live, 2); // A fresh, C fresh
  assert.equal(b.counts.stale, 1); // B old
  assert.equal(b.counts.none, 1); // D none
  assert.equal(b.markers.length, 3);
});

test("dispatch line never calls a stale vehicle current", () => {
  const stale = boardRow({ regNo: "KDG 123A", driverName: "Otieno" }, fixAt(90), NOW);
  const line = dispatchLine(stale);
  assert.match(line, /stale/);
  assert.doesNotMatch(line, /live/);
  assert.match(line, /Otieno/);
});

test("dispatch line for a live vehicle states the age", () => {
  const live = boardRow({ regNo: "KDG 123A" }, fixAt(2), NOW);
  const line = dispatchLine(live);
  assert.match(line, /live/);
  assert.match(line, /2 minute/);
});

test("dispatch line with no position does not claim tracking", () => {
  const none = boardRow({ regNo: "KDD 999X" }, null, NOW);
  assert.match(dispatchLine(none), /no position/i);
});

test("fitView falls back to the corridor when there are no markers", () => {
  assert.deepEqual(fitView([], "KE"), CORRIDOR_VIEWS.KE);
  assert.deepEqual(fitView([], "UG"), CORRIDOR_VIEWS.UG);
  assert.deepEqual(fitView([], "ZZ"), HOME_VIEW, "unknown country falls back to home");
});

test("fitView with one marker centres on it and zooms in", () => {
  const b = buildBoard({ vehicles: [{ vehicleId: "A", regNo: "A" }], fixes: { A: fixAt(1) }, now: NOW });
  const v = fitView(b.markers, "KE");
  assert.equal(v.lat, -1.29);
  assert.equal(v.zoom, 13);
});

test("fitView with several markers returns a bounding box that contains them all", () => {
  const fixes = {
    A: { valid: true, lat: -1.0, lng: 36.0, at: NOW.toISOString() },
    B: { valid: true, lat: -2.0, lng: 38.0, at: NOW.toISOString() },
  };
  const b = buildBoard({ vehicles: [{ vehicleId: "A" }, { vehicleId: "B" }], fixes, now: NOW });
  const v = fitView(b.markers, "KE");
  assert.equal(v.lat, -1.5);
  assert.equal(v.lng, 37.0);
  assert.deepEqual(v.bounds, [[-2, 36], [-1, 38]]);
});
