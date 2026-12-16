import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { STATE_STYLE, fitView, dispatchLine } from "../engine/fleet-board.mjs";

/**
 * FleetMap — a Leaflet map that draws a pin only where the fleet board says
 * there is a real position. Nothing is guessed: no fix, no pin.
 *
 * Tiles come from OpenStreetMap. The map works offline for the pins (they are
 * coordinates we hold) even if the basemap tiles cannot load; a grey canvas with
 * correct pins is honest, a made-up map is not.
 */
export default function FleetMap({ markers = [], country = "KE", selected = null, onSelect = () => {} }) {
  const hostRef = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);

  useEffect(() => {
    if (!hostRef.current || mapRef.current) return;
    const view = fitView(markers, country);
    const map = L.map(hostRef.current, { zoomControl: true, attributionControl: true });
    if (view.bounds) map.fitBounds(view.bounds, { padding: [30, 30] });
    else map.setView([view.lat, view.lng], view.zoom ?? 11);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap contributors",
    }).addTo(map);
    mapRef.current = map;
    layerRef.current = L.layerGroup().addTo(map);

    // The desk mounts this map inside a tab that is hidden at first paint, so
    // Leaflet measures a zero-size container and draws every pin at the origin.
    // Invalidate once the element has real dimensions, and again on resize.
    const fixSize = () => {
      if (!hostRef.current) return;
      const w = hostRef.current.clientWidth;
      const h = hostRef.current.clientHeight;
      if (w > 0 && h > 0) map.invalidateSize({ animate: false });
    };
    const raf = requestAnimationFrame(fixSize);
    const t = setTimeout(fixSize, 250);
    let ro = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(fixSize);
      ro.observe(hostRef.current);
    } else {
      window.addEventListener("resize", fixSize);
    }

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
      if (ro) ro.disconnect();
      else window.removeEventListener("resize", fixSize);
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();

    for (const m of markers) {
      if (!m.position) continue;
      const colour = m.style?.colour ?? STATE_STYLE.none.colour;
      const isSel = selected && selected.id === m.id;
      const marker = L.circleMarker([m.position.lat, m.position.lng], {
        radius: isSel ? 10 : 7,
        color: colour,
        weight: isSel ? 3 : 2,
        fillColor: colour,
        fillOpacity: 0.85,
      }).addTo(layer);
      marker.bindPopup(
        `<strong>${escapeHtml(String(m.reg ?? m.id ?? "vehicle"))}</strong><br/>` +
        `${escapeHtml(dispatchLine(m))}`
      );
      marker.on("click", () => onSelect(m));
    }

    const view = fitView(markers, country);
    if (view.bounds) map.fitBounds(view.bounds, { padding: [30, 30] });
    else if (markers.length === 1) map.setView([view.lat, view.lng], 13);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(markers.map((m) => [m.id, m.position, m.state])), country, selected?.id]);

  return (
    <div style={{ position: "relative" }}>
      <div ref={hostRef} style={{ height: 380, width: "100%", borderRadius: 8, overflow: "hidden", background: "#eef1f5" }} />
      {markers.length === 0 && (
        <div
          style={{
            position: "absolute", inset: 0, display: "flex", alignItems: "center",
            justifyContent: "center", pointerEvents: "none",
          }}
        >
          <div className="notice" style={{ maxWidth: 340, textAlign: "center" }}>
            No vehicle has reported a position. The map stays blank rather than showing a guessed location.
          </div>
        </div>
      )}
      <StyleLegend />
    </div>
  );
}

function StyleLegend() {
  const items = [
    ["live", "Updated within 15 minutes"],
    ["stale", "Last fix is old — do not quote as current"],
    ["none", "No fix received"],
  ];
  return (
    <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginTop: 8 }}>
      {items.map(([k, text]) => (
        <span key={k} className="hint" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 11, height: 11, borderRadius: 999, background: STATE_STYLE[k].colour, display: "inline-block" }} />
          {text}
        </span>
      ))}
    </div>
  );
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
