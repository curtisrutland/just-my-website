"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import type { RideStreamView } from "@/lib/rides/types";
import { DIFFICULTY_LABELS, MIN_TRAIL_SECONDS, type Difficulty } from "@/lib/trails/schema";
import type { RidePassView } from "@/lib/trails/types";
import { DifficultyMark, directionLabel } from "../trails/DifficultyMark";
import { hms, mi } from "./format";

const mono = "var(--font-mono)";

type Result =
  | { ok: true; trailId: string; passes: number }
  | { ok: false; error: string }
  | { ok: false; similar: { id: string; name: string; system: string | null }[] };

export type TrailActions = {
  mark: (input: { name: string; system: string; difficulty: string | null; startSeconds: number; endSeconds: number; asNew?: boolean }) => Promise<Result>;
  replace: (trailId: string, range: { startSeconds: number; endSeconds: number }) => Promise<Result>;
};

/** The odometer over a stretch of the (10 s) stream, for the picker's readout. */
function stretchMeters(stream: RideStreamView | null, from: number, to: number): number | null {
  const d = stream?.data.distance;
  if (!stream || !d) return null;
  let a: number | null = null;
  let b: number | null = null;
  stream.data.t.forEach((t, i) => {
    if (t < from || t > to || d[i] == null) return;
    if (a == null) a = d[i];
    b = d[i];
  });
  return a != null && b != null ? Math.max(0, (b as number) - (a as number)) : null;
}

/**
 * Trails on the ride page (docs/trails-model.md): the trails this ride covered, and "mark a trail",
 * which picks a stretch from the playback scrubber the way a cut is picked, names it, and saves.
 * Picking a stretch that starts and ends where a trail already does offers to replace that trail's
 * line instead. Arriving with `replaceTrail` (from a trail's page) starts in replace mode.
 */
export function TrailsPanel({
  passes,
  systems,
  trails,
  stream,
  duration,
  playheadT,
  actions,
  replaceTrail,
  onHighlight,
  onSeek,
}: {
  passes: RidePassView[];
  /** System names in use, offered as suggestions. */
  systems: string[];
  /** Every trail, for "replace a trail's line". */
  trails: { id: string; name: string; system: string | null }[];
  stream: RideStreamView | null;
  duration: number;
  playheadT: number | null;
  actions: TrailActions;
  replaceTrail?: string | null;
  /** The stretch to light up on the charts and map. */
  onHighlight: (range: { from: number; to: number } | null) => void;
  onSeek: (t: number) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState<string | null>(null);
  const [picking, setPicking] = useState<"new" | "replace" | null>(replaceTrail ? "replace" : null);
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(0);
  const [name, setName] = useState("");
  const [system, setSystem] = useState(systems.length === 1 ? systems[0] : "");
  const [difficulty, setDifficulty] = useState<Difficulty | "">("");
  const [target, setTarget] = useState(replaceTrail ?? "");
  const [error, setError] = useState<string | null>(null);
  const [similar, setSimilar] = useState<{ id: string; name: string; system: string | null }[] | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const meters = stretchMeters(stream, lo, hi);
  const tooShort = hi - lo < MIN_TRAIL_SECONDS;

  // Show the stretch being picked as it changes.
  useEffect(() => {
    if (picking) onHighlight(hi > lo ? { from: lo, to: hi } : null);
    // onHighlight is stable enough (a state setter wrapper); the range is the real dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picking, lo, hi]);

  const startPicking = (mode: "new" | "replace") => {
    const a = Math.max(0, Math.min(playheadT ?? 0, duration - MIN_TRAIL_SECONDS));
    setFrom(a);
    setTo(Math.min(duration, a + 120));
    setPicking(mode);
    setError(null);
    setSimilar(null);
    setDone(null);
    setSelected(null);
  };
  const stop = () => {
    setPicking(null);
    setSimilar(null);
    onHighlight(null);
  };

  const finish = (r: Result, what: string) => {
    if (r.ok) {
      setDone(`${what} · found on ${r.passes} pass${r.passes === 1 ? "" : "es"}`);
      setName("");
      stop();
    } else if ("similar" in r) setSimilar(r.similar);
    else setError(r.error);
  };
  const save = (asNew = false) =>
    startTransition(async () => {
      setError(null);
      finish(await actions.mark({ name, system, difficulty: difficulty || null, startSeconds: lo, endSeconds: hi, asNew }), `marked ${name}`);
    });
  const replace = (trailId: string) =>
    startTransition(async () => {
      setError(null);
      const t = trails.find((x) => x.id === trailId);
      finish(await actions.replace(trailId, { startSeconds: lo, endSeconds: hi }), `replaced ${t?.name ?? "the trail"}'s line`);
    });

  const select = (p: RidePassView) => {
    if (picking) return;
    const next = selected === p.id ? null : p.id;
    setSelected(next);
    onHighlight(next ? { from: p.startSeconds, to: p.endSeconds } : null);
    if (next) onSeek(p.startSeconds);
  };

  const button = (label: string, onClick: () => void, tone: "accent" | "muted" = "muted", disabled = false) => (
    <button
      onClick={onClick}
      disabled={pending || disabled}
      style={{
        background: tone === "accent" ? "var(--band)" : "none",
        border: `1px solid ${tone === "accent" ? "var(--color-accent)" : "var(--color-border)"}`,
        borderRadius: "var(--radius)",
        color: tone === "accent" ? "var(--color-accent)" : "var(--color-text-muted)",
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
  const input = { background: "var(--color-surface-raised)", color: "var(--color-text)", border: "1px solid var(--color-border)", borderRadius: "var(--radius)", fontFamily: mono, fontSize: 11.5, padding: "5px 8px", outline: "none" } as const;
  const row = { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" as const };
  const label = (s: string) => <span style={{ fontFamily: mono, fontSize: 9, letterSpacing: "0.12em", color: "var(--color-text-muted)" }}>{s}</span>;

  return (
    <section style={{ marginTop: 14, border: "1px solid var(--color-border)", borderRadius: "var(--radius)", background: "var(--color-surface)", padding: "12px 16px" }}>
      <div style={{ ...row, justifyContent: "space-between", paddingBottom: passes.length || picking || done ? 10 : 0 }}>
        <span style={{ fontFamily: mono, fontSize: 9.5, letterSpacing: "0.14em", color: "var(--color-text-muted)" }}>TRAILS</span>
        <span style={row}>
          <span style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)" }}>
            {passes.length ? `${passes.length} on this ride · click one to see it` : "none of your trails on this ride"}
          </span>
          {!picking && button("mark a trail", () => startPicking("new"))}
        </span>
      </div>

      {done && <div style={{ fontFamily: mono, fontSize: 11, color: "var(--series-3)", paddingBottom: 8 }}>{done}</div>}

      {passes.map((p, i) => {
        const on = selected === p.id;
        return (
          <div
            key={p.id}
            onClick={() => select(p)}
            style={{ ...row, justifyContent: "space-between", padding: "7px 8px", margin: "0 -8px", borderTop: i ? "1px solid var(--color-border)" : "none", background: on ? "var(--band)" : "none", cursor: picking ? "default" : "pointer", borderRadius: on ? "var(--radius)" : 0 }}
          >
            <span style={{ ...row, gap: 8 }}>
              <DifficultyMark difficulty={p.trail.difficulty} />
              <Link href={`/trails/${p.trail.id}`} onClick={(e) => e.stopPropagation()} style={{ fontFamily: "var(--font-body)", fontSize: 14, color: "var(--color-text)", textDecoration: "none", borderBottom: "1px solid var(--color-border)" }}>
                {p.trail.name}
              </Link>
              {p.trail.system && <span style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)" }}>{p.trail.system}</span>}
            </span>
            <span style={{ fontFamily: mono, fontSize: 11.5, color: "var(--color-text)", fontVariantNumeric: "tabular-nums", display: "flex", gap: 14, flexWrap: "wrap" }}>
              <span style={{ color: "var(--color-text-muted)" }}>{directionLabel(p.direction)}</span>
              <span style={{ color: "var(--color-text-muted)" }}>at {hms(p.startSeconds)}</span>
              <span>{hms(p.movingSeconds)}</span>
              {p.jumps > 0 && <span>{p.jumps} jump{p.jumps === 1 ? "" : "s"}</span>}
            </span>
          </div>
        );
      })}

      {picking && (
        <div style={{ borderTop: passes.length ? "1px solid var(--color-border)" : "none", paddingTop: passes.length ? 10 : 0 }}>
          <div style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)", paddingBottom: 8 }}>
            scrub or play to where the trail starts and ends, then set them there · the stretch shows in green
          </div>
          <div style={{ ...row, paddingBottom: 10 }}>
            <span style={{ fontFamily: mono, fontSize: 11.5, color: "var(--color-text)", fontVariantNumeric: "tabular-nums", minWidth: 190 }}>
              {hms(lo)} → {hms(hi)} · {hms(hi - lo)}
              {meters != null ? ` · ${mi(meters)} mi` : ""}
            </span>
            {button("start here", () => setFrom(playheadT ?? 0), "muted", playheadT == null)}
            {button("end here", () => setTo(playheadT ?? duration), "muted", playheadT == null)}
          </div>

          <div style={{ ...row, paddingBottom: 10 }}>
            {button(picking === "new" ? "● new trail" : "new trail", () => setPicking("new"), picking === "new" ? "accent" : "muted")}
            {trails.length > 0 && button(picking === "replace" ? "● replace a trail's line" : "replace a trail's line", () => setPicking("replace"), picking === "replace" ? "accent" : "muted")}
          </div>

          {picking === "new" ? (
            <div style={{ ...row, alignItems: "flex-end" }}>
              <label style={{ display: "grid", gap: 4 }}>
                {label("NAME")}
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Windy Loop" style={{ ...input, width: 190 }} />
              </label>
              <label style={{ display: "grid", gap: 4 }}>
                {label("SYSTEM")}
                <input value={system} onChange={(e) => setSystem(e.target.value)} list="trail-systems" placeholder="Walnut Creek" style={{ ...input, width: 160 }} />
                <datalist id="trail-systems">
                  {systems.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </label>
              <label style={{ display: "grid", gap: 4 }}>
                {label("DIFFICULTY")}
                <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty | "")} style={input}>
                  <option value="">—</option>
                  {(Object.keys(DIFFICULTY_LABELS) as Difficulty[]).map((d) => (
                    <option key={d} value={d}>
                      {DIFFICULTY_LABELS[d]}
                    </option>
                  ))}
                </select>
              </label>
              {button("save trail", () => save(), "accent", !name.trim() || tooShort)}
              {button("cancel", stop)}
            </div>
          ) : (
            <div style={row}>
              <select value={target} onChange={(e) => setTarget(e.target.value)} style={{ ...input, minWidth: 220 }}>
                <option value="">pick the trail…</option>
                {trails.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.system ? `${t.system} · ` : ""}
                    {t.name}
                  </option>
                ))}
              </select>
              {button("replace its line", () => replace(target), "accent", !target || tooShort)}
              {button("cancel", stop)}
            </div>
          )}

          {tooShort && <div style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)", paddingTop: 8 }}>a trail is at least {MIN_TRAIL_SECONDS} s of the ride</div>}

          {similar && (
            <div style={{ marginTop: 10, border: "1px dashed var(--color-warning)", borderRadius: "var(--radius)", padding: "8px 10px" }}>
              <div style={{ fontFamily: mono, fontSize: 11, color: "var(--color-text)", paddingBottom: 8 }}>
                {similar.map((t) => t.name).join(", ")} already start{similar.length === 1 ? "s" : ""} and end{similar.length === 1 ? "s" : ""} here.
              </div>
              <div style={row}>
                {similar.map((t) => (
                  <span key={t.id}>{button(`replace ${t.name}'s line`, () => replace(t.id), "accent")}</span>
                ))}
                {button("save as a new trail", () => save(true))}
              </div>
            </div>
          )}
        </div>
      )}

      {pending && <div style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-accent)", paddingTop: 8 }}>finding it on every ride…</div>}
      {error && <div style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-over)", paddingTop: 8 }}>{error}</div>}
    </section>
  );
}
