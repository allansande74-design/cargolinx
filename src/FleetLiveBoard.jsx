import { useEffect, useMemo, useState } from "react";
import {
  vehiclesViaProxy as loconavVehicles,
  locationViaProxy as loconavLocation,
  LoconavNotConfigured,
} from "../engine/loconav.mjs";
import { buildBoard, dispatchLine } from "../engine/fleet-board.mjs";
import { ingestFix, ingestLine, trimLog } from "../engine/feed-ingest.mjs";
import { kvGet, kvSet } from "./lib/db.js";
import FleetMap from "./FleetMap.jsx";

const FLEET_KEY = "cc_kv:fleet";

/**
 * FleetLiveBoard — the fleet as it actually is.
 *
 * Reads the vehicle list from LocoNav, asks for each vehicle's last position,
 * and hands the result to the board and the map. Every read is wrapped: a
 * failed position lookup becomes "no position" for that vehicle, never a
 * dropped vehicle and never an invented pin. Without a token the board still
 * renders and says, plainly, that nothing is being tracked.
 */
export default function FleetLiveBoard({ lonState, region = "global", feed = null }) {
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Feed-first: a stored fix from any source (pasted webhook, pushed GPS,
      // a partner's system) draws immediately, with no LocoNav token at all.
      const stored = (await kvGet(FLEET_KEY, null)) ?? null;

      if (!lonState?.configured) {
        if (stored && (stored.vehicles ?? []).length) {
          const board = buildBoard({
            vehicles: stored.vehicles,
            fixes: stored.fixes ?? {},
            now: new Date(),
          });
          if (cancelled) return;
          setRows(board.rows);
          setStatus("ready");
        } else {
          setRows([]);
          setStatus("untracked");
        }
        return;
      }

      setStatus("loading");
      setError("");
      try {
        // The token is held by the settings panel; read it back from storage.
        const saved = JSON.parse(localStorage.getItem("cc_kv:loconav") || "{}");
        const token = saved.token ?? null;
        if (!token) {
          setStatus("untracked");
          return;
        }
        const list = await loconavVehicles(token, { region, page: 1, pageSize: 100 });
        const vehicles = Array.isArray(list) ? list : list?.data ?? list?.vehicles ?? [];
        const fixes = {};
        await Promise.all(
          vehicles.map(async (v) => {
            const id = v?.vehicleId ?? v?.id ?? v?.regNo ?? null;
            if (id == null) return;
            try {
              const loc = await loconavLocation(token, id, { region });
              const p = loc?.location ?? loc?.data ?? loc;
              if (p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng))) {
                fixes[id] = {
                  valid: true,
                  lat: Number(p.lat),
                  lng: Number(p.lng),
                  at: p.at ?? p.timestamp ?? p.locationTime ?? null,
                  speedKph: p.speed ?? p.speedKph ?? null,
                  vehicleId: id,
                };
              }
            } catch {
              /* a failed position read leaves this vehicle with no fix, not a guessed one */
            }
          })
        );
        if (cancelled) return;
        const board = buildBoard({ vehicles, fixes: fixes });
        setRows(board.rows);
        setStatus("ready");
      } catch (err) {
        if (cancelled) return;
        setError(err.message);
        setStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [lonState?.configured, region, refresh, feed]);

  // A fix arriving from the desk's webhook box (or any feed) is merged into the
  // stored fleet, then the board is rebuilt. Nothing is invented: a rejected
  // payload leaves the fleet untouched and says why.
  useEffect(() => {
    if (!feed) return;
    let cancelled = false;
    (async () => {
      const stored = (await kvGet(FLEET_KEY, null)) ?? { vehicles: [], fixes: {}, log: [] };
      const result = ingestFix(stored, feed, { now: new Date() });
      const next = {
        vehicles: result.vehicles,
        fixes: result.fixes,
        log: trimLog([...(stored.log ?? []), { at: new Date().toISOString(), line: ingestLine(result) }]),
      };
      await kvSet(FLEET_KEY, next);
      if (cancelled) return;
      const board = buildBoard({ vehicles: next.vehicles, fixes: next.fixes, now: new Date() });
      setRows(board.rows);
      setStatus(board.rows.length ? "ready" : "untracked");
    })();
    return () => {
      cancelled = true;
    };
  }, [feed]);

  const board = useMemo(() => {
    const markers = rows.filter((r) => r.position);
    return {
      rows,
      markers,
      counts: {
        total: rows.length,
        live: rows.filter((r) => r.state === "live").length,
        stale: rows.filter((r) => r.state === "stale").length,
        none: rows.filter((r) => r.state === "none").length,
      },
    };
  }, [rows]);

  if (status === "untracked") {
    return (
      <div className="notice" style={{ marginTop: 12 }}>
        No position has been received yet. Paste a GPS payload below or connect a feed — the moment one real fix arrives the truck is drawn here. Until then there is nothing truthful to draw.
      </div>
    );
  }

  return (
    <div style={{ marginTop: 14 }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
        <div className="kpi">
          <div><span>Fleet</span><strong>{board.counts.total}</strong></div>
          <div><span>Live</span><strong>{board.counts.live}</strong></div>
          <div><span>Stale</span><strong>{board.counts.stale}</strong></div>
          <div><span>No fix</span><strong>{board.counts.none}</strong></div>
        </div>
        <button className="ghost" onClick={() => setRefresh((n) => n + 1)} disabled={status === "loading"}>
          {status === "loading" ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error && <div className="notice" style={{ marginBottom: 8 }}>Could not read the fleet: {error}</div>}

      <FleetMap markers={board.markers} selected={selected} onSelect={setSelected} />

      {board.rows.length > 0 && (
        <table className="lines" style={{ marginTop: 12 }}>
          <thead>
            <tr>
              <th>Vehicle</th>
              <th>Driver</th>
              <th>State</th>
              <th className="num">Age</th>
              <th>Dispatcher line</th>
            </tr>
          </thead>
          <tbody>
            {board.rows.map((r) => (
              <tr key={r.id ?? r.reg} onClick={() => setSelected(r)} style={{ cursor: "pointer" }}>
                <td>{r.reg}</td>
                <td>{r.driver ?? "—"}</td>
                <td><span className={`pill ${r.state === "live" ? "ok" : r.state === "stale" ? "warn" : ""}`}>{r.style.label}</span></td>
                <td className="num">{r.ageMinutes != null ? `${r.ageMinutes}m` : "—"}</td>
                <td className="hint">{dispatchLine(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
