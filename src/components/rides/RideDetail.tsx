"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { Cut } from "@/lib/rides/cuts";
import { PLAUSIBLE_MAX_SPEED_MPS } from "@/lib/rides/stats";
import type { RideDetail as RideDetailData } from "@/lib/rides/types";
import { ft, hms, mdLong, mi, mph, rideTag, rideTitle, watts } from "./format";
import { positionAt, type PlaybackSpeed } from "./playback";
import { PlaybackBar } from "./PlaybackBar";
import { RideCharts } from "./RideCharts";
import { JumpsPanel } from "./JumpsPanel";
import { RideMap } from "./RideMap";
import { CutPanel, type Shade } from "./CutPanel";
import { TrailsPanel, type TrailActions } from "./TrailsPanel";
import type { RidePassView } from "@/lib/trails/types";
import { ZoneBar } from "./ZoneBar";

const mono = "var(--font-mono)";

/**
 * The ride detail (Rides.dc.html §RIDE DETAIL): header with click-to-name, the stat band, the
 * zone histogram, the effort charts, the route map, the jumps (#162), and the note — every section rendering only
 * when its data exists (a trainer ride simply has no map section; a watch ride no power tile).
 * The ONLY writable things on this page are `name`, `note` and the exclude-from-stats flag —
 * everything else is the meter's.
 */
export function RideDetail({
  ride,
  localStart,
  saveName,
  saveNote,
  deleteRide,
  setExcluded,
  setCuts,
  bikeSlot,
  trails,
}: {
  ride: RideDetailData;
  /** The trails this ride covered and the marking actions (docs/trails-model.md). Absent in /preview. */
  trails?: {
    passes: RidePassView[];
    systems: string[];
    list: { id: string; name: string; system: string | null }[];
    actions: TrailActions;
    /** Start in "replace this trail's line" (arriving from a trail's page). */
    replaceTrail?: string | null;
  };
  /** Which bike the ride was on (garage), rendered by the page as a surface. Absent in /preview. */
  bikeSlot?: React.ReactNode;
  /** "7:46 PM" — derived server-side in the app timezone. */
  localStart: string;
  /** Bound server actions. Absent in the dev /preview harness (writes become local-only). */
  saveName?: (name: string) => Promise<void>;
  saveNote?: (note: string) => Promise<void>;
  deleteRide?: () => Promise<void>;
  /** Leave the ride out of every total (or count it again). Absent in /preview. */
  setExcluded?: (excludeFromStats: boolean) => Promise<void>;
  /** Replace the ride's cuts (null = back to unreviewed). Absent in /preview. */
  setCuts?: (cuts: Cut[] | null) => Promise<{ error?: string }>;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  // Optimistic human layer (the lifting-detail pattern): local value leads, action follows.
  const [name, setName] = useState(ride.name);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [note, setNote] = useState(ride.note ?? "");
  const [noteSaved, setNoteSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [excluded, setExcludedLocal] = useState(ride.excludeFromStats);
  const [pickRange, setPickRange] = useState<{ from: number; to: number } | null>(null);
  const [selectedJump, setSelectedJump] = useState<number | null>(null);
  // A trail stretch lit on the charts and map: one being marked, or a pass picked in the list.
  const [trailRange, setTrailRange] = useState<{ from: number; to: number } | null>(null);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedNote = useRef(ride.note ?? "");

  const title = rideTitle({ ...ride, name });

  // ---- playback: one playhead shared by the charts' crosshair and the map marker. Chart
  // hover is an ephemeral PREVIEW layered over it; the transport owns the playhead itself. ----
  const stream = ride.stream;
  const streamT = stream?.data.t ?? [];
  const duration = streamT.length ? streamT[streamT.length - 1] : 0;
  const canPlay = streamT.length > 1 && duration > 0;
  // The recording's length: the stream's last bucket, else the device's elapsed time.
  const recordingSeconds = duration > 0 ? duration + (stream?.resolutionSeconds ?? 0) : (ride.recorded?.elapsedSeconds ?? ride.elapsedSeconds);
  const cutRanges = (ride.cuts ?? []).map((c) => ({ from: c.startSeconds, to: c.endSeconds }));
  const shades: Shade[] = [
    ...cutRanges.map((r) => ({ ...r, kind: "cut" as const })),
    ...ride.suggestedCuts.map((c) => ({ from: c.startSeconds, to: c.endSeconds, kind: "suggested" as const })),
    ...(pickRange ? [{ ...pickRange, kind: "pending" as const }] : []),
    ...(trailRange ? [{ ...trailRange, kind: "trail" as const }] : []),
  ];
  const [hoverT, setHoverT] = useState<number | null>(null);
  const [playheadT, setPlayheadT] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(60);
  const playheadRef = useRef<number | null>(null);
  playheadRef.current = playheadT;

  useEffect(() => {
    if (!playing || !canPlay) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      // Clamp dt so a background-tab resume doesn't jump the playhead.
      const dt = Math.min((now - last) / 1000, 0.25);
      last = now;
      const next = (playheadRef.current ?? 0) + dt * speed;
      if (next >= duration) {
        setPlayheadT(duration);
        setPlaying(false);
        return;
      }
      setPlayheadT(next);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, duration, canPlay]);

  const togglePlay = () => {
    if (!playing && (playheadRef.current ?? 0) >= duration) setPlayheadT(0); // replay from the top
    setPlaying((p) => !p);
  };

  // Hover previews; the playhead persists underneath.
  const displayT = hoverT ?? playheadT;
  const playheadPos =
    stream && displayT != null ? positionAt(stream.data, displayT, stream.resolutionSeconds) : null;

  const commitName = () => {
    const v = nameDraft.trim();
    setName(v || null);
    setEditingName(false);
    if (saveName) startTransition(() => void saveName(v));
  };

  const commitNote = () => {
    if (note === lastSavedNote.current) return;
    lastSavedNote.current = note;
    if (saveNote) startTransition(() => void saveNote(note));
    setNoteSaved(true);
    if (savedTimer.current) clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setNoteSaved(false), 1600);
  };

  // A jump selected in the list or on the map: highlight both and park the playhead on it.
  const selectJump = (i: number) => {
    setSelectedJump(i);
    setPlaying(false);
    setHoverT(null);
    if (canPlay) setPlayheadT(Math.min(ride.jumps[i].offsetSeconds, duration));
  };

  const toggleExcluded = () => {
    const next = !excluded;
    setExcludedLocal(next);
    if (setExcluded) startTransition(() => void setExcluded(next));
  };
  // A top speed no bike reaches here usually means the drive home was recorded too (#139).
  const looksLikeDrive = ride.maxSpeedMps != null && ride.maxSpeedMps > PLAUSIBLE_MAX_SPEED_MPS;

  const doDelete = () => {
    startTransition(async () => {
      await deleteRide?.();
      router.push(`/rides?deleted=${encodeURIComponent(title)}`);
    });
  };

  // The stat band — mirrors the design's order; absent facts get no tile (STOP #1).
  const stats: { label: string; value: string }[] = [{ label: "MOVING", value: hms(ride.movingSeconds) }];
  if (Math.abs(ride.elapsedSeconds - ride.movingSeconds) > 30) stats.push({ label: "ELAPSED", value: hms(ride.elapsedSeconds) });
  if (ride.distanceMeters != null) stats.push({ label: "DISTANCE", value: `${mi(ride.distanceMeters)} mi` });
  if (ride.totalAscentMeters != null) stats.push({ label: "ASCENT", value: `${ft(ride.totalAscentMeters)} ft` });
  if (ride.totalDescentMeters != null) stats.push({ label: "DESCENT", value: `${ft(ride.totalDescentMeters)} ft` });
  if (ride.avgHeartRate != null) stats.push({ label: "AVG HR", value: `${ride.avgHeartRate} bpm` });
  if (ride.maxHeartRate != null) stats.push({ label: "MAX HR", value: `${ride.maxHeartRate} bpm` });
  if (ride.avgSpeedMps != null) stats.push({ label: "AVG SPEED", value: `${mph(ride.avgSpeedMps)} mph` });
  if (ride.maxSpeedMps != null) stats.push({ label: "MAX SPEED", value: `${mph(ride.maxSpeedMps)} mph` });
  if (ride.avgPowerWatts != null) stats.push({ label: "AVG POWER", value: `${watts(ride.avgPowerWatts)} W` });
  if (ride.normalizedPowerWatts != null) stats.push({ label: "NP", value: `${watts(ride.normalizedPowerWatts)} W` });
  if (ride.maxPowerWatts != null) stats.push({ label: "MAX POWER", value: `${watts(ride.maxPowerWatts)} W` });
  if (ride.calories != null) stats.push({ label: "CALORIES", value: `${ride.calories.toLocaleString("en-US")} kcal` });
  if (ride.avgTemperatureC != null) stats.push({ label: "AVG TEMP", value: `${Math.round((ride.avgTemperatureC * 9) / 5 + 32)}°F` });

  const hasGps = !!stream?.data.lat;

  return (
    <div>
      <button
        onClick={() => router.push("/rides")}
        style={{ background: "none", border: "none", padding: 0, color: "var(--color-text-muted)", fontFamily: mono, fontSize: 11, cursor: "pointer", marginBottom: 16 }}
      >
        ‹ log
      </button>

      {/* header */}
      <section style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 18, paddingBottom: 18, borderBottom: "1px solid var(--color-border)" }}>
        <div style={{ minWidth: 0 }}>
          {editingName ? (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <input
                type="text"
                value={nameDraft}
                autoFocus
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitName();
                  if (e.key === "Escape") setEditingName(false);
                }}
                placeholder="name this ride"
                style={{ width: "min(300px, 100%)", background: "var(--color-surface-raised)", border: "1px solid var(--color-accent)", borderRadius: "var(--radius)", color: "var(--color-text)", fontFamily: "var(--font-display)", fontSize: 20, fontWeight: 600, padding: "5px 10px", caretColor: "var(--color-accent)", outline: "none" }}
              />
              <button onClick={commitName} style={{ background: "none", border: "1px solid var(--color-accent)", borderRadius: "var(--radius)", color: "var(--color-accent)", fontFamily: mono, fontSize: 10, letterSpacing: "0.08em", padding: "5px 9px", cursor: "pointer" }}>
                SAVE
              </button>
              <button onClick={() => setEditingName(false)} style={{ background: "none", border: "none", color: "var(--color-text-muted)", fontFamily: mono, fontSize: 10, cursor: "pointer" }}>
                esc
              </button>
            </div>
          ) : (
            <h1
              onClick={() => {
                setNameDraft(name ?? "");
                setEditingName(true);
              }}
              className="ride-name"
              style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: 23, fontWeight: 600, letterSpacing: "-0.025em", color: "var(--color-text)", cursor: "text", display: "inline-flex", alignItems: "baseline", gap: 9, flexWrap: "wrap" }}
            >
              {title}
              <span style={{ fontFamily: mono, fontSize: 10, color: "var(--color-text-muted)", fontWeight: 400, whiteSpace: "nowrap" }}>
                {name ? "" : "(unnamed — click to name)"}
              </span>
            </h1>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 9 }}>
            <span style={{ fontFamily: mono, fontSize: 12, color: "var(--color-text)" }}>
              {mdLong(ride.localDate)} · {localStart}
            </span>
            <span style={{ fontFamily: mono, fontSize: 9, letterSpacing: "0.1em", color: "var(--color-text-muted)", border: "1px solid var(--color-border)", borderRadius: 3, padding: "2px 6px" }}>
              {rideTag(ride)}
            </span>
            {ride.deviceProduct && <span style={{ fontFamily: mono, fontSize: 10, color: "var(--color-text-muted)" }}>{ride.deviceProduct}</span>}
            {excluded && (
              <span style={{ fontFamily: mono, fontSize: 9, letterSpacing: "0.1em", color: "var(--color-warning)", border: "1px solid var(--color-warning)", borderRadius: 3, padding: "2px 6px" }}>
                NOT IN TOTALS
              </span>
            )}
          </div>
          {bikeSlot && <div style={{ marginTop: 10 }}>{bikeSlot}</div>}
        </div>

        <div style={{ flex: "none", display: "flex", alignItems: "center", gap: 10 }}>
          {confirmDelete && (
            <div style={{ display: "flex", alignItems: "center", gap: 9, border: "1px solid var(--color-over)", borderRadius: "var(--radius)", padding: "5px 9px" }}>
              <span style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>delete ride?</span>
              <button onClick={doDelete} style={{ background: "none", border: "none", color: "var(--color-over)", fontFamily: mono, fontSize: 10.5, cursor: "pointer" }}>
                yes
              </button>
              <button onClick={() => setConfirmDelete(false)} style={{ background: "none", border: "none", color: "var(--color-text-muted)", fontFamily: mono, fontSize: 10.5, cursor: "pointer" }}>
                cancel
              </button>
            </div>
          )}
          <button
            onClick={() => setConfirmDelete((v) => !v)}
            style={{ background: "none", border: "1px solid var(--color-border)", borderRadius: "var(--radius)", color: "var(--color-text-muted)", fontFamily: mono, fontSize: 12, lineHeight: 1, padding: "5px 8px", cursor: "pointer" }}
          >
            ⋯
          </button>
        </div>
      </section>

      {/* stat band */}
      <section style={{ display: "flex", flexWrap: "wrap", gap: 1, background: "var(--color-border)", border: "1px solid var(--color-border)", borderRadius: "var(--radius)", marginTop: 20, overflow: "hidden" }}>
        {stats.map((s) => (
          <div key={s.label} style={{ flex: "1 1 118px", minWidth: 118, background: "var(--color-surface)", padding: "12px 14px" }}>
            <div style={{ fontFamily: mono, fontSize: 9, letterSpacing: "0.12em", color: "var(--color-text-muted)" }}>{s.label}</div>
            <div style={{ fontFamily: mono, fontSize: 17, fontWeight: 600, color: "var(--color-text)", fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em", marginTop: 5 }}>
              {s.value}
            </div>
          </div>
        ))}
      </section>

      {ride.cutSummary && ride.recorded && (
        <div style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)", marginTop: 8, lineHeight: 1.6 }}>
          {(ride.cuts ?? []).length === 1 ? `cut (${ride.cuts![0].reason})` : `${(ride.cuts ?? []).length} cuts`}:{" "}
          {mi(ride.cutSummary.distanceMeters)} mi · {hms(ride.cutSummary.movingSeconds)} · device recorded{" "}
          {ride.recorded.distanceMeters != null ? `${mi(ride.recorded.distanceMeters)} mi` : ""}
          {ride.recorded.maxSpeedMps != null ? `, top ${mph(ride.recorded.maxSpeedMps)} mph` : ""} · calories cover the whole recording
        </div>
      )}

      {ride.timeInHrZone && <ZoneBar zoneData={ride.timeInHrZone} />}

      {stream && <RideCharts stream={stream} displayT={displayT} onHover={setHoverT} shades={shades} />}

      {canPlay && (
        <PlaybackBar
          duration={duration}
          playheadT={playheadT}
          displayT={displayT}
          playing={playing}
          speed={speed}
          onTogglePlay={togglePlay}
          onSpeedChange={setSpeed}
          onScrub={(t) => {
            setPlayheadT(t);
            setHoverT(null);
          }}
        />
      )}

      <CutPanel
        stream={stream}
        duration={recordingSeconds}
        cuts={ride.cuts}
        suggested={ride.suggestedCuts}
        playheadT={playheadT}
        setCuts={setCuts}
        onPending={setPickRange}
      />

      {trails && hasGps && (
        <TrailsPanel
          passes={trails.passes}
          systems={trails.systems}
          trails={trails.list}
          stream={stream}
          duration={recordingSeconds}
          playheadT={playheadT}
          actions={trails.actions}
          replaceTrail={trails.replaceTrail}
          onHighlight={setTrailRange}
          onSeek={(t) => {
            setPlaying(false);
            setHoverT(null);
            if (canPlay) setPlayheadT(Math.min(t, duration));
          }}
        />
      )}

      {hasGps && stream && (
        <section style={{ marginTop: 26 }}>
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", paddingBottom: 10 }}>
            <span style={{ fontFamily: mono, fontSize: 9.5, letterSpacing: "0.14em", color: "var(--color-text-muted)" }}>ROUTE</span>
            <span style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)", fontVariantNumeric: "tabular-nums" }}>
              {ride.distanceMeters != null ? `gps · ${mi(ride.distanceMeters)} mi` : "gps"}
            </span>
          </div>
          <RideMap
            stream={stream}
            playhead={playheadPos}
            cuts={cutRanges}
            jumps={ride.jumps}
            selectedJump={selectedJump}
            onSelectJump={selectJump}
            highlight={trailRange}
          />
        </section>
      )}

      <JumpsPanel jumps={ride.jumps} selected={selectedJump} onSelect={selectJump} />

      {/* note — the one editorial element on the page */}
      <section style={{ marginTop: 26, border: "1px solid var(--color-border)", borderRadius: "var(--radius)", background: "var(--color-surface-raised)", padding: "14px 16px" }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", paddingBottom: 9 }}>
          <span style={{ fontFamily: mono, fontSize: 9.5, letterSpacing: "0.14em", color: "var(--color-text-muted)" }}>NOTE</span>
          <span style={{ fontFamily: mono, fontSize: 10, color: "var(--color-accent)" }}>{noteSaved ? "saved" : ""}</span>
        </div>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={commitNote}
          placeholder="add a note"
          rows={3}
          style={{ width: "100%", resize: "vertical", background: "none", border: "none", color: "var(--color-text)", fontFamily: "var(--font-body)", fontSize: 14, lineHeight: 1.6, padding: 0, caretColor: "var(--color-accent)", outline: "none" }}
        />
      </section>

      {/* totals — the one statement about the ride that isn't a name or a note (#139) */}
      <section style={{ marginTop: 14, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <button
          onClick={toggleExcluded}
          aria-pressed={excluded}
          style={{
            background: excluded ? "var(--band)" : "none",
            border: `1px solid ${excluded ? "var(--color-warning)" : "var(--color-border)"}`,
            borderRadius: "var(--radius)",
            color: excluded ? "var(--color-warning)" : "var(--color-text-muted)",
            fontFamily: mono,
            fontSize: 11,
            padding: "6px 11px",
            cursor: "pointer",
          }}
        >
          {excluded ? "left out of totals · count it again" : "leave out of totals"}
        </button>
        <span style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)" }}>
          {excluded
            ? "listed in the log; weekly totals, stats and bike mileage skip it"
            : ride.suggestedCuts.length
              ? "to drop just the drive and keep the riding, cut it below"
              : looksLikeDrive
                ? `top speed ${mph(ride.maxSpeedMps!)} mph — a recorded drive?`
                : "for a recording with no riding in it at all"}
        </span>
      </section>
    </div>
  );
}
