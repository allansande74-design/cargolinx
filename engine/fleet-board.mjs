/**
 * Fleet live board — turns LocoNav vehicles and their last fixes into what a map
 * can draw, and decides what the dispatcher is allowed to be told.
 *
 * The rule this module exists to enforce: a marker is only drawn when a fix is
 * valid, and it is only coloured green when that fix is fresh. A vehicle with no
 * fix gets no pin — never a pin at (0,0), never a pin at the depot guessed from
 * its last known route. Staleness is measured, not assumed.
 */

import { trackingState } from "./loconav.mjs";

/** Kenya/East Africa default view when the fleet is empty. */
export const HOME_VIEW = { lat: -1.2921, lng: 36.8219, zoom: 11 };

/** Countries an Altovex lane can touch, with a sensible map centre. */
export const CORRIDOR_VIEWS = {
  KE: { lat: -1.2921, lng: 36.8219, zoom: 9 },
  UG: { lat: 0.3476, lng: 32.5825, zoom: 9 },
  TZ: { lat: -6.7924, lng: 39.2083, zoom: 9 },
  RW: { lat: -1.9441, lng: 30.0619, zoom: 9 },
  BI: { lat: -3.3614, lng: 29.3599, zoom: 9 },
  SS: { lat: 4.8594, lng: 31.5713, zoom: 8 },
  CD: { lat: -4.4419, lng: 15.2663, zoom: 7 },
};

/**
 * Colours carry meaning, so they are named for the meaning, not the hex.
 * green  = fresh fix, act on it
 * amber  = a fix exists but is stale; do not present as live
 * grey   = no fix; the vehicle is on the list but has no position
 */
export const STATE_STYLE = {
  live: { colour: "#1f9d55", label: "live" },
  stale: { colour: "#d97706", label: "position stale" },
  none: { colour: "#6b7280", label: "no position" },
};

/**
 * Reduce one vehicle record + its last fix into a board row.
 * Accepts the several shapes LocoNav and fleet installs actually return.
 */
export function boardRow(vehicle, lastFix = null, now = new Date(), staleMinutes = 15) {
  const v = vehicle ?? {};
  const id =
    v.vehicleId ?? v.id ?? v.vehicle_id ?? v.regNo ?? v.registrationNumber ?? null;
  const reg =
    v.regNo ?? v.registrationNumber ?? v.registration ?? v.name ?? v.vehicleName ?? id;
  const state = trackingState({ lastFix, now, staleMinutes });
  const kind = state.status === "live" ? "live" : state.status === "position stale" ? "stale" : "none";
  return {
    id,
    reg,
    driver: v.driverName ?? v.driver ?? v.driver?.name ?? null,
    state: kind,
    style: STATE_STYLE[kind],
    position: state.position ?? null,
    speedKph: state.speedKph ?? null,
    ageMinutes: state.ageMinutes ?? null,
    detail: state.detail,
    stale: state.stale,
  };
}

/**
 * Build the whole board. Rows keep fleet order so the map legend and the table
 * agree; markers exclude any row without a position.
 */
export function buildBoard({ vehicles = [], fixes = {}, now = new Date(), staleMinutes = 15 } = {}) {
  const byVehicle = fixes ?? {};
  const rows = (vehicles ?? []).map((v) => {
    const id = v?.vehicleId ?? v?.id ?? v?.vehicle_id ?? v?.regNo ?? null;
    return boardRow(v, id != null ? byVehicle[id] ?? null : null, now, staleMinutes);
  });
  const markers = rows.filter((r) => r.position);
  const counts = {
    total: rows.length,
    live: rows.filter((r) => r.state === "live").length,
    stale: rows.filter((r) => r.state === "stale").length,
    none: rows.filter((r) => r.state === "none").length,
  };
  return { rows, markers, counts, view: HOME_VIEW };
}

/**
 * The line a dispatcher reads out to a client. It refuses to say "live" for a
 * vehicle with no fresh fix, which is the whole point of the board.
 */
export function dispatchLine(row) {
  if (!row) return "No vehicle selected.";
  const who = `${row.reg}${row.driver ? ` (${row.driver})` : ""}`;
  if (row.state === "live") {
    const speed = row.speedKph != null ? `, ${Math.round(row.speedKph)} km/h` : "";
    return `${who}: live, updated ${row.ageMinutes} minute(s) ago${speed}.`;
  }
  if (row.state === "stale") {
    return `${who}: last fix ${row.ageMinutes} minutes old — position stale, do not quote it as current.`;
  }
  return `${who}: no position received — tracking not confirmed for this vehicle.`;
}

/**
 * Fit the map to whatever the board actually has. With one pin, centre on it;
 * with none, fall back to the corridor view, never to an invented location.
 */
export function fitView(markers, country = "KE") {
  const pts = (markers ?? []).filter((m) => m.position);
  if (pts.length === 0) return CORRIDOR_VIEWS[country] ?? HOME_VIEW;
  if (pts.length === 1) return { lat: pts[0].position.lat, lng: pts[0].position.lng, zoom: 13 };
  const lats = pts.map((p) => p.position.lat);
  const lngs = pts.map((p) => p.position.lng);
  return {
    lat: (Math.min(...lats) + Math.max(...lats)) / 2,
    lng: (Math.min(...lngs) + Math.max(...lngs)) / 2,
    bounds: [
      [Math.min(...lats), Math.min(...lngs)],
      [Math.max(...lats), Math.max(...lngs)],
    ],
  };
}
