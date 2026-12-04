import { addDays, localHour } from "@/lib/date";
import type { RideView } from "./types";

/**
 * Rides stats — the dashboard's arithmetic, as pure functions over the ride views the repo already
 * returns (no new tables, no stored aggregates). Everything here is a sum, a count or a histogram
 * of the device's own numbers: no scores, no fitness model (docs/rides-model.md, "the log is the
 * value"). Rides marked `excludeFromStats` are dropped by `countedRides` before anything is summed.
 *
 * Grouping by bike is NOT here: the rides module knows nothing of bikes. The surface joins the
 * garage's tags and hands `groupTotals` its own key function (CONVENTIONS §9).
 */

/** Above this top speed (30 mph) a "ride" usually recorded a drive too (#139): a hint, never a filter. */
export const PLAUSIBLE_MAX_SPEED_MPS = 13.4;

// --- Ride types ---

/**
 * The three kinds of riding (Curtis, 2026-12-03): MTB, Gravel/Road (one category: the watch
 * profile can't tell road from gravel on one bike), BMX. "other" is a ride whose kind is unknown.
 * A ride's type is its BIKE's kind (the garage's `kind`), joined by the stats view; the profile
 * mapping below is only the fallback for a ride with no bike, or a caller that can't read the garage.
 */
export type RideType = "mtb" | "gravel_road" | "bmx" | "other";

/** Fixed order: it is also each type's color slot, so a filter never repaints the survivors. */
export const RIDE_TYPES: { key: RideType; label: string }[] = [
  { key: "mtb", label: "MTB" },
  { key: "gravel_road", label: "Gravel/Road" },
  { key: "bmx", label: "BMX" },
  { key: "other", label: "Other" },
];

/**
 * The FALLBACK ride type, from the device's sub-sport: `mountain` (the MTB and MOUNTAIN profiles)
 * → MTB; `gravelCycling` (GRAVEL) and `generic` (the Bike profile) → Gravel/Road; `bmx` → BMX. The
 * profile says which profile was picked, not which bike was ridden (MTB was used on the Checkpoint
 * and the Model C), so the bike's kind always wins when the ride is tagged.
 */
export function rideType(r: Pick<RideView, "subSport">): RideType {
  switch (r.subSport) {
    case "mountain":
    case "downhill":
      return "mtb";
    case "gravelCycling":
    case "gravel_cycling":
    case "generic":
    case "road":
      return "gravel_road";
    case "bmx":
      return "bmx";
    default:
      return "other";
  }
}

export const isRideType = (v: string | undefined): v is RideType => RIDE_TYPES.some((t) => t.key === v);

// --- Totals ---

export type Totals = {
  rides: number;
  distanceMeters: number;
  movingSeconds: number;
  totalAscentMeters: number;
  /** Distinct local dates with at least one ride. */
  days: number;
};

export const NO_TOTALS: Totals = { rides: 0, distanceMeters: 0, movingSeconds: 0, totalAscentMeters: 0, days: 0 };

/** The rides that count toward totals: everything the rider hasn't left out. */
export function countedRides<R extends Pick<RideView, "excludeFromStats">>(rides: R[]): R[] {
  return rides.filter((r) => !r.excludeFromStats);
}

type Summable = Pick<RideView, "localDate" | "distanceMeters" | "movingSeconds" | "totalAscentMeters">;

export function totals(rides: Summable[]): Totals {
  const days = new Set<string>();
  const t = { ...NO_TOTALS };
  for (const r of rides) {
    t.rides += 1;
    t.distanceMeters += r.distanceMeters ?? 0;
    t.movingSeconds += r.movingSeconds;
    t.totalAscentMeters += r.totalAscentMeters ?? 0;
    days.add(r.localDate);
  }
  t.days = days.size;
  return t;
}

/** Totals per key, for any grouping the caller supplies (ride type here; bike, from the surface). */
export function groupTotals<R extends Summable, K>(rides: R[], key: (r: R) => K): Map<K, Totals> {
  const groups = new Map<K, R[]>();
  for (const r of rides) {
    const k = key(r);
    const list = groups.get(k);
    if (list) list.push(r);
    else groups.set(k, [r]);
  }
  return new Map([...groups].map(([k, list]) => [k, totals(list)]));
}

export type Metric = "distance" | "time" | "climb" | "rides";
export const METRICS: Metric[] = ["distance", "time", "climb", "rides"];
export const isMetric = (v: string | undefined): v is Metric => METRICS.includes(v as Metric);

/** One metric off a totals row, in SI (m, s) or a count. */
export function metricValue(t: Totals, metric: Metric): number {
  switch (metric) {
    case "distance":
      return t.distanceMeters;
    case "time":
      return t.movingSeconds;
    case "climb":
      return t.totalAscentMeters;
    case "rides":
      return t.rides;
  }
}

// --- Periods ---

export type Period = {
  kind: "month" | "year" | "all";
  /** The URL value: "2026-11", "2026", "all". */
  param: string;
  /** Inclusive local dates. */
  from: string;
  to: string;
};

const pad = (n: number) => String(n).padStart(2, "0");
const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function monthPeriod(y: number, m: number): Period {
  return { kind: "month", param: `${y}-${pad(m)}`, from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(lastDayOfMonth(y, m))}` };
}

function yearPeriod(y: number): Period {
  return { kind: "year", param: String(y), from: `${y}-01-01`, to: `${y}-12-31` };
}

/**
 * The period a URL names: "YYYY-MM" a month, "YYYY" a year, "all" everything from the first ride
 * to today. Anything else (or nothing) is the current month.
 */
export function parsePeriod(param: string | undefined, today: string, firstRideDate: string | null): Period {
  const [ty, tm] = today.split("-").map(Number);
  if (param === "all") return { kind: "all", param: "all", from: firstRideDate ?? today, to: today };
  const month = param?.match(/^(\d{4})-(\d{2})$/);
  if (month && Number(month[2]) >= 1 && Number(month[2]) <= 12) return monthPeriod(Number(month[1]), Number(month[2]));
  if (param && /^\d{4}$/.test(param)) return yearPeriod(Number(param));
  return monthPeriod(ty, tm);
}

/** The month or year before (−1) or after (+1) this one, as a URL value; null for "all". */
export function stepPeriod(p: Period, dir: -1 | 1): string | null {
  if (p.kind === "all") return null;
  const [y, m] = p.from.split("-").map(Number);
  if (p.kind === "year") return String(y + dir);
  const idx = y * 12 + (m - 1) + dir;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}

/** True while today falls inside the period: its totals are still growing. */
export const inProgress = (p: Period, today: string) => p.from <= today && today <= p.to;

/**
 * What to compare a period with, like for like. A finished month or year → the whole previous one.
 * One still in progress → the previous one up to the same day (Dec 1–3 against Nov 1–3), so a
 * half-ridden month isn't judged against a full one. "All" has nothing before it.
 */
export function comparisonPeriod(p: Period, today: string): { from: string; to: string } | null {
  if (p.kind === "all") return null;
  const prevParam = stepPeriod(p, -1)!;
  const prev = p.kind === "month" ? parsePeriod(prevParam, today, null) : yearPeriod(Number(prevParam));
  if (!inProgress(p, today)) return { from: prev.from, to: prev.to };
  const [, tm, td] = today.split("-").map(Number);
  if (p.kind === "month") {
    const [py, pm] = prev.from.split("-").map(Number);
    return { from: prev.from, to: `${py}-${pad(pm)}-${pad(Math.min(td, lastDayOfMonth(py, pm)))}` };
  }
  const py = Number(prevParam);
  return { from: prev.from, to: `${py}-${pad(tm)}-${pad(Math.min(td, lastDayOfMonth(py, tm)))}` };
}

// --- Over time ---

export type Bucket = { key: string; from: string; to: string };

/**
 * The chart's columns, empty ones included (a calendar, not just the days that happened): a month
 * by day, a year or all-time by month. Never past `to`.
 */
export function timeBuckets(p: Period): Bucket[] {
  if (p.kind === "month") {
    const out: Bucket[] = [];
    for (let d = p.from; d <= p.to; d = addDays(d, 1)) out.push({ key: d, from: d, to: d });
    return out;
  }
  const out: Bucket[] = [];
  let [y, m] = p.from.split("-").map(Number);
  const [ey, em] = p.to.split("-").map(Number);
  while (y < ey || (y === ey && m <= em)) {
    const mp = monthPeriod(y, m);
    out.push({ key: mp.param, from: mp.from, to: mp.to });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** Which bucket a ride's local date falls in (the bucket keys `timeBuckets` made). */
export const bucketOf = (p: Period, localDate: string) => (p.kind === "month" ? localDate : localDate.slice(0, 7));

// --- When ---

/** Monday-first weekday index (0 = Mon … 6 = Sun) of a 'YYYY-MM-DD' date. */
export function weekdayMon(localDate: string): number {
  const [y, m, d] = localDate.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/** Rides and moving time per weekday, Monday first. */
export function byWeekday(rides: Pick<RideView, "localDate" | "movingSeconds">[]): { rides: number; movingSeconds: number }[] {
  const out = Array.from({ length: 7 }, () => ({ rides: 0, movingSeconds: 0 }));
  for (const r of rides) {
    const w = out[weekdayMon(r.localDate)];
    w.rides += 1;
    w.movingSeconds += r.movingSeconds;
  }
  return out;
}

/** Rides and moving time by the hour each ride started, in the rider's timezone. */
export function byStartHour(rides: Pick<RideView, "startedAt" | "movingSeconds">[]): { rides: number; movingSeconds: number }[] {
  const out = Array.from({ length: 24 }, () => ({ rides: 0, movingSeconds: 0 }));
  for (const r of rides) {
    const h = out[localHour(r.startedAt)];
    h.rides += 1;
    h.movingSeconds += r.movingSeconds;
  }
  return out;
}

// --- Heart-rate zones ---

export type HrZoneTotals = {
  /** Seconds per bucket: below zone 1, zones 1–5, above zone 5 (the FIT message's 7 buckets). */
  seconds: number[];
  /** Per limit (6), the lowest and highest bpm any counted ride recorded it at. Zones move a few
   *  bpm as the watch re-estimates max HR, so the sums are by zone, not by exact bpm. */
  limits: { min: number; max: number }[];
  /** How many of the rides carried a zone message. */
  rides: number;
};

/** Sum the watch's own time-in-zone histograms across rides. Rides without one are skipped. */
export function hrZoneTotals(rides: Pick<RideView, "timeInHrZone">[]): HrZoneTotals {
  const seconds = Array<number>(7).fill(0);
  const limits: { min: number; max: number }[] = [];
  let count = 0;
  for (const r of rides) {
    const z = r.timeInHrZone;
    if (!z?.timeInHrZone || z.timeInHrZone.length !== 7 || z.hrZoneHighBoundary?.length !== 6) continue;
    count += 1;
    z.timeInHrZone.forEach((s, i) => (seconds[i] += s));
    z.hrZoneHighBoundary.forEach((b, i) => {
      const l = limits[i];
      limits[i] = l ? { min: Math.min(l.min, b), max: Math.max(l.max, b) } : { min: b, max: b };
    });
  }
  return { seconds, limits, rides: count };
}

// --- Change ---

/** Relative change, or null when there's nothing to compare against. */
export function change(now: number, before: number): number | null {
  if (before === 0) return null;
  return (now - before) / before;
}
