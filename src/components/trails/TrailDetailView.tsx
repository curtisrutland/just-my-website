"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { DIFFICULTY_LABELS, type Difficulty } from "@/lib/trails/schema";
import type { TrailDetail } from "@/lib/trails/types";
import { hms, mdLong, mdShort, mi } from "../rides/format";
import { DifficultyMark, directionLabel } from "./DifficultyMark";
import { TrailMap } from "./TrailMap";

const mono = "var(--font-mono)";

/**
 * A trail's page (docs/trails-model.md): its history first (times ridden, last ridden, best and
 * latest each way), then the line, then every pass. Name, system, difficulty and note edit in place;
 * the line is replaced from a ride's page.
 */
export function TrailDetailView({
  trail,
  systems,
  save,
  remove,
}: {
  trail: TrailDetail;
  systems: string[];
  save: (patch: Record<string, unknown>) => Promise<{ error?: string }>;
  remove: () => Promise<void>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(trail.name);
  const [system, setSystem] = useState(trail.system ?? "");
  const [difficulty, setDifficulty] = useState<Difficulty | "">(trail.difficulty ?? "");
  const [note, setNote] = useState(trail.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const h = trail.history;
  const latestRide = trail.passes[0]?.rideId ?? trail.source.rideId;

  const commit = (patch: Record<string, unknown>, after?: () => void) =>
    startTransition(async () => {
      setError(null);
      const r = await save(patch);
      if (r.error) setError(r.error);
      else after?.();
    });

  const input = { background: "var(--color-surface-raised)", color: "var(--color-text)", border: "1px solid var(--color-border)", borderRadius: "var(--radius)", fontFamily: mono, fontSize: 11.5, padding: "5px 8px", outline: "none" } as const;
  const small = (label: string, onClick: () => void, tone: "accent" | "muted" | "over" = "muted") => (
    <button
      onClick={onClick}
      disabled={pending}
      style={{ background: tone === "accent" ? "var(--band)" : "none", border: `1px solid ${tone === "accent" ? "var(--color-accent)" : tone === "over" ? "var(--color-over)" : "var(--color-border)"}`, borderRadius: "var(--radius)", color: tone === "accent" ? "var(--color-accent)" : tone === "over" ? "var(--color-over)" : "var(--color-text-muted)", fontFamily: mono, fontSize: 11, padding: "5px 10px", cursor: "pointer", whiteSpace: "nowrap" }}
    >
      {label}
    </button>
  );
  const tile = (label: string, value: string, sub?: string) => (
    <div style={{ flex: "1 1 140px", minWidth: 140, background: "var(--color-surface)", padding: "12px 14px" }}>
      <div style={{ fontFamily: mono, fontSize: 9, letterSpacing: "0.12em", color: "var(--color-text-muted)" }}>{label}</div>
      <div style={{ fontFamily: mono, fontSize: 17, fontWeight: 600, color: "var(--color-text)", fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em", marginTop: 5 }}>{value}</div>
      {sub && <div style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)", marginTop: 3 }}>{sub}</div>}
    </div>
  );
  const direction = (label: string, d: TrailDetail["history"]["forward"]) =>
    d && (
      <>
        {tile(`BEST ${label}`, hms(d.best.movingSeconds), mdShort(d.best.rideLocalDate))}
        {tile(`LATEST ${label}`, hms(d.latest.movingSeconds), `${mdShort(d.latest.rideLocalDate)} · ${d.passes}×`)}
      </>
    );

  return (
    <div>
      <Link href="/trails" style={{ color: "var(--color-text-muted)", fontFamily: mono, fontSize: 11, textDecoration: "none" }}>
        ‹ trails
      </Link>

      {/* header */}
      <section style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 18, padding: "16px 0 18px", borderBottom: "1px solid var(--color-border)" }}>
        {editing ? (
          <div style={{ display: "flex", alignItems: "flex-end", gap: 10, flexWrap: "wrap" }}>
            <input value={name} onChange={(e) => setName(e.target.value)} style={{ ...input, fontFamily: "var(--font-display)", fontSize: 18, fontWeight: 600, width: 240 }} />
            <input value={system} onChange={(e) => setSystem(e.target.value)} list="trail-systems" placeholder="system" style={{ ...input, width: 160 }} />
            <datalist id="trail-systems">
              {systems.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty | "")} style={input}>
              <option value="">no rating</option>
              {(Object.keys(DIFFICULTY_LABELS) as Difficulty[]).map((d) => (
                <option key={d} value={d}>
                  {DIFFICULTY_LABELS[d]}
                </option>
              ))}
            </select>
            {small("save", () => commit({ name, system, difficulty: difficulty || null }, () => setEditing(false)), "accent")}
            {small("cancel", () => {
              setName(trail.name);
              setSystem(trail.system ?? "");
              setDifficulty(trail.difficulty ?? "");
              setEditing(false);
            })}
          </div>
        ) : (
          <div>
            <h1 onClick={() => setEditing(true)} style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: 23, fontWeight: 600, letterSpacing: "-0.025em", color: "var(--color-text)", cursor: "text", display: "flex", alignItems: "center", gap: 10 }}>
              <DifficultyMark difficulty={trail.difficulty} size={13} />
              {trail.name}
            </h1>
            <div style={{ fontFamily: mono, fontSize: 12, color: "var(--color-text-muted)", marginTop: 8, display: "flex", gap: 10, flexWrap: "wrap" }}>
              {trail.system && <span style={{ color: "var(--color-text)" }}>{trail.system}</span>}
              <span>{mi(trail.lengthMeters)} mi</span>
              {trail.difficulty && <span>{DIFFICULTY_LABELS[trail.difficulty]}</span>}
              <span onClick={() => setEditing(true)} style={{ cursor: "pointer", textDecoration: "underline" }}>edit</span>
            </div>
          </div>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "none" }}>
          {confirmDelete ? (
            <>
              <span style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)" }}>delete trail?</span>
              {small("yes", () => startTransition(async () => {
                await remove();
                router.push("/trails");
              }), "over")}
              {small("cancel", () => setConfirmDelete(false))}
            </>
          ) : (
            small("⋯", () => setConfirmDelete(true))
          )}
        </div>
      </section>
      {error && <div style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-over)", paddingTop: 8 }}>{error}</div>}

      {/* history */}
      <section style={{ display: "flex", flexWrap: "wrap", gap: 1, background: "var(--color-border)", border: "1px solid var(--color-border)", borderRadius: "var(--radius)", marginTop: 20, overflow: "hidden" }}>
        {tile("RIDDEN", `${h.passes}×`, h.rides !== h.passes ? `on ${h.rides} rides` : undefined)}
        {tile("LAST", h.lastRiddenOn ? mdShort(h.lastRiddenOn) : "—", h.firstRiddenOn ? `first ${mdShort(h.firstRiddenOn)}` : undefined)}
        {direction("→", h.forward)}
        {direction("←", h.reverse)}
        {h.jumps > 0 && tile("JUMPS", String(h.jumps), "across every pass")}
      </section>
      <div style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)", marginTop: 8 }}>
        moving time (the timer running) · → as marked, ← reversed · counted only when a ride covers the whole trail
      </div>

      {/* the line */}
      <section style={{ marginTop: 26 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", paddingBottom: 10, gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontFamily: mono, fontSize: 9.5, letterSpacing: "0.14em", color: "var(--color-text-muted)" }}>LINE</span>
          <span style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)" }}>
            from the{" "}
            <Link href={`/rides/${trail.source.rideId}`} style={{ color: "var(--color-text-muted)" }}>
              marked ride
            </Link>
            {trail.lineVersion > 1 ? ` · replaced ${trail.lineVersion - 1}×` : ""} ·{" "}
            <Link href={`/rides/${latestRide}?replace=${trail.id}`} style={{ color: "var(--color-accent)" }}>
              replace it from a ride
            </Link>
          </span>
        </div>
        <TrailMap line={trail.line} />
      </section>

      {/* the passes */}
      <section style={{ marginTop: 26 }}>
        <div style={{ fontFamily: mono, fontSize: 9.5, letterSpacing: "0.14em", color: "var(--color-text-muted)", paddingBottom: 8 }}>EVERY TIME</div>
        {trail.passes.length === 0 ? (
          <div style={{ fontFamily: mono, fontSize: 11.5, color: "var(--color-text-muted)" }}>no ride covers the whole trail yet</div>
        ) : (
          <div style={{ border: "1px solid var(--color-border)", borderRadius: "var(--radius)", overflow: "hidden" }}>
            {trail.passes.map((p, i) => {
              const best = (p.direction === "forward" ? h.forward : h.reverse)?.best.passId === p.id;
              return (
                <Link
                  key={p.id}
                  href={`/rides/${p.rideId}`}
                  style={{ display: "grid", gridTemplateColumns: "minmax(150px, 1.4fr) 1fr 1fr 1fr 1fr", gap: 10, padding: "9px 12px", borderTop: i ? "1px solid var(--color-border)" : "none", textDecoration: "none", fontFamily: mono, fontSize: 11.5, color: "var(--color-text)", fontVariantNumeric: "tabular-nums", background: best ? "var(--band)" : "none" }}
                >
                  <span>{mdLong(p.rideLocalDate)}</span>
                  <span style={{ color: "var(--color-text-muted)" }}>{directionLabel(p.direction)}</span>
                  <span>
                    {hms(p.movingSeconds)}
                    {best && <span style={{ color: "var(--color-accent)" }}> best</span>}
                  </span>
                  <span style={{ color: "var(--color-text-muted)" }}>{hms(p.elapsedSeconds)} elapsed</span>
                  <span style={{ color: "var(--color-text-muted)" }}>
                    {p.jumps ? `${p.jumps} jump${p.jumps === 1 ? "" : "s"}` : ""}
                    {p.doubtfulJumps ? ` +${p.doubtfulJumps}?` : ""}
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {/* note */}
      <section style={{ marginTop: 26, border: "1px solid var(--color-border)", borderRadius: "var(--radius)", background: "var(--color-surface-raised)", padding: "14px 16px" }}>
        <div style={{ fontFamily: mono, fontSize: 9.5, letterSpacing: "0.14em", color: "var(--color-text-muted)", paddingBottom: 9 }}>NOTE</div>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => note !== (trail.note ?? "") && commit({ note })}
          placeholder="add a note"
          rows={3}
          style={{ width: "100%", resize: "vertical", background: "none", border: "none", color: "var(--color-text)", fontFamily: "var(--font-body)", fontSize: 14, lineHeight: 1.6, padding: 0, caretColor: "var(--color-accent)", outline: "none" }}
        />
      </section>
    </div>
  );
}
