/**
 * feed-ingest — turn any position feed into fleet-board input.
 *
 * A dispatcher's complaint is always the same: "the truck is somewhere, the
 * screen is empty." This module closes the gap without inventing anything.
 * A fix is stored only if it is valid and its coordinates are real; a vehicle
 * with no fix is kept on the board as "no position received", never dropped
 * and never pinned at a guess. LocoNav is one source of these fixes, a Traccar
 * server or a driver's phone is another — the board cannot tell the difference,
 * which is the point.
 */
import { parseWebhook, trackingState } from "./loconav.mjs";

export const FIX_LOG_LIMIT = 500;

const keyOf = (f) =>
  (f?.vehicleId ?? f?.id ?? f?.regNo ?? f?.registrationNumber ?? "").toString().trim() || null;

/**
 * Merge one webhook payload into the fleet. Returns { vehicles, fixes, fix,
 * added, reason } so a caller can tell the operator exactly what happened.
 * Pure: no storage, no clock beyond `now`, safe to unit-test.
 */
export function ingestFix(state = {}, payload = {}, { now = new Date() } = {}) {
  const vehicles = Array.isArray(state.vehicles) ? [...state.vehicles] : [];
  const fixes = { ...(state.fixes ?? {}) };

  let fix = null;
  try {
    // A caller may hand us a raw webhook payload or one already parsed by
    // parseWebhook. Re-parsing a parsed fix would lose its `at` (it carries an
    // ISO string, not an epoch), which would silently make every fix look fresh
    // — the exact lie this module exists to prevent. Detect and keep it.
    const looksParsed =
      payload &&
      typeof payload === "object" &&
      "valid" in payload &&
      ("at" in payload || "speedKph" in payload) &&
      !("timestamp" in payload) &&
      !("ts" in payload);
    fix = looksParsed ? payload : parseWebhook(payload ?? {});
  } catch {
    return { vehicles, fixes, fix: null, added: false, reason: "payload could not be read" };
  }

  const id = keyOf(fix);
  if (!id) return { vehicles, fixes, fix, added: false, reason: "payload carried no vehicle identifier" };
  if (!fix.valid) {
    return {
      vehicles,
      fixes,
      fix: { ...fix, vehicleId: id },
      added: false,
      reason: "payload carried no usable position (lat/lng missing or out of range)",
    };
  }

  // A vehicle seen for the first time joins the fleet. Its reg is the id when
  // the feed sends nothing better; the operator can rename it later.
  const known = vehicles.some((v) => keyOf({ vehicleId: v?.vehicleId ?? v?.id ?? v?.regNo }) === id);
  if (!known) vehicles.push({ vehicleId: id, regNo: id, source: "feed" });

  fixes[id] = {
    valid: true,
    lat: fix.lat,
    lng: fix.lng,
    at: fix.at ?? new Date(now).toISOString(),
    speedKph: fix.speedKph ?? null,
    vehicleId: id,
  };

  return { vehicles, fixes, fix: { ...fix, vehicleId: id }, added: true, reason: "position accepted" };
}

/** The board input for a stored fleet, with staleness computed at read time. */
export function boardInput(state = {}, { now = new Date(), staleMinutes = 15 } = {}) {
  return { vehicles: state.vehicles ?? [], fixes: state.fixes ?? {}, now, staleMinutes };
}

/** A dispatcher-readable line for one ingest result. */
export function ingestLine(result) {
  const id = result?.fix?.vehicleId ?? "vehicle";
  if (!result?.added) return `${id} not tracked — ${result?.reason ?? "rejected"}.`;
  const st = trackingState({ lastFix: { valid: true, lat: result.fix.lat, lng: result.fix.lng, at: result.fix.at } });
  return `${id} plotted at ${result.fix.lat.toFixed(4)}, ${result.fix.lng.toFixed(4)} — ${st.status}${result.fix.speedKph != null ? `, ${result.fix.speedKph} km/h` : ""}.`;
}

/** Trim an append-only fix history so storage cannot grow without bound. */
export function trimLog(log = [], limit = FIX_LOG_LIMIT) {
  const arr = Array.isArray(log) ? log : [];
  return arr.length <= limit ? arr : arr.slice(arr.length - limit);
}
