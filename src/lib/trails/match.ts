/**
 * Trail matching (docs/trails-model.md §Matching): does a ride cover a trail, where, which way, and
 * how fast. Pure: no DB, no Blob. Inputs are a trail's line and a ride's full-detail track (the
 * rides `getRideTrack` view); output is the passes. Lengths are meters in a local flat projection
 * around the trail (exact enough over a park: the error is well under 0.1% across 10 km).
 */

/** Within this distance of the trail's start or end, a ride "reached" it (m). */
export const ENDPOINT_RADIUS_M = 25;
/** Every trail point within this of the ride, and most of the ride within this of the trail (m). */
export const CORRIDOR_M = 15;
/** The share of the ride's distance in a pass that must lie inside the corridor (no detours). */
export const MIN_RIDE_IN_CORRIDOR = 0.9;
/** The ride's distance over a pass, as a share of the trail's length: this far either way. */
export const LENGTH_TOLERANCE = 0.15;

export type LatLon = { lat: number; lon: number };
export type TrailLine = { lat: number[]; lon: number[] };
export type Bounds = { minLat: number; minLon: number; maxLat: number; maxLon: number };

/** The parts of a ride's track the matcher reads (`RideTrackView`). */
export type MatchTrack = {
  t: number[];
  lat: (number | null)[];
  lon: (number | null)[];
  distance: (number | null)[];
  timerSpans: [number, number][];
  cuts: { startSeconds: number; endSeconds: number }[] | null;
  jumps: { offsetSeconds: number; doubtful: boolean }[];
};

export type Pass = {
  direction: "forward" | "reverse";
  startSeconds: number;
  endSeconds: number;
  movingSeconds: number;
  elapsedSeconds: number;
  distanceMeters: number;
  jumps: number;
  doubtfulJumps: number;
};

type XY = [number, number];

/** A flat projection centered on a point: degrees → meters east/north. */
export function projector(origin: LatLon) {
  const kx = 111_320 * Math.cos((origin.lat * Math.PI) / 180);
  const ky = 110_540;
  return (lat: number, lon: number): XY => [(lon - origin.lon) * kx, (lat - origin.lat) * ky];
}

const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Distance from p to segment ab, and where along it (0–1). */
function toSegment(p: XY, a: XY, b: XY): { d: number; u: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const u = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return { d: Math.hypot(p[0] - (a[0] + u * dx), p[1] - (a[1] + u * dy)), u };
}

/** A polyline in meters with its running length, for nearest-point queries. */
class Polyline {
  readonly cum: number[];
  constructor(readonly pts: XY[]) {
    this.cum = [0];
    for (let i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + dist(pts[i - 1], pts[i]));
  }
  get length() {
    return this.cum[this.cum.length - 1];
  }
  /** Nearest distance from p, and the arc length of the nearest point. */
  nearest(p: XY): { d: number; s: number } {
    if (this.pts.length === 1) return { d: dist(p, this.pts[0]), s: 0 };
    let best = { d: Infinity, s: 0 };
    for (let i = 1; i < this.pts.length; i++) {
      const { d, u } = toSegment(p, this.pts[i - 1], this.pts[i]);
      if (d < best.d) best = { d, s: this.cum[i - 1] + u * (this.cum[i] - this.cum[i - 1]) };
    }
    return best;
  }
}

/** A trail line's box. */
export function boundsOf(line: TrailLine): Bounds {
  return {
    minLat: Math.min(...line.lat),
    minLon: Math.min(...line.lon),
    maxLat: Math.max(...line.lat),
    maxLon: Math.max(...line.lon),
  };
}

/** Does a ride's box come within `marginM` of a trail's box? The cheap first filter. */
export function boxesNear(a: Bounds, b: Bounds, marginM = 50): boolean {
  const mLat = marginM / 110_540;
  const mLon = marginM / (111_320 * Math.cos((((a.minLat + a.maxLat) / 2) * Math.PI) / 180));
  return !(a.maxLat + mLat < b.minLat || b.maxLat + mLat < a.minLat || a.maxLon + mLon < b.minLon || b.maxLon + mLon < a.minLon);
}

/**
 * The stretch of a ride between two times, as a trail line: the GPS points with `t` in
 * [start, end], and its length from the device's odometer (the path's own length when the odometer
 * is missing). Null when the stretch has fewer than two GPS points.
 */
export function lineFromTrack(
  track: Pick<MatchTrack, "t" | "lat" | "lon" | "distance">,
  startSeconds: number,
  endSeconds: number
): { line: TrailLine; lengthMeters: number } | null {
  const idx: number[] = [];
  for (let i = 0; i < track.t.length; i++) {
    if (track.t[i] >= startSeconds && track.t[i] <= endSeconds && track.lat[i] != null && track.lon[i] != null) idx.push(i);
  }
  if (idx.length < 2) return null;
  const line = { lat: idx.map((i) => track.lat[i]!), lon: idx.map((i) => track.lon[i]!) };
  const d0 = track.distance[idx[0]];
  const d1 = track.distance[idx[idx.length - 1]];
  let lengthMeters = d0 != null && d1 != null && d1 > d0 ? d1 - d0 : 0;
  if (!lengthMeters) {
    const proj = projector({ lat: line.lat[0], lon: line.lon[0] });
    lengthMeters = new Polyline(line.lat.map((la, k) => proj(la, line.lon[k]))).length;
  }
  return { line, lengthMeters };
}

/** Seconds the timer ran between a and b (the device's moving clock). */
function timerSecondsBetween(spans: [number, number][], a: number, b: number): number {
  let s = 0;
  for (const [from, to] of spans) s += Math.max(0, Math.min(to, b) - Math.max(from, a));
  return s;
}

/**
 * Every pass a ride makes over a trail (docs/trails-model.md §Matching): it reaches one end, follows
 * the whole trail inside the corridor, reaches the other end, and its distance is within the length
 * tolerance. Either direction; laps give several passes; a stretch touching a cut is not a pass.
 */
/** What the matcher saw for one candidate stretch (for tuning the tolerances, never stored). */
export type CandidateInfo = {
  startSeconds: number;
  endSeconds: number;
  distanceMeters: number;
  /** The farthest any trail point lies from the ride (m); null when the length check failed first. */
  worstTrailGapM: number | null;
  /** Where along the trail (0 = start, 1 = end) that farthest point is; null when not measured. */
  worstTrailGapAt: number | null;
  /** Share of the ride's distance within the corridor; null when not reached. */
  rideInCorridor: number | null;
  outcome: "pass" | "length" | "cut" | "trail-gap" | "detour";
};

export function findPasses(
  trail: { line: TrailLine; lengthMeters: number },
  track: MatchTrack,
  opts: { onCandidate?: (info: CandidateInfo) => void; corridorM?: number } = {}
): Pass[] {
  const { onCandidate } = opts;
  const corridor = opts.corridorM ?? CORRIDOR_M;
  const { line } = trail;
  if (line.lat.length < 2) return [];
  const proj = projector({ lat: line.lat[0], lon: line.lon[0] });
  const trailPoly = new Polyline(line.lat.map((la, k) => proj(la, line.lon[k])));
  const start = trailPoly.pts[0];
  const end = trailPoly.pts[trailPoly.pts.length - 1];
  const L = trail.lengthMeters > 0 ? trail.lengthMeters : trailPoly.length;

  // The ride's GPS points, projected, with their record index.
  const pts: { i: number; p: XY }[] = [];
  for (let i = 0; i < track.t.length; i++) {
    const la = track.lat[i];
    const lo = track.lon[i];
    if (la != null && lo != null) pts.push({ i, p: proj(la, lo) });
  }
  if (pts.length < 2) return [];

  // Ride distance between two points (odometer, else the path between them).
  const pathCum = [0];
  for (let k = 1; k < pts.length; k++) pathCum.push(pathCum[k - 1] + dist(pts[k - 1].p, pts[k].p));
  const rideDist = (ka: number, kb: number) => {
    const a = track.distance[pts[ka].i];
    const b = track.distance[pts[kb].i];
    return a != null && b != null && b >= a ? b - a : pathCum[kb] - pathCum[ka];
  };

  // Visits: runs of points within the radius of an end; each visit is its closest approach.
  const visits = (target: XY) => {
    const out: number[] = [];
    let run: { k: number; d: number } | null = null;
    for (let k = 0; k < pts.length; k++) {
      const d = dist(pts[k].p, target);
      if (d <= ENDPOINT_RADIUS_M) {
        if (!run || d < run.d) run = { k, d };
      } else if (run) {
        out.push(run.k);
        run = null;
      }
    }
    if (run) out.push(run.k);
    return out;
  };
  const atStart = visits(start);
  const atEnd = visits(end);

  const inCut = (a: number, b: number) => (track.cuts ?? []).some((c) => a < c.endSeconds && b > c.startSeconds);

  /** The corridor checks and the direction, for the ride stretch ka..kb. Null when it isn't a pass. */
  let gap = 0;
  let gapAt = 0;
  let share = 0;
  const check = (ka: number, kb: number): "forward" | "reverse" | "trail-gap" | "detour" => {
    const stretch = new Polyline(pts.slice(ka, kb + 1).map((x) => x.p));
    // (a) the ride covered the whole trail: every trail point is near the ride. The ends are
    // judged like the endpoint visits (within the endpoint radius), the interior by the corridor:
    // a ride that turns at a junction a few meters short of where the marked stretch stopped has
    // still ridden the trail.
    gap = 0;
    gapAt = 0;
    share = 0;
    let endGapFails = false;
    const total = trailPoly.length;
    trailPoly.pts.forEach((tp, j) => {
      const d = stretch.nearest(tp).d;
      const s = trailPoly.cum[j];
      if (s < ENDPOINT_RADIUS_M || total - s < ENDPOINT_RADIUS_M) {
        if (d > ENDPOINT_RADIUS_M) endGapFails = true;
        return;
      }
      if (d > gap) {
        gap = d;
        gapAt = total ? s / total : 0;
      }
    });
    if (endGapFails) return "trail-gap";
    if (gap > corridor && !onCandidate) return "trail-gap";
    // (b) no detours: most of the ride's distance is near the trail.
    let inside = 0;
    const along: number[] = [];
    for (let k = 1; k < stretch.pts.length; k++) {
      const n = trailPoly.nearest(stretch.pts[k]);
      along.push(n.s);
      if (n.d <= corridor) inside += stretch.cum[k] - stretch.cum[k - 1];
    }
    share = stretch.length > 0 ? inside / stretch.length : 1;
    if (gap > corridor) return "trail-gap";
    if (share < MIN_RIDE_IN_CORRIDOR) return "detour";
    // Direction: the trend of the ride's position along the trail, ignoring the ends (a loop's
    // start and end are the same place, so its first and last points say nothing).
    const lo = Math.floor(along.length * 0.15);
    const mid = along.slice(lo, Math.max(lo + 2, along.length - lo));
    if (mid.length < 2) return dist(stretch.pts[0], start) <= dist(stretch.pts[0], end) ? "forward" : "reverse";
    const n = mid.length;
    const mx = (n - 1) / 2;
    const my = mid.reduce((a, b) => a + b, 0) / n;
    let cov = 0;
    mid.forEach((y, x) => (cov += (x - mx) * (y - my)));
    return cov >= 0 ? "forward" : "reverse";
  };

  // For each end-visit in order, the latest start-visit before it (after the last pass) that makes
  // a pass: the shortest stretch wins, and laps follow one another.
  const ends = [...new Set([...atStart, ...atEnd])].sort((a, b) => a - b);
  const passes: Pass[] = [];
  let cursor = -1;
  for (const kb of ends) {
    if (kb <= cursor) continue;
    const startsFor = [
      ...(atEnd.includes(kb) ? atStart : []),
      ...(atStart.includes(kb) ? atEnd : []),
    ];
    // `>= cursor`: the visit that ended one pass can start the next (laps of a loop, or riding a
    // trail back the way you came).
    const candidates = [...new Set(startsFor)].filter((ka) => ka >= cursor && ka < kb).sort((a, b) => b - a);
    for (const ka of candidates) {
      const d = rideDist(ka, kb);
      const ta = track.t[pts[ka].i];
      const tb = track.t[pts[kb].i];
      const report = (outcome: CandidateInfo["outcome"], measured: boolean) =>
        onCandidate?.({
          startSeconds: ta,
          endSeconds: tb,
          distanceMeters: d,
          worstTrailGapM: measured ? gap : null,
          worstTrailGapAt: measured ? gapAt : null,
          rideInCorridor: measured ? share : null,
          outcome,
        });
      if (d > L * (1 + LENGTH_TOLERANCE)) {
        report("length", false);
        break; // earlier starts only get longer
      }
      if (d < L * (1 - LENGTH_TOLERANCE)) {
        report("length", false);
        continue;
      }
      if (inCut(ta, tb)) {
        report("cut", false);
        continue;
      }
      const direction = check(ka, kb);
      report(direction === "forward" || direction === "reverse" ? "pass" : direction, true);
      if (direction !== "forward" && direction !== "reverse") continue;
      const inWindow = track.jumps.filter((j) => j.offsetSeconds >= ta && j.offsetSeconds <= tb);
      passes.push({
        direction,
        startSeconds: ta,
        endSeconds: tb,
        movingSeconds: timerSecondsBetween(track.timerSpans, ta, tb),
        elapsedSeconds: tb - ta,
        distanceMeters: d,
        jumps: inWindow.filter((j) => !j.doubtful).length,
        doubtfulJumps: inWindow.filter((j) => j.doubtful).length,
      });
      cursor = kb;
      break;
    }
  }
  return passes;
}
