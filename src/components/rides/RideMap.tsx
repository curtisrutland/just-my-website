"use client";

import { useEffect, useRef } from "react";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import type { RideJumpView, RideStreamView } from "@/lib/rides/types";
import { addBasemap } from "./basemap";
import { jumpFt } from "./JumpsPanel";
import type { PlayheadPosition } from "./playback";

/**
 * The route map (Rides.dc.html §ROUTE): the GPS polyline in the accent color over muted CARTO
 * raster tiles (dark/light follows the site theme live). Leaflet is loaded dynamically at mount
 * — it touches `window` at import time, so it can never run during SSR. Rides without GPS never
 * render this component at all (the page omits the section).
 */

/** Split the track into runs that are inside or outside the cut ranges (the boundary point is shared). */
function trackRuns(stream: RideStreamView, cuts: { from: number; to: number }[]) {
  const { t, lat, lon } = stream.data;
  const runs: { cut: boolean; pts: [number, number][] }[] = [];
  if (!lat || !lon) return runs;
  for (let i = 0; i < t.length; i++) {
    if (lat[i] == null || lon[i] == null) continue;
    const p: [number, number] = [lat[i]!, lon[i]!];
    const cut = cuts.some((c) => t[i] >= c.from && t[i] < c.to);
    const last = runs[runs.length - 1];
    if (last && last.cut === cut) last.pts.push(p);
    else {
      if (last) last.pts.push(p);
      runs.push({ cut, pts: [p] });
    }
  }
  return runs;
}

export function RideMap({
  stream,
  playhead = null,
  cuts = [],
  jumps = [],
  selectedJump = null,
  onSelectJump,
  highlight = null,
}: {
  stream: RideStreamView;
  /** A stretch to light up (a trail being marked, or one the ride covered), in the trail color. */
  highlight?: { from: number; to: number } | null;
  /** Jumps (#162): solid markers, doubtful ones hollow and grey; clicking one selects it. */
  jumps?: RideJumpView[];
  selectedJump?: number | null;
  onSelectJump?: (index: number) => void;
  /** Cut ranges: drawn grey and dashed; the map frames the rest (the riding). */
  cuts?: { from: number; to: number }[];
  /** Playback position: the marker glides along the track; `stale` (a recording gap) dims it. */
  playhead?: PlayheadPosition | null;
}) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const highlightRef = useRef<Leaflet.Polyline | null>(null);
  const trailColorRef = useRef("#199e70");
  const LRef = useRef<typeof Leaflet | null>(null);
  const playMarkerRef = useRef<Leaflet.CircleMarker | null>(null);
  const trackRef = useRef<Leaflet.LayerGroup | null>(null);
  const jumpsRef = useRef<Leaflet.LayerGroup | null>(null);
  const jumpColorRef = useRef("#d95926");
  const txtRef = useRef("#e7eef1");
  const onSelectRef = useRef(onSelectJump);
  onSelectRef.current = onSelectJump;
  const accentRef = useRef("#3ad0d6");
  const mutedRef = useRef("#68777e");
  const cutsKey = JSON.stringify(cuts);

  const drawTrack = (L: typeof Leaflet, map: Leaflet.Map, ranges: { from: number; to: number }[]) => {
    trackRef.current?.remove();
    const group = L.layerGroup();
    for (const run of trackRuns(stream, ranges)) {
      if (run.pts.length < 2) continue;
      L.polyline(run.pts, run.cut
        ? { color: mutedRef.current, weight: 2.5, opacity: 0.8, dashArray: "5 6", lineJoin: "round" }
        : { color: accentRef.current, weight: 3, opacity: 0.95, lineJoin: "round" }).addTo(group);
    }
    group.addTo(map);
    trackRef.current = group;
  };

  /** The jump markers; the selected one is a halo (around the parked playhead) and is panned into view. Doubtful ones draw first, under the real ones. */
  const drawJumps = (L: typeof Leaflet, map: Leaflet.Map, selected: number | null) => {
    jumpsRef.current?.remove();
    const group = L.layerGroup();
    const order = jumps.map((j, i) => i).sort((a, b) => Number(jumps[b].doubtful) - Number(jumps[a].doubtful) || Number(a === selected) - Number(b === selected));
    for (const i of order) {
      const j = jumps[i];
      if (j.lat == null || j.lon == null) continue;
      const isSel = i === selected;
      const color = j.doubtful ? mutedRef.current : jumpColorRef.current;
      // Selected: a halo, because the playhead parks on the same spot and would hide a dot.
      const m = L.circleMarker([j.lat, j.lon], isSel
        ? { radius: 12, color: j.doubtful ? txtRef.current : color, weight: 2.5, fillColor: color, fillOpacity: 0.18 }
        : { radius: j.doubtful ? 4 : 5, color, weight: 1.5, fillColor: color, fillOpacity: j.doubtful ? 0 : 1 });
      const bits = [
        j.distanceMeters != null ? `${jumpFt(j.distanceMeters)} ft` : null,
        j.hangTimeSeconds != null ? `${j.hangTimeSeconds.toFixed(3)} s` : null,
        j.doubtful ? "roller?" : null,
      ].filter(Boolean);
      m.bindTooltip(`#${i + 1} · ${bits.join(" · ")}`, { direction: "top", offset: [0, -6] });
      m.on("click", () => onSelectRef.current?.(i));
      m.addTo(group);
      if (isSel && !map.getBounds().contains([j.lat, j.lon])) map.panTo([j.lat, j.lon]);
    }
    group.addTo(map);
    jumpsRef.current = group;
  };

  /** The highlighted stretch, drawn over the track; framed when it's out of view. */
  const drawHighlight = (L: typeof Leaflet, map: Leaflet.Map, range: { from: number; to: number } | null) => {
    highlightRef.current?.remove();
    highlightRef.current = null;
    if (!range) return;
    const { t, lat, lon } = stream.data;
    if (!lat || !lon) return;
    const pts: [number, number][] = [];
    for (let i = 0; i < t.length; i++) {
      if (t[i] >= range.from && t[i] <= range.to && lat[i] != null && lon[i] != null) pts.push([lat[i]!, lon[i]!]);
    }
    if (pts.length < 2) return;
    highlightRef.current = L.polyline(pts, { color: trailColorRef.current, weight: 6, opacity: 0.9, lineJoin: "round", lineCap: "round" }).addTo(map);
    const b = L.latLngBounds(pts);
    if (!map.getBounds().contains(b)) map.fitBounds(b.pad(0.3));
  };

  useEffect(() => {
    let cancelled = false;
    let stopBasemap: (() => void) | null = null;

    (async () => {
      const L = (await import("leaflet")).default;
      LRef.current = L;
      const el = elRef.current;
      if (cancelled || !el || mapRef.current) return;

      const lat = stream.data.lat;
      const lon = stream.data.lon;
      if (!lat || !lon) return;
      const pts: [number, number][] = [];
      for (let i = 0; i < lat.length; i++) {
        if (lat[i] != null && lon[i] != null) pts.push([lat[i]!, lon[i]!]);
      }
      if (pts.length === 0) return;

      const map = L.map(el, { scrollWheelZoom: false, zoomControl: true });
      mapRef.current = map;
      stopBasemap = addBasemap(L, map);

      const cs = getComputedStyle(el);
      const accent = (cs.getPropertyValue("--color-accent") || "#3ad0d6").trim();
      accentRef.current = accent;
      mutedRef.current = (cs.getPropertyValue("--color-text-muted") || "#68777e").trim();
      const bg = (cs.getPropertyValue("--color-bg") || "#0a0d0f").trim();
      const txt = (cs.getPropertyValue("--color-text") || "#e7eef1").trim();
      txtRef.current = txt;
      jumpColorRef.current = (cs.getPropertyValue("--series-2") || "#d95926").trim();
      trailColorRef.current = (cs.getPropertyValue("--series-3") || "#199e70").trim();
      // Frame the riding first (with cuts, the kept part: a drive home can be miles long). The
      // view has to exist before the track's layer group is added, or Leaflet clips against
      // bounds it doesn't have yet.
      const kept = trackRuns(stream, cuts).filter((r) => !r.cut).flatMap((r) => r.pts);
      map.fitBounds(L.latLngBounds(kept.length > 1 ? kept : pts).pad(0.12));
      drawTrack(L, map, cuts);
      L.circleMarker(pts[0], { radius: 5, color: accent, weight: 2, fillColor: bg, fillOpacity: 1 }).addTo(map);
      L.circleMarker(pts[pts.length - 1], { radius: 4, color: txt, weight: 1, fillColor: txt, fillOpacity: 1 }).addTo(map);
      drawHighlight(L, map, highlight);
      drawJumps(L, map, selectedJump);
      setTimeout(() => {
        if (mapRef.current === map) map.invalidateSize();
      }, 200);
    })();

    return () => {
      cancelled = true;
      stopBasemap?.();
      mapRef.current?.remove();
      mapRef.current = null;
      highlightRef.current = null;
      playMarkerRef.current = null;
      trackRef.current = null;
      jumpsRef.current = null;
    };
    // The stream is immutable for a given ride page; mount-once is intentional.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Redraw the track when the cuts change (the map itself stays; the framing doesn't jump).
  useEffect(() => {
    const L = LRef.current;
    const map = mapRef.current;
    if (L && map && trackRef.current) drawTrack(L, map, cuts);
    // drawTrack and cuts are captured fresh each render; cutsKey is the real dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cutsKey]);

  // Redraw the highlighted stretch when it changes.
  const highlightKey = highlight ? `${highlight.from}-${highlight.to}` : "";
  useEffect(() => {
    const L = LRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    drawHighlight(L, map, highlight);
    // Keep the jump markers on top of the new line.
    if (jumpsRef.current) drawJumps(L, map, selectedJump);
    // drawHighlight and highlight are captured fresh each render; the key is the real dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightKey]);

  // Redraw the jump markers when the selection (or the set, after a cut) changes.
  const jumpsKey = jumps.map((j) => j.offsetSeconds).join(",");
  useEffect(() => {
    const L = LRef.current;
    const map = mapRef.current;
    if (L && map && jumpsRef.current) drawJumps(L, map, selectedJump);
    // drawJumps and jumps are captured fresh each render; the key and selection are the real dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedJump, jumpsKey]);

  // The playback marker: created lazily on the first position, moved per frame (setLatLng is
  // cheap), dimmed while `stale` (held through a recording gap), removed when playback clears.
  useEffect(() => {
    const L = LRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    if (!playhead) {
      playMarkerRef.current?.remove();
      playMarkerRef.current = null;
      return;
    }
    const opacity = playhead.stale ? 0.35 : 1;
    if (!playMarkerRef.current) {
      playMarkerRef.current = L.circleMarker([playhead.lat, playhead.lon], {
        radius: 7,
        color: "#ffffff",
        weight: 2,
        fillColor: accentRef.current,
        fillOpacity: opacity,
        opacity,
      }).addTo(map);
    } else {
      playMarkerRef.current.setLatLng([playhead.lat, playhead.lon]);
      playMarkerRef.current.setStyle({ opacity, fillOpacity: opacity });
    }
  }, [playhead]);

  return <div ref={elRef} className="ride-map" style={{ height: 330, border: "1px solid var(--color-border)", borderRadius: "var(--radius)", overflow: "hidden" }} />;
}
