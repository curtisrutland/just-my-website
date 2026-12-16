import { describe, expect, it } from "vitest";
import type { RideJump } from "@/lib/db/schema";
import { isDoubtfulJump, JUMP_MIN_HANG_S, JUMP_MIN_SPEED_MPS, jumpsFromMessages } from "./jumps";
import { jumpsToView } from "./repo";

const t0 = new Date("2026-12-15T21:40:00Z");
const at = (s: number) => new Date(t0.getTime() + s * 1000);

describe("jumpsFromMessages", () => {
  it("normalizes a real-shaped Edge jump: offset, degrees, SI; height and NaN dropped", () => {
    // Copied from the 2026-12-15 Walnut Creek ride's first jump.
    const [j] = jumpsFromMessages(
      [
        {
          timestamp: at(621),
          distance: 2.1033735275268555,
          height: NaN,
          hangTime: 0.4320000112056732,
          score: 69.10273742675781,
          positionLat: 362718479,
          positionLong: -1165530993,
          speed: 4.869,
          enhancedSpeed: 4.869,
        },
      ],
      t0
    );
    expect(j.offsetSeconds).toBe(621);
    expect(j.lat).toBeCloseTo((362718479 * 180) / 2 ** 31, 10);
    expect(j.lon).toBeCloseTo(-97.69368, 4);
    expect(j).toMatchObject({ distanceMeters: 2.1033735275268555, hangTimeSeconds: 0.4320000112056732, speedMps: 4.869 });
    expect(Object.keys(j)).not.toContain("height");
  });

  it("sorts by time and drops jumps without a timestamp or before the start", () => {
    const js = jumpsFromMessages(
      [{ timestamp: at(50), hangTime: 0.4 }, { hangTime: 0.5 }, { timestamp: at(-5), hangTime: 0.5 }, { timestamp: at(10), hangTime: 0.4 }],
      t0
    );
    expect(js.map((j) => j.offsetSeconds)).toEqual([10, 50]);
    expect(js[0]).toMatchObject({ lat: null, lon: null, speedMps: null, score: null });
  });
});

describe("isDoubtfulJump", () => {
  it("flags too little air or too little speed, and nothing else", () => {
    expect(isDoubtfulJump({ hangTimeSeconds: 0.32, speedMps: 5 })).toBe(true); // the detection floor
    expect(isDoubtfulJump({ hangTimeSeconds: 0.46, speedMps: 0.99 })).toBe(true); // 2.2 mph
    expect(isDoubtfulJump({ hangTimeSeconds: JUMP_MIN_HANG_S, speedMps: JUMP_MIN_SPEED_MPS })).toBe(false); // at the line
    expect(isDoubtfulJump({ hangTimeSeconds: 0.53, speedMps: 6.7 })).toBe(false);
  });

  it("never calls a jump doubtful for a missing measure", () => {
    expect(isDoubtfulJump({ hangTimeSeconds: null, speedMps: null })).toBe(false);
    expect(isDoubtfulJump({ hangTimeSeconds: null, speedMps: 1 })).toBe(true);
  });
});

describe("jumpsToView", () => {
  const row = (offsetSeconds: number, hangTimeSeconds: number): RideJump => ({
    id: `j${offsetSeconds}`,
    createdAt: t0,
    rideId: "r",
    offsetSeconds,
    lat: 30.4,
    lon: -97.7,
    distanceMeters: 2,
    hangTimeSeconds,
    score: 60,
    speedMps: 5,
  });

  it("orders, timestamps and marks doubtful", () => {
    const v = jumpsToView([row(90, 0.33), row(30, 0.45)], t0, null);
    expect(v.map((j) => [j.offsetSeconds, j.doubtful])).toEqual([[30, false], [90, true]]);
    expect(v[0].at).toBe("2026-12-15T21:40:30.000Z");
  });

  it("leaves out jumps inside a cut (start inclusive, end exclusive)", () => {
    const v = jumpsToView([row(10, 0.4), row(100, 0.4), row(200, 0.4)], t0, [
      { startSeconds: 100, endSeconds: 200, reason: "drive" },
    ]);
    expect(v.map((j) => j.offsetSeconds)).toEqual([10, 200]);
  });
});
