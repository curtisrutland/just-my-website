import { describe, expect, it } from "vitest";
import { boundsOf, boxesNear, findPasses, lineFromTrack, type MatchTrack } from "./match";

// A local frame around Walnut Creek: meters east/north → degrees.
const O = { lat: 30.4, lon: -97.69 };
const KX = 111_320 * Math.cos((O.lat * Math.PI) / 180);
const KY = 110_540;
const deg = ([x, y]: [number, number]) => ({ lat: O.lat + y / KY, lon: O.lon + x / KX });

/** Points every `step` m along a polyline given in meters. */
function densify(pts: [number, number][], step = 5): [number, number][] {
  const out: [number, number][] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / step));
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
  }
  return out;
}

/** A ride along `path` (meters) at 5 m/s, one record per second, with an odometer. */
function ride(path: [number, number][], extra: Partial<MatchTrack> = {}): MatchTrack {
  const pts = densify(path);
  let odo = 0;
  const distance = pts.map((p, i) => (i === 0 ? 0 : (odo += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]))));
  const t = pts.map((_, i) => i);
  return {
    t,
    lat: pts.map((p) => deg(p).lat),
    lon: pts.map((p) => deg(p).lon),
    distance,
    timerSpans: [[0, t[t.length - 1]]],
    cuts: null,
    jumps: [],
    ...extra,
  };
}

// The trail: an L, 300 m east then 200 m north, from (0,0) to (300,200).
const TRAIL_PATH: [number, number][] = [
  [0, 0],
  [300, 0],
  [300, 200],
];
const trailLine = () => {
  const pts = densify(TRAIL_PATH, 5).map(deg);
  return { line: { lat: pts.map((p) => p.lat), lon: pts.map((p) => p.lon) }, lengthMeters: 500 };
};
const rev = <T,>(a: T[]) => [...a].reverse();

describe("findPasses", () => {
  it("finds a forward pass with a lead-in and lead-out, timed from the trail's ends", () => {
    const p = findPasses(trailLine(), ride([[-200, 0], ...TRAIL_PATH, [300, 400]]));
    expect(p).toHaveLength(1);
    expect(p[0].direction).toBe("forward");
    expect(p[0].distanceMeters).toBeCloseTo(500, -1);
    expect(p[0].elapsedSeconds).toBeCloseTo(100, -1);
  });

  it("finds the reverse direction", () => {
    const p = findPasses(trailLine(), ride([[300, 400], ...rev(TRAIL_PATH), [-200, 0]]));
    expect(p.map((x) => x.direction)).toEqual(["reverse"]);
  });

  it("tolerates GPS wander inside the corridor", () => {
    // GPS drifts smoothly: a 10 m sway with an 80 m wavelength, both axes.
    const wobbly = densify(TRAIL_PATH).map(([x, y], i) => {
      const w = 10 * Math.sin((i * 5 * 2 * Math.PI) / 80);
      return [x + w, y + w * 0.6] as [number, number];
    });
    expect(findPasses(trailLine(), ride(wobbly))).toHaveLength(1);
  });

  it("counts a ride that turns off at a junction just short of the marked end", () => {
    // The marked stretch ran 18 m past the corner of a junction; this ride turns there.
    const pts = densify([[0, 0], [300, 0], [300, 200], [318, 200]], 5).map(deg);
    const trail = { line: { lat: pts.map((p) => p.lat), lon: pts.map((p) => p.lon) }, lengthMeters: 518 };
    expect(findPasses(trail, ride([[-200, 0], ...TRAIL_PATH, [300, 400]]))).toHaveLength(1);
    // …but not one that stops 40 m short, mid-trail.
    expect(findPasses(trail, ride([[-200, 0], [300, 0], [300, 160], [500, 160]]))).toEqual([]);
  });

  it("refuses a ride that covers only part of the trail", () => {
    expect(findPasses(trailLine(), ride([[-200, 0], [300, 0], [500, 0]]))).toEqual([]);
  });

  it("refuses a ride that reaches both ends by another way", () => {
    // Straight across the diagonal: both ends, ~360 m, never the corner.
    expect(findPasses(trailLine(), ride([[0, 0], [300, 200]]))).toEqual([]);
  });

  it("refuses a detour down a side trail and back", () => {
    // Out 120 m north from the corner and back: the distance tolerance catches it.
    const path: [number, number][] = [[0, 0], [300, 0], [300, 60], [180, 60], [300, 60], [300, 200]];
    expect(findPasses(trailLine(), ride(path))).toEqual([]);
  });

  it("counts laps of a loop as separate passes", () => {
    const loop: [number, number][] = [[0, 0], [200, 0], [200, 200], [0, 200], [0, 0]];
    const pts = densify(loop, 5).map(deg);
    const trail = { line: { lat: pts.map((p) => p.lat), lon: pts.map((p) => p.lon) }, lengthMeters: 800 };
    const threeLaps: [number, number][] = [[-100, 0], ...loop, ...loop.slice(1), ...loop.slice(1), [-100, 0]];
    const p = findPasses(trail, ride(threeLaps));
    expect(p).toHaveLength(3);
    expect(p.every((x) => x.direction === "forward")).toBe(true);
    expect(p[1].startSeconds).toBe(p[0].endSeconds);
  });

  it("finds a loop ridden backwards", () => {
    const loop: [number, number][] = [[0, 0], [200, 0], [200, 200], [0, 200], [0, 0]];
    const pts = densify(loop, 5).map(deg);
    const trail = { line: { lat: pts.map((p) => p.lat), lon: pts.map((p) => p.lon) }, lengthMeters: 800 };
    expect(findPasses(trail, ride([[-100, 0], ...rev(loop), [-100, 0]])).map((x) => x.direction)).toEqual(["reverse"]);
  });

  it("finds out-and-back as one pass each way", () => {
    const p = findPasses(trailLine(), ride([[-100, 0], ...TRAIL_PATH, ...rev(TRAIL_PATH), [-100, 0]]));
    expect(p.map((x) => x.direction)).toEqual(["forward", "reverse"]);
  });

  it("skips a pass that touches a cut", () => {
    const r = ride([[-200, 0], ...TRAIL_PATH, [300, 400]]);
    expect(findPasses(trailLine(), { ...r, cuts: [{ startSeconds: 80, endSeconds: 90 }] })).toEqual([]);
    expect(findPasses(trailLine(), { ...r, cuts: [{ startSeconds: 0, endSeconds: 10 }] })).toHaveLength(1);
  });

  it("counts moving time from the timer and splits jumps into real and doubtful", () => {
    const r = ride([[-200, 0], ...TRAIL_PATH, [300, 400]]);
    const [pass] = findPasses(trailLine(), {
      ...r,
      timerSpans: [
        [0, 70],
        [90, 400],
      ],
      jumps: [
        { offsetSeconds: 10, doubtful: false }, // before the trail
        { offsetSeconds: 60, doubtful: false },
        { offsetSeconds: 100, doubtful: true },
        { offsetSeconds: 110, doubtful: false },
        { offsetSeconds: 300, doubtful: false }, // after
      ],
    });
    expect(pass.elapsedSeconds - pass.movingSeconds).toBeCloseTo(20, 5);
    expect(pass.jumps).toBe(2);
    expect(pass.doubtfulJumps).toBe(1);
  });

  it("returns nothing for a ride without GPS", () => {
    const r = ride(TRAIL_PATH);
    expect(findPasses(trailLine(), { ...r, lat: r.lat.map(() => null), lon: r.lon.map(() => null) })).toEqual([]);
  });
});

describe("lineFromTrack", () => {
  it("takes the GPS points in the window and the odometer's length", () => {
    const r = ride(TRAIL_PATH);
    const out = lineFromTrack(r, 10, 60)!;
    expect(out.line.lat).toHaveLength(51);
    expect(out.lengthMeters).toBeCloseTo(250, 0);
  });

  it("skips points without GPS and is null under two points", () => {
    const r = ride(TRAIL_PATH);
    r.lat[20] = null;
    expect(lineFromTrack(r, 10, 30)!.line.lat).toHaveLength(20);
    expect(lineFromTrack(r, 10, 10)).toBeNull();
  });
});

describe("boxes", () => {
  it("box of a line, and nearness with a margin", () => {
    const b = boundsOf(trailLine().line);
    expect(b.maxLon).toBeGreaterThan(b.minLon);
    const east = { minLat: b.minLat, maxLat: b.maxLat, minLon: b.maxLon + 40 / KX, maxLon: b.maxLon + 100 / KX };
    expect(boxesNear(b, east, 50)).toBe(true);
    expect(boxesNear(b, east, 30)).toBe(false);
  });
});
