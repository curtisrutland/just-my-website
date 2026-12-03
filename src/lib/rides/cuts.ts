import type { TimerSpan } from "./fit";

/**
 * Ride cuts (docs/archive/ride-cuts-spec.md, #150): time ranges of a recording that weren't riding (the
 * drive home), and what the ride's numbers are without them. Pure functions, no DB or Blob:
 *
 *  - `normalizeCuts` tidies what a surface sent (sort, merge overlaps, clamp to the recording).
 *  - `applyCuts` keeps the DEVICE's session totals as the base and subtracts only what the cut
 *    ranges contributed, measured from the file's own full-resolution records. Our arithmetic
 *    only ever touches the short cut segments; the riding stays the device's.
 *  - `suggestCuts` proposes drives from the stored 10 s stream. It only suggests: a person (or
 *    the agent, after asking) makes a cut.
 *
 * Offsets are seconds from `startedAt`, the same clock as the stream's `t`.
 */

export const CUT_REASONS = ["drive", "walk", "other"] as const;
export type CutReason = (typeof CUT_REASONS)[number];
export type Cut = { startSeconds: number; endSeconds: number; reason: CutReason };

/** The device facts a cut adjusts (the ride row's columns, as the view names them). */
export type DeviceFacts = {
  elapsedSeconds: number;
  movingSeconds: number;
  distanceMeters: number | null;
  totalAscentMeters: number | null;
  totalDescentMeters: number | null;
  avgSpeedMps: number | null;
  maxSpeedMps: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  avgCadence: number | null;
  maxCadence: number | null;
  avgPowerWatts: number | null;
  maxPowerWatts: number | null;
  normalizedPowerWatts: number | null;
  avgTemperatureC: number | null;
  timeInHrZone: Record<string, unknown> | null;
};

/** What the cuts took away, for "cut 2.55 mi · 7 min (drive)". */
export type CutSummary = { distanceMeters: number; movingSeconds: number; elapsedSeconds: number; totalAscentMeters: number };

/** The adjusted facts (same names as the device's) plus what was removed. Stored as `cut_facts`. */
export type CutFacts = DeviceFacts & { removed: CutSummary };

type Samples = Record<string, (number | null)[]>;

/** Below this a moment is a stop (the bike going onto the car). */
const STOP_MPS = 1;
/** At or above this is vehicle evidence (~25 mph). */
export const VEHICLE_MPS = 11;
/** Vehicle moments this close together are one drive (city driving stops at lights). */
const GROUP_GAP_S = 180;
/** A drive needs this much vehicle evidence in all. */
const MIN_VEHICLE_S = 30;
/** How far back from a drive to look for the stop it started from. */
const LOOKBACK_S = 300;
/** A drive this close to the end of the recording runs to the end. */
const TAIL_S = 120;
/** A stop at least this long is a real one (loading or unloading the bike), not a stop sign. */
const SUSTAINED_STOP_S = 30;
/** A run of buckets with no speed at least this long is the recording breaking off (timer stopped). */
const BREAK_S = 60;
/** The smallest cut a surface may send. */
export const MIN_CUT_S = 10;
/** Altitude hysteresis for our own ascent count (only its RATIO is used; see applyCuts). */
const ASCENT_HYSTERESIS_M = 2;
/** A gap between samples longer than this isn't held (sample-and-hold) for averages. */
const MAX_HOLD_S = 30;

// --- Normalizing ---

/**
 * Sort, clamp to [0, elapsed] and merge overlapping or touching cuts (the earlier cut's reason
 * wins). A cut that ends at or past the recording's end becomes exactly "to the end".
 */
export function normalizeCuts(cuts: Cut[], elapsedSeconds: number): Cut[] {
  const clamped = cuts
    .map((c) => ({ ...c, startSeconds: Math.max(0, c.startSeconds), endSeconds: Math.min(elapsedSeconds, c.endSeconds) }))
    .filter((c) => c.endSeconds > c.startSeconds)
    .sort((a, b) => a.startSeconds - b.startSeconds);
  const out: Cut[] = [];
  for (const c of clamped) {
    const last = out[out.length - 1];
    if (last && c.startSeconds <= last.endSeconds) last.endSeconds = Math.max(last.endSeconds, c.endSeconds);
    else out.push({ ...c });
  }
  return out;
}

/** True when the cuts leave nothing of the recording. */
export function cutsCoverAll(cuts: Cut[], elapsedSeconds: number): boolean {
  const total = normalizeCuts(cuts, elapsedSeconds).reduce((s, c) => s + (c.endSeconds - c.startSeconds), 0);
  return total >= elapsedSeconds - 1;
}

const inCuts = (cuts: Cut[], s: number) => cuts.some((c) => s >= c.startSeconds && s < c.endSeconds);

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

// --- Applying ---

/** Linear interpolation of a cumulative channel (the odometer) at time `s`, ignoring nulls. */
function valueAt(t: number[], v: (number | null)[], s: number): number | null {
  let prev = -1;
  for (let i = 0; i < t.length; i++) {
    if (v[i] == null) continue;
    if (t[i] >= s) {
      if (prev < 0 || t[i] === s) return v[i];
      const f = (s - t[prev]) / (t[i] - t[prev]);
      return v[prev]! + f * (v[i]! - v[prev]!);
    }
    prev = i;
  }
  return prev < 0 ? null : v[prev];
}

/** Our ascent and descent (2 m hysteresis), split into inside-the-cuts and everything. */
function climbing(t: number[], alt: (number | null)[] | undefined, cuts: Cut[]) {
  const r = { upAll: 0, upCut: 0, downAll: 0, downCut: 0 };
  if (!alt) return r;
  let ref: number | null = null;
  for (let i = 0; i < t.length; i++) {
    const a = alt[i];
    if (a == null) continue;
    if (ref == null) {
      ref = a;
      continue;
    }
    const d = a - ref;
    if (Math.abs(d) < ASCENT_HYSTERESIS_M) continue;
    const cut = inCuts(cuts, t[i]);
    if (d > 0) {
      r.upAll += d;
      if (cut) r.upCut += d;
    } else {
      r.downAll -= d;
      if (cut) r.downCut -= d;
    }
    ref = a;
  }
  return r;
}

/** Each sample's held duration: the time to the next sample, timer-running only, capped. */
function heldSeconds(t: number[], spans: TimerSpan[]): number[] {
  return t.map((s, i) => {
    const next = i + 1 < t.length ? t[i + 1] : s;
    const dt = Math.min(next - s, MAX_HOLD_S);
    if (dt <= 0) return 0;
    return spans.reduce((sum, [a, b]) => sum + overlap(s, s + dt, a, b), 0);
  });
}

/** Time-weighted mean and max of a channel over the kept samples; nulls when it has no kept data. */
function keptStats(v: (number | null)[] | undefined, keep: boolean[], held: number[]) {
  if (!v) return null;
  let sum = 0;
  let w = 0;
  let max = -Infinity;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (!keep[i] || x == null) continue;
    max = Math.max(max, x);
    sum += x * held[i];
    w += held[i];
  }
  if (max === -Infinity) return null;
  return { mean: w > 0 ? sum / w : null, max };
}

/** FIT zone bucket for a heart rate: 0 = up to the first limit … 6 = above the last. */
function zoneOf(hr: number, limits: number[]): number {
  for (let z = 0; z < limits.length; z++) if (hr <= limits[z]) return z;
  return limits.length;
}

/**
 * The ride's facts without the cut ranges. Exact where the device's own records allow it
 * (distance from the odometer, time from the timer spans), calibrated for climbing (the cut's
 * share of OUR count, applied to the DEVICE's total, since our raw count differs from the device's
 * barometric smoothing), recomputed from kept records for maxima and averages. Calories are left
 * to the caller (unchanged: they cover the whole recording). Normalized power becomes null: the
 * module computes no power model of its own.
 */
export function applyCuts(device: DeviceFacts, samples: Samples, timerSpans: TimerSpan[], rawCuts: Cut[]): CutFacts {
  const cuts = normalizeCuts(rawCuts, device.elapsedSeconds);
  const t = samples.t as number[];

  // Time: the cut's wall-clock length, and the timer-running part of it.
  const removedElapsed = cuts.reduce((s, c) => s + (c.endSeconds - c.startSeconds), 0);
  const removedMoving = cuts.reduce((s, c) => s + timerSpans.reduce((x, [a, b]) => x + overlap(c.startSeconds, c.endSeconds, a, b), 0), 0);

  // Distance: the odometer's rise across each cut.
  let removedDistance = 0;
  if (samples.distance) {
    for (const c of cuts) {
      const a = valueAt(t, samples.distance, c.startSeconds);
      const b = valueAt(t, samples.distance, c.endSeconds);
      if (a != null && b != null) removedDistance += Math.max(0, b - a);
    }
  }

  // Climbing: the cut's share of our count, applied to the device's total.
  const climb = climbing(t, samples.altitude, cuts);
  const removedAscent = device.totalAscentMeters != null && climb.upAll > 0 ? device.totalAscentMeters * (climb.upCut / climb.upAll) : 0;
  const removedDescent = device.totalDescentMeters != null && climb.downAll > 0 ? device.totalDescentMeters * (climb.downCut / climb.downAll) : 0;

  const movingSeconds = Math.max(0, device.movingSeconds - removedMoving);
  const distanceMeters = device.distanceMeters == null ? null : Math.max(0, device.distanceMeters - removedDistance);

  // Maxima and averages from the kept, timer-running records.
  const keep = t.map((s) => !inCuts(cuts, s));
  const held = heldSeconds(t, timerSpans);
  const speed = keptStats(samples.speed, keep, held);
  const hr = keptStats(samples.heartRate, keep, held);
  const cadence = keptStats(samples.cadence, keep, held);
  const power = keptStats(samples.power, keep, held);
  const temp = keptStats(samples.temperature, keep, held);

  return {
    elapsedSeconds: Math.max(0, device.elapsedSeconds - removedElapsed),
    movingSeconds,
    distanceMeters,
    totalAscentMeters: device.totalAscentMeters == null ? null : Math.max(0, device.totalAscentMeters - removedAscent),
    totalDescentMeters: device.totalDescentMeters == null ? null : Math.max(0, device.totalDescentMeters - removedDescent),
    avgSpeedMps: distanceMeters != null && movingSeconds > 0 ? distanceMeters / movingSeconds : null,
    maxSpeedMps: speed ? speed.max : null,
    avgHeartRate: hr?.mean != null ? Math.round(hr.mean) : null,
    maxHeartRate: hr ? Math.round(hr.max) : null,
    avgCadence: cadence?.mean ?? null,
    maxCadence: cadence?.max ?? null,
    avgPowerWatts: power?.mean ?? null,
    maxPowerWatts: power?.max ?? null,
    normalizedPowerWatts: null,
    avgTemperatureC: temp?.mean ?? device.avgTemperatureC,
    timeInHrZone: cutZones(device.timeInHrZone, samples.heartRate, t, held, cuts),
    removed: { distanceMeters: removedDistance, movingSeconds: removedMoving, elapsedSeconds: removedElapsed, totalAscentMeters: removedAscent },
  };
}

/**
 * The device's zone histogram minus the cut's timer-running seconds in each zone, sorted by the
 * device's OWN limits from the stored message. Each bucket is clamped at 0. Returns the message
 * unchanged when it can't be read, and null when there was none.
 */
function cutZones(zones: Record<string, unknown> | null, hr: (number | null)[] | undefined, t: number[], held: number[], cuts: Cut[]) {
  if (!zones) return null;
  const seconds = zones.timeInHrZone;
  const limits = zones.hrZoneHighBoundary;
  if (!Array.isArray(seconds) || !Array.isArray(limits) || seconds.length !== limits.length + 1 || !hr) return zones;
  const out = [...(seconds as number[])];
  for (let i = 0; i < t.length; i++) {
    if (hr[i] == null || !inCuts(cuts, t[i])) continue;
    const z = zoneOf(hr[i]!, limits as number[]);
    out[z] = Math.max(0, out[z] - held[i]);
  }
  return { ...zones, timeInHrZone: out };
}

// --- Suggesting ---

const stopped = (sp: (number | null)[], i: number) => sp[i] != null && sp[i]! < STOP_MPS;

/**
 * Suggested drives from the stored stream (docs/archive/ride-cuts-spec.md §Detection). Vehicle evidence is
 * a bucket at ≥ 25 mph; evidence within 3 minutes is one group; a group with ≥ 30 s of evidence is
 * a drive. It starts at the last stop within 5 minutes before the group and ends at the next stop
 * after it (or where the recording breaks off), or at the end when it reaches the last 2 minutes.
 * Nothing is suggested once a ride is reviewed (`cuts` is an array, even an empty one), and nothing
 * already inside a cut.
 */
export function suggestCuts(stream: { resolutionSeconds: number; data: Samples } | null, cuts: Cut[] | null): Cut[] {
  if (cuts != null || !stream) return [];
  const t = stream.data.t as number[];
  const sp = stream.data.speed;
  if (!sp || t.length === 0) return [];
  const res = stream.resolutionSeconds;
  const end = t[t.length - 1] + res;

  const groups: number[][] = [];
  t.forEach((s, i) => {
    if ((sp[i] ?? 0) < VEHICLE_MPS) return;
    const g = groups[groups.length - 1];
    if (g && s - t[g[g.length - 1]] <= GROUP_GAP_S) g.push(i);
    else groups.push([i]);
  });

  const out: Cut[] = [];
  for (const g of groups) {
    if (g.length * res < MIN_VEHICLE_S) continue;
    const first = g[0];
    const last = g[g.length - 1];

    // Start: the end of the last SUSTAINED stop before the group (loading the bike takes a while;
    // a stop sign doesn't), no further back than LOOKBACK_S. Failing that, any stop; failing
    // that, the group itself.
    let start = t[first];
    let anyStop: number | null = null;
    for (let i = first - 1; i >= 0 && t[first] - t[i] <= LOOKBACK_S; i--) {
      if (!stopped(sp, i)) continue;
      if (anyStop == null) anyStop = t[i];
      let j = i;
      while (j - 1 >= 0 && stopped(sp, j - 1)) j--;
      if (t[i] - t[j] + res >= SUSTAINED_STOP_S) {
        start = t[i];
        anyStop = null;
        break;
      }
      i = j;
    }
    if (anyStop != null) start = anyStop;

    // End: the start of the next sustained stop after the group (parked), or where the recording
    // breaks off, or the end of the recording.
    let stop = end;
    if (end - t[last] > TAIL_S) {
      for (let i = last + 1; i < t.length; i++) {
        if (stopped(sp, i)) {
          let j = i;
          while (j + 1 < t.length && stopped(sp, j + 1)) j++;
          if (t[j] - t[i] + res >= SUSTAINED_STOP_S || j === t.length - 1) {
            stop = t[i];
            break;
          }
          i = j;
          continue;
        }
        // The recording breaks off: at least BREAK_S with no speed (the timer stopped).
        if (sp[i] == null && sp[i - 1] != null) {
          let j = i;
          while (j < t.length && sp[j] == null) j++;
          if ((j < t.length ? t[j] : end) - t[i] >= BREAK_S) {
            stop = t[i];
            break;
          }
        }
      }
    }
    out.push({ startSeconds: start, endSeconds: Math.min(stop, end), reason: "drive" });
  }
  return normalizeCuts(out, end);
}
