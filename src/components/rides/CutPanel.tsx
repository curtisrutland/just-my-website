"use client";

import { useState, useTransition } from "react";
import type { Cut } from "@/lib/rides/cuts";
import type { CutView, RideStreamView } from "@/lib/rides/types";
import { hms, mi, mph } from "./format";

const mono = "var(--font-mono)";
const REASONS: Cut["reason"][] = ["drive", "walk", "other"];

/** A range of the ride being shown on the charts: a cut, the detector's suggestion, or one being picked. */
export type Shade = { from: number; to: number; kind: "cut" | "suggested" | "pending" | "trail" };

/** Distance and top speed of a range of the stream, for the banner and the cut list. */
function rangeStats(stream: RideStreamView | null, from: number, to: number) {
  if (!stream) return null;
  const { t, distance, speed } = stream.data;
  let d0: number | null = null;
  let d1: number | null = null;
  let top = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] < from || t[i] >= to) continue;
    const d = distance?.[i];
    if (d != null) {
      if (d0 == null) d0 = d;
      d1 = d;
    }
    top = Math.max(top, speed?.[i] ?? 0);
  }
  return { meters: d0 != null && d1 != null ? Math.max(0, d1 - d0) : null, topMps: top || null };
}

/**
 * Cuts on the ride page (docs/archive/ride-cuts-spec.md): the detector's suggestion with "Cut it" and
 * "Not a drive", the ride's cuts with remove, and "Cut a range" that takes its start and end from
 * the playback scrubber. Every change replaces the whole set through `setCuts`; the server
 * recomputes the ride's numbers from the raw file and the page refreshes.
 */
export function CutPanel({
  stream,
  duration,
  cuts,
  suggested,
  playheadT,
  setCuts,
  onPending,
}: {
  stream: RideStreamView | null;
  /** The recording's length in seconds (the end of a cut "to the end"). */
  duration: number;
  /** The ride's cuts: null = never reviewed, [] = reviewed with nothing cut. */
  cuts: CutView[] | null;
  suggested: CutView[];
  /** The playback position, for "start here" / "end here". */
  playheadT: number | null;
  setCuts?: (cuts: Cut[] | null) => Promise<{ error?: string }>;
  /** The range being picked, so the charts can show it. */
  onPending: (range: { from: number; to: number } | null) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(duration);
  const [reason, setReason] = useState<Cut["reason"]>("drive");

  const current: Cut[] = (cuts ?? []).map((c) => ({ ...c }));
  const save = (next: Cut[] | null) => {
    if (!setCuts) return;
    setError(null);
    startTransition(async () => {
      const r = await setCuts(next);
      if (r.error) setError(r.error);
      else {
        setPicking(false);
        onPending(null);
      }
    });
  };

  const atEnd = (s: number) => s >= duration - 1;
  const span = (c: { startSeconds: number; endSeconds: number }) => `${hms(c.startSeconds)} → ${atEnd(c.endSeconds) ? "end" : hms(c.endSeconds)}`;
  const facts = (c: { startSeconds: number; endSeconds: number }) => {
    const s = rangeStats(stream, c.startSeconds, c.endSeconds);
    return [s?.meters != null ? `${mi(s.meters)} mi` : null, s?.topMps ? `up to ${mph(s.topMps)} mph` : null].filter(Boolean).join(" at ");
  };

  const startPicking = () => {
    const a = Math.max(0, Math.min(playheadT ?? 0, duration - 10));
    setFrom(a);
    setTo(duration);
    setReason("drive");
    setPicking(true);
    onPending({ from: a, to: duration });
  };
  const setRange = (a: number, b: number) => {
    setFrom(a);
    setTo(b);
    onPending({ from: Math.min(a, b), to: Math.max(a, b) });
  };

  const button = (label: string, onClick: () => void, tone: "accent" | "muted" | "warning" = "muted", disabled = false) => (
    <button
      onClick={onClick}
      disabled={pending || disabled}
      style={{
        background: tone === "accent" ? "var(--band)" : "none",
        border: `1px solid ${tone === "accent" ? "var(--color-accent)" : tone === "warning" ? "var(--color-warning)" : "var(--color-border)"}`,
        borderRadius: "var(--radius)",
        color: tone === "accent" ? "var(--color-accent)" : tone === "warning" ? "var(--color-warning)" : "var(--color-text-muted)",
        fontFamily: mono,
        fontSize: 11,
        padding: "5px 10px",
        cursor: pending || disabled ? "default" : "pointer",
        opacity: pending || disabled ? 0.55 : 1,
        whiteSpace: "nowrap",
      }}
    >
      {label}
    </button>
  );

  const row = { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" as const };

  return (
    <section style={{ marginTop: 14, border: "1px solid var(--color-border)", borderRadius: "var(--radius)", background: "var(--color-surface)", padding: "12px 16px" }}>
      <div style={{ ...row, justifyContent: "space-between", paddingBottom: suggested.length || current.length || picking ? 10 : 0 }}>
        <span style={{ fontFamily: mono, fontSize: 9.5, letterSpacing: "0.14em", color: "var(--color-text-muted)" }}>CUTS</span>
        <span style={row}>
          <span style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)" }}>
            {current.length ? "the numbers above leave these out" : cuts == null ? "parts of a recording that weren't riding" : "reviewed · nothing cut"}
          </span>
          {!picking && setCuts && button("cut a range", startPicking)}
        </span>
      </div>

      {/* the detector's suggestion */}
      {suggested.map((s) => (
        <div key={s.startSeconds} style={{ ...row, justifyContent: "space-between", border: "1px dashed var(--color-warning)", borderRadius: "var(--radius)", padding: "8px 10px", marginBottom: 8 }}>
          <span style={{ fontFamily: mono, fontSize: 11.5, color: "var(--color-text)" }}>
            looks like a drive · {span(s)}
            {facts(s) ? ` · ${facts(s)}` : ""}
          </span>
          {setCuts && (
            <span style={row}>
              {button("cut it", () => save([...current, { startSeconds: s.startSeconds, endSeconds: s.endSeconds, reason: "drive" }]), "warning")}
              {button("not a drive", () => save(current))}
            </span>
          )}
        </div>
      ))}

      {/* the ride's cuts */}
      {current.map((c, i) => (
        <div key={`${c.startSeconds}-${c.endSeconds}`} style={{ ...row, justifyContent: "space-between", padding: "6px 0", borderTop: i ? "1px solid var(--color-border)" : "none" }}>
          <span style={{ fontFamily: mono, fontSize: 11.5, color: "var(--color-text)", fontVariantNumeric: "tabular-nums" }}>
            {c.reason} · {span(c)}
            {facts(c) ? <span style={{ color: "var(--color-text-muted)" }}> · {facts(c)}</span> : null}
          </span>
          {setCuts && button("remove", () => save(current.filter((_, k) => k !== i)))}
        </div>
      ))}

      {/* cutting a range by hand, from the playback scrubber */}
      {picking && (
        <div style={{ borderTop: current.length || suggested.length ? "1px solid var(--color-border)" : "none", paddingTop: current.length || suggested.length ? 10 : 0 }}>
          <div style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)", paddingBottom: 8 }}>
            scrub or play to a moment, then set the start or end there
          </div>
          <div style={{ ...row, paddingBottom: 8 }}>
            <span style={{ fontFamily: mono, fontSize: 11.5, color: "var(--color-text)", fontVariantNumeric: "tabular-nums", minWidth: 150 }}>
              {span({ startSeconds: Math.min(from, to), endSeconds: Math.max(from, to) })}
            </span>
            {button("start here", () => setRange(playheadT ?? 0, to), "muted", playheadT == null)}
            {button("end here", () => setRange(from, playheadT ?? duration), "muted", playheadT == null)}
            {button("to the end", () => setRange(from, duration))}
          </div>
          <div style={row}>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value as Cut["reason"])}
              style={{ background: "var(--color-surface-raised)", color: "var(--color-text)", border: "1px solid var(--color-border)", borderRadius: "var(--radius)", fontFamily: mono, fontSize: 11, padding: "4px 6px" }}
            >
              {REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            {button("cut", () => save([...current, { startSeconds: Math.min(from, to), endSeconds: Math.max(from, to), reason }]), "accent", Math.abs(to - from) < 10)}
            {button("cancel", () => {
              setPicking(false);
              onPending(null);
            })}
          </div>
        </div>
      )}

      {cuts != null && !picking && setCuts && (
        <div style={{ paddingTop: current.length ? 6 : 0 }}>
          <button
            onClick={() => save(null)}
            disabled={pending}
            style={{ background: "none", border: "none", padding: 0, fontFamily: mono, fontSize: 10, color: "var(--color-text-muted)", textDecoration: "underline", cursor: "pointer" }}
          >
            reset to unreviewed
          </button>
        </div>
      )}

      {pending && <div style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-accent)", paddingTop: 8 }}>recomputing from the raw file…</div>}
      {error && <div style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-over)", paddingTop: 8 }}>{error}</div>}
    </section>
  );
}
