import type * as Leaflet from "leaflet";

// CARTO requires a key on tile requests (keyless tiles come back watermarked "API KEY REQUIRED").
// It is public by nature — every tile URL carries it — hence NEXT_PUBLIC_, inlined at build time.
const CARTO_KEY = process.env.NEXT_PUBLIC_CARTO_BASEMAP_KEY;

/**
 * The muted CARTO basemap every map here uses, following the site theme live. It comes in two
 * layers: the map without labels, and the labels alone in their own pane, so a filter can lift just
 * the labels (CARTO draws them too faint to read: #868686 on #0e0e0e in dark) while roads and
 * buildings stay muted under the track. Returns the cleanup (stops following the theme).
 */
export function addBasemap(L: typeof Leaflet, map: Leaflet.Map): () => void {
  const theme = () => (document.documentElement.dataset.theme === "light" ? "light" : "dark");
  const tileUrl = (layer: "nolabels" | "only_labels") => {
    const key = CARTO_KEY ? `?key=${encodeURIComponent(CARTO_KEY)}` : "";
    return `https://{s}.basemaps.cartocdn.com/${theme()}_${layer}/{z}/{x}/{y}{r}.png${key}`;
  };
  const labelFilter = () => (theme() === "light" ? "brightness(0.5)" : "brightness(1.8)");

  const tiles = L.tileLayer(tileUrl("nolabels"), { subdomains: "abcd", maxZoom: 19, attribution: "© OpenStreetMap · © CARTO" }).addTo(map);
  // Above the base tiles (200), under the track (overlay pane, 400): the ride line stays on top.
  const labelPane = map.createPane("labels");
  labelPane.style.zIndex = "350";
  labelPane.style.pointerEvents = "none";
  labelPane.style.filter = labelFilter();
  const labels = L.tileLayer(tileUrl("only_labels"), { subdomains: "abcd", maxZoom: 19, pane: "labels" }).addTo(map);

  // Follow the site theme toggle live (ThemeToggle stamps data-theme on <html>).
  const observer = new MutationObserver(() => {
    tiles.setUrl(tileUrl("nolabels"));
    labels.setUrl(tileUrl("only_labels"));
    labelPane.style.filter = labelFilter();
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

/** A CSS custom property's value on an element, with a fallback. */
export const cssVar = (el: Element, name: string, fallback: string) => (getComputedStyle(el).getPropertyValue(name) || fallback).trim();
