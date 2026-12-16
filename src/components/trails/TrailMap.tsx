"use client";

import { useEffect, useRef } from "react";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import type { TrailLine } from "@/lib/trails/types";
import { addBasemap, cssVar } from "../rides/basemap";

/**
 * A trail's line on the muted basemap, in the trail color, with its start (hollow) and end (solid)
 * so the marked direction reads at a glance. Leaflet loads at mount (it touches `window`).
 */
export function TrailMap({ line, height = 300 }: { line: TrailLine; height?: number }) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const key = `${line.lat.length}:${line.lat[0]}:${line.lon[line.lon.length - 1]}`;

  useEffect(() => {
    let cancelled = false;
    let map: Leaflet.Map | null = null;
    let stop: (() => void) | null = null;
    (async () => {
      const L = (await import("leaflet")).default;
      const el = elRef.current;
      if (cancelled || !el || line.lat.length < 2) return;
      map = L.map(el, { scrollWheelZoom: false, zoomControl: true });
      stop = addBasemap(L, map);
      const pts = line.lat.map((la, i) => [la, line.lon[i]] as [number, number]);
      map.fitBounds(L.latLngBounds(pts).pad(0.15));
      const color = cssVar(el, "--series-3", "#199e70");
      const bg = cssVar(el, "--color-bg", "#0a0d0f");
      L.polyline(pts, { color, weight: 4, opacity: 0.95, lineJoin: "round", lineCap: "round" }).addTo(map);
      L.circleMarker(pts[0], { radius: 6, color, weight: 2.5, fillColor: bg, fillOpacity: 1 }).bindTooltip("start (as marked)").addTo(map);
      L.circleMarker(pts[pts.length - 1], { radius: 5, color, weight: 1, fillColor: color, fillOpacity: 1 }).bindTooltip("end").addTo(map);
      setTimeout(() => map?.invalidateSize(), 200);
    })();
    return () => {
      cancelled = true;
      stop?.();
      map?.remove();
    };
    // The line only changes when it's replaced; the key captures that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return <div ref={elRef} style={{ height, border: "1px solid var(--color-border)", borderRadius: "var(--radius)", overflow: "hidden" }} />;
}
