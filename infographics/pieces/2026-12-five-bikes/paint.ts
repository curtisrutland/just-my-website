import type { BikeName } from "./data";

/**
 * Each bike's own colours, from Curtis's photos (brief: Design). `main` is the frame; `accent` is a
 * second colour from its parts, drawn as a thin edge so no two bikes rest on one colour alone.
 * `candy` is see-through paint: it is drawn as a deep-to-bright fade along the bar. `chrome` is the
 * run of reflections across a polished tube, so it is drawn across the bar, edge to edge.
 */
export type Paint = { main: string; accent: string; candy?: [deep: string, bright: string]; chrome?: string[]; ink: string };

export const PAINT: Record<BikeName, Paint> = {
  Roscoe: { main: "#e5392c", accent: "#b98052", ink: "#0a0d0f" }, // red frame; tan sidewalls and grips
  Neuron: { main: "#a3cbd9", accent: "#667184", ink: "#0a0d0f" }, // ice blue front; slate rear
  "Fit 57": { main: "#931b2b", accent: "#dcb9b3", candy: ["#5e0b18", "#b3202f"], ink: "#ffffff" }, // trans ketchup; smoky pink grips
  Checkpoint: { main: "#7f9f86", accent: "#d18f35", ink: "#0a0d0f" }, // sage green frame; gum sidewalls
  "Model C": { main: "#c9cbc8", accent: "#7a7e87", chrome: ["#8d9192", "#fafaf7", "#c3c5c3", "#5f6466", "#d9dad7"], ink: "#0a0d0f" }, // chrome frame; grey tyres
};

/** The fill of a bar that runs left to right (`across`) or bottom to top (`up`). */
export const fill = (bike: BikeName, run: "across" | "up" = "across"): string => {
  const { main, candy, chrome } = PAINT[bike];
  if (chrome) return `linear-gradient(${run === "across" ? 180 : 90}deg, ${chrome.join(", ")})`;
  if (candy) return `linear-gradient(${run === "across" ? 90 : 0}deg, ${candy.join(", ")})`;
  return main;
};
