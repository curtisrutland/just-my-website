"use client";

import { useEffect, useRef } from "react";
import type { RideJumpView } from "@/lib/rides/types";
import { hms, mph } from "./format";

const mono = "var(--font-mono)";
const FT = 3.280839895;

/** Meters → "9.9" (feet, 1 dp): jumps are a few feet, so whole feet would hide the difference. */
export const jumpFt = (m: number): string => (m * FT).toFixed(1);

/** The jump to name as "best": the longest real (not doubtful) one. */
export function bestJumpIndex(jumps: RideJumpView[]): number | null {
  let best: number | null = null;
  jumps.forEach((j, i) => {
    if (j.doubtful || j.distanceMeters == null) return;
    if (best == null || j.distanceMeters > jumps[best].distanceMeters!) best = i;
  });
  return best;
}

/**
 * The ride's jumps (#162): a count that keeps doubtful ones apart (the Edge counts rollers too),
 * the best jump, and the list. A row and its map marker select each other; selecting one moves the
 * playhead to that moment. Renders nothing for a ride without jumps.
 */
export function JumpsPanel({
  jumps,
  selected,
  onSelect,
}: {
  jumps: RideJumpView[];
  selected: number | null;
  onSelect: (index: number) => void;
}) {
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);
  useEffect(() => {
    if (selected != null) rowRefs.current[selected]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selected]);

  if (jumps.length === 0) return null;
  const real = jumps.filter((j) => !j.doubtful).length;
  const doubtful = jumps.length - real;
  const best = bestJumpIndex(jumps);
  const b = best != null ? jumps[best] : null;

  const th: React.CSSProperties = { fontFamily: mono, fontSize: 9, letterSpacing: "0.12em", color: "var(--color-text-muted)", fontWeight: 400, textAlign: "right", padding: "0 0 7px 14px" };
  const td: React.CSSProperties = { fontFamily: mono, fontSize: 12, fontVariantNumeric: "tabular-nums", textAlign: "right", padding: "6px 0 6px 14px" };
  const dash = "—";

  return (
    <section style={{ marginTop: 26 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", paddingBottom: 10, gap: 12, flexWrap: "wrap" }}>
        <span style={{ fontFamily: mono, fontSize: 9.5, letterSpacing: "0.14em", color: "var(--color-text-muted)" }}>JUMPS</span>
        <span style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)", fontVariantNumeric: "tabular-nums" }}>
          <span style={{ color: "var(--color-text)" }}>{real}</span> {real === 1 ? "jump" : "jumps"}
          {doubtful > 0 && ` · +${doubtful} doubtful`}
        </span>
      </div>

      {b && (
        <div style={{ fontFamily: mono, fontSize: 11, color: "var(--color-text-muted)", paddingBottom: 10 }}>
          best:{" "}
          <button onClick={() => onSelect(best!)} style={{ background: "none", border: "none", padding: 0, fontFamily: mono, fontSize: 11, color: "var(--series-2)", cursor: "pointer" }}>
            {jumpFt(b.distanceMeters!)} ft
            {b.hangTimeSeconds != null && ` · ${b.hangTimeSeconds.toFixed(3)} s air`}
            {b.score != null && ` · score ${Math.round(b.score)}`}
          </button>{" "}
          at {hms(b.offsetSeconds)}
        </div>
      )}

      <div style={{ maxHeight: 300, overflowY: "auto", border: "1px solid var(--color-border)", borderRadius: "var(--radius)", padding: "10px 14px 4px 4px" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th style={{ ...th, textAlign: "left" }}>#</th>
              <th style={th}>AT</th>
              <th style={th}>DISTANCE</th>
              <th style={th}>AIR</th>
              <th style={th}>SCORE</th>
              <th style={th}>SPEED</th>
              <th style={th} />
            </tr>
          </thead>
          <tbody>
            {jumps.map((j, i) => {
              const isSel = selected === i;
              return (
                <tr
                  key={`${j.offsetSeconds}-${i}`}
                  ref={(el) => {
                    rowRefs.current[i] = el;
                  }}
                  onClick={() => onSelect(i)}
                  style={{
                    cursor: "pointer",
                    color: j.doubtful ? "var(--color-text-muted)" : "var(--color-text)",
                    background: isSel ? "var(--band)" : "none",
                    borderTop: "1px solid var(--color-border)",
                  }}
                >
                  <td style={{ ...td, textAlign: "left", color: "var(--color-text-muted)" }}>{i + 1}</td>
                  <td style={td}>{hms(j.offsetSeconds)}</td>
                  <td style={td}>{j.distanceMeters != null ? `${jumpFt(j.distanceMeters)} ft` : dash}</td>
                  <td style={td}>{j.hangTimeSeconds != null ? `${j.hangTimeSeconds.toFixed(3)} s` : dash}</td>
                  <td style={td}>{j.score != null ? Math.round(j.score) : dash}</td>
                  <td style={td}>{j.speedMps != null ? `${mph(j.speedMps)} mph` : dash}</td>
                  <td style={{ ...td, fontSize: 9, letterSpacing: "0.1em", width: 64 }}>{j.doubtful ? "ROLLER?" : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {doubtful > 0 && (
        <div style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)", marginTop: 8 }}>
          doubtful: under 0.34 s of air or 5 mph. The Edge counts rollers as jumps; these stay out of the count and the best.
        </div>
      )}
    </section>
  );
}
