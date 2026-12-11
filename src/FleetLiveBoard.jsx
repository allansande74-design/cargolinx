import { useEffect, useMemo, useState } from "react";
import {
  config as loconavConfig,
  vehicles as loconavVehicles,
  currentLocation as loconavLocation,
} from "../engine/loconav.mjs";
import { buildBoard, dispatchLine } from "../engine/fleet-board.mjs";
import FleetMap from "./FleetMap.jsx";

/**
 * FleetLiveBoard — the fleet as it actually is.
 *
 * Reads the vehicle list from LocoNav, asks for each vehicle's last position,
 * and hands the result to the board and the map. Every read is wrapped: a
 * failed position lookup becomes "no position" for that vehicle, never a
 * dropped vehicle and never an invented pin. Without a token the board still
 * renders and says, plainly, that nothing is being tracked.
 */
export default function FleetLiveBoard({ lonState, region = "global" }) {
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState("idle");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!lonState?.configured) {
      setRows([]);
      setStatus("untracked");
      return;
    }
    let cancelled = false;
    (async () => {
      setStatus("loading");
      setError("");
      try {
        const cfg = loconavConfig({ region });
        // The token is held by the settings panel; read it back from storage.
        const saved = JSON.parse(localStorage.getItem("cc_kv:loconav") || "{}");
        const withToken = { ...cfg, token: saved.token ?? null, configured: Boolean(saved.token) };
        if (!withToken.token) {
          setStatus("untracked");
          return;
        }
        const list = await loconavVehicles(withToken, { page: 1, pageSize: 100 });
        const vehicles = Array.isArray(list) ? list : list?.data ?? list?.vehicles ?? [];
        const fixes = {};
        await Promise.all(
          vehicles.map(async (v) => {
            const id = v?.vehicleId ?? v?.id ?? v?.regNo ?? null;
            if (id == null) return;
            try {
              const loc = await loconavLocation(withToken, id);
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
  }, [lonState?.configured, region, refresh]);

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
        No LocoNav token yet. The fleet board will populate the moment a token is entered above — until then there is nothing truthful to draw.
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
