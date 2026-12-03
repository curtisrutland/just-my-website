"use client";

import Link from "next/link";
import { useState } from "react";

const mono = "var(--font-mono)";

export type BarSeries = { label: string; color: string };

export type BarBucket = {
  /** Tooltip heading ("Tue Nov 4", "October 2026", "Zone 2 · 106–125 bpm"). */
  label: string;
  /** Axis label under the column; omit to leave that column unlabelled. */
  tick?: string;
  /** One value per series, in display units (mi, h, ft, rides), so the axis reads in them too. */
  values: number[];
  /** The same values, formatted for the tooltip. */
  display: string[];
  /** The column total, formatted; a single-series chart may leave it out. */
  total?: string;
  /** Extra tooltip line ("3 rides"). */
  note?: string;
  /** Where clicking the column goes (e.g. the month it stands for). */
  href?: string;
};

/** A round axis maximum and two or three gridlines under it. */
function niceTicks(max: number): number[] {
  if (max <= 0) return [1];
  const raw = max / 3;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const ticks: number[] = [];
  for (let v = step; v < max + step; v += step) ticks.push(Number(v.toPrecision(6)));
  return ticks;
}

const tickLabel = (v: number) => (Number.isInteger(v) ? v.toLocaleString("en-US") : v.toFixed(1));

/**
 * Stacked columns in plain HTML (no chart library): one column per bucket, segments in series
 * order from the baseline up, a 2px surface gap between segments, the top end rounded. Hovering
 * (or tapping) a column shows its numbers; the axis gridlines stay recessive. With one series there
 * is no legend: the section title names it.
 */
export function StackedBars({
  series,
  buckets,
  unit,
  height = 168,
  legend = series.length > 1,
}: {
  series: BarSeries[];
  buckets: BarBucket[];
  /** The axis unit, shown once beside the top gridline ("mi", "h", "ft"). */
  unit?: string;
  height?: number;
  legend?: boolean;
}) {
  const [active, setActive] = useState<number | null>(null);
  const totals = buckets.map((b) => b.values.reduce((a, v) => a + v, 0));
  const ticks = niceTicks(Math.max(0, ...totals));
  const top = ticks[ticks.length - 1];
  const hovered = active == null ? null : buckets[active];
  const many = buckets.length > 16;

  return (
    <div>
      {legend && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", paddingBottom: 12 }}>
          {series.map((s) => (
            <span key={s.label} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)" }}>
              <span style={{ width: 9, height: 9, borderRadius: 2, background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      )}

      <div style={{ position: "relative", height, marginLeft: 30 }} onMouseLeave={() => setActive(null)}>
        {/* gridlines: recessive, labelled on the left */}
        {[0, ...ticks].map((t) => (
          <div key={t} style={{ position: "absolute", left: 0, right: 0, bottom: `${(t / top) * 100}%`, borderTop: `1px ${t === 0 ? "solid" : "dashed"} var(--color-border)` }}>
            {t > 0 && (
              <span style={{ position: "absolute", right: "100%", marginRight: 6, top: -7, fontFamily: mono, fontSize: 9.5, color: "var(--color-text-muted)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                {tickLabel(t)}
                {t === top && unit ? ` ${unit}` : ""}
              </span>
            )}
          </div>
        ))}

        {/* columns */}
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "stretch", gap: many ? 2 : 6 }}>
          {buckets.map((b, i) => {
            const column = (
              <div
                style={{ position: "relative", height: "100%", display: "flex", flexDirection: "column-reverse", cursor: b.href ? "pointer" : "default" }}
                onMouseEnter={() => setActive(i)}
                onClick={() => setActive(i)}
              >
                {b.values.map((v, s) => {
                  if (v <= 0) return null;
                  const isTop = b.values.slice(s + 1).every((x) => x <= 0);
                  return (
                    <div
                      key={s}
                      style={{
                        height: `${(v / top) * 100}%`,
                        background: series[s].color,
                        borderTop: isTop ? "none" : "2px solid var(--color-surface)",
                        borderRadius: isTop ? (many ? "2px 2px 0 0" : "4px 4px 0 0") : 0,
                        boxSizing: "border-box",
                        opacity: active == null || active === i ? 1 : 0.45,
                        transition: "opacity 0.1s",
                      }}
                    />
                  );
                })}
              </div>
            );
            return (
              <div key={i} style={{ flex: "1 1 0", minWidth: 0, height: "100%" }}>
                {b.href ? (
                  <Link href={b.href} scroll={false} style={{ display: "block", height: "100%" }} aria-label={b.label}>
                    {column}
                  </Link>
                ) : (
                  column
                )}
              </div>
            );
          })}
        </div>

        {/* tooltip */}
        {hovered && active != null && (
          <div
            style={{
              position: "absolute",
              bottom: "100%",
              marginBottom: 6,
              left: `clamp(0px, calc(${((active + 0.5) / buckets.length) * 100}% - 90px), calc(100% - 180px))`,
              width: 180,
              background: "var(--color-surface-raised)",
              border: "1px solid var(--color-border)",
              borderRadius: "var(--radius)",
              padding: "8px 10px",
              pointerEvents: "none",
              zIndex: 2,
              boxShadow: "0 4px 14px rgba(0,0,0,0.25)",
            }}
          >
            <div style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text)", fontWeight: 600, paddingBottom: 5 }}>{hovered.label}</div>
            {series.map((s, k) =>
              hovered.values[k] > 0 || series.length === 1 ? (
                <div key={s.label} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)", lineHeight: 1.7 }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                    {series.length > 1 && <span style={{ width: 8, height: 8, borderRadius: 2, background: s.color, flex: "none" }} />}
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{series.length > 1 ? s.label : ""}</span>
                  </span>
                  <span style={{ color: "var(--color-text)", fontVariantNumeric: "tabular-nums" }}>{hovered.display[k]}</span>
                </div>
              ) : null
            )}
            {series.length > 1 && hovered.total && (
              <div style={{ display: "flex", justifyContent: "space-between", fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)", borderTop: "1px solid var(--color-border)", marginTop: 4, paddingTop: 4 }}>
                <span>total</span>
                <span style={{ color: "var(--color-text)", fontVariantNumeric: "tabular-nums" }}>{hovered.total}</span>
              </div>
            )}
            {hovered.note && <div style={{ fontFamily: mono, fontSize: 10, color: "var(--color-text-muted)", paddingTop: 3 }}>{hovered.note}</div>}
          </div>
        )}
      </div>

      {/* x ticks */}
      <div style={{ display: "flex", gap: many ? 2 : 6, marginLeft: 30, paddingTop: 6 }}>
        {buckets.map((b, i) => (
          <div key={i} style={{ flex: "1 1 0", minWidth: 0, textAlign: "center", fontFamily: mono, fontSize: 9.5, color: "var(--color-text-muted)", whiteSpace: "nowrap", overflow: "visible" }}>
            {b.tick ?? ""}
          </div>
        ))}
      </div>
    </div>
  );
}
