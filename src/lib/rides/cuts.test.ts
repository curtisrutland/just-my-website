import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyCuts, cutsCoverAll, normalizeCuts, suggestCuts, type Cut, type DeviceFacts } from "./cuts";
import { timerSpansFromEvents, type TimerSpan } from "./fit";

/**
 * Ride cuts (docs/archive/ride-cuts-spec.md). The fixtures are real rides exported by
 * scripts/export-cut-fixtures.ts with no position data: the 11/7 pump track (drive at the end),
 * the 9/26 MTB ride (drive in the middle, then the timer stopped), and 10/18, the ride that came
 * closest to looking like a drive without being one.
 */

type Fixture = {
  device: DeviceFacts;
  timerSpans: TimerSpan[];
  samples: Record<string, (number | null)[]>;
  stream: { resolutionSeconds: number; data: Record<string, (number | null)[]> };
};
const load = (name: string): Fixture => JSON.parse(readFileSync(join(__dirname, "fixtures", `${name}.json`), "utf8"));
const nov7 = load("cuts-2026-11-07");
const sep26 = load("cuts-2026-09-26");
const oct18 = load("cuts-nearmiss-2026-10-18");

const MI = 1609.344;
const MPH = 2.2369363;
const FT = 3.280839895;
const drive = (startSeconds: number, endSeconds: number): Cut => ({ startSeconds, endSeconds, reason: "drive" });

describe("normalizeCuts", () => {
  it("sorts, clamps to the recording and merges overlapping cuts (the first reason wins)", () => {
    const out = normalizeCuts(
      [
        { startSeconds: 500, endSeconds: 9999, reason: "drive" },
        { startSeconds: -5, endSeconds: 100, reason: "walk" },
        { startSeconds: 80, endSeconds: 120, reason: "other" },
      ],
      1000
    );
    expect(out).toEqual([
      { startSeconds: 0, endSeconds: 120, reason: "walk" },
      { startSeconds: 500, endSeconds: 1000, reason: "drive" },
    ]);
  });

  it("drops cuts outside the recording, and knows when cuts leave nothing", () => {
    expect(normalizeCuts([drive(2000, 3000)], 1000)).toEqual([]);
    expect(cutsCoverAll([drive(0, 600), drive(590, 1000)], 1000)).toBe(true);
    expect(cutsCoverAll([drive(0, 600)], 1000)).toBe(false);
  });
});

describe("timerSpansFromEvents", () => {
  const t0 = new Date("2026-01-01T00:00:00Z");
  const ev = (eventType: string, s: number) => ({ event: "timer", eventType, timestamp: new Date(t0.getTime() + s * 1000) });

  it("pairs starts with stops, and runs an unstopped timer to the end", () => {
    expect(timerSpansFromEvents([ev("start", 0), ev("stopAll", 100), ev("start", 160), ev("stop", 200), ev("start", 250)], t0, 300)).toEqual([
      [0, 100],
      [160, 200],
      [250, 300],
    ]);
  });

  it("treats a file with no timer events as running throughout", () => {
    expect(timerSpansFromEvents([], t0, 300)).toEqual([[0, 300]]);
  });

  it("the real 9/26 timer stopped from 50:38 to 66:35 (the gap after the drive)", () => {
    expect(sep26.timerSpans.map(([a, b]) => [Math.round(a), Math.round(b)])).toEqual([
      [0, 3038],
      [3995, 4837],
    ]);
  });
});

describe("applyCuts: no cuts reproduces the device", () => {
  // The averaging and maxima are only trustworthy if, with nothing cut, they land on the device's
  // own numbers. This is the check that the method matches how the device counts.
  for (const [name, f] of [
    ["11/7", nov7],
    ["9/26", sep26],
    ["10/18", oct18],
  ] as const) {
    it(name, () => {
      const a = applyCuts(f.device, f.samples, f.timerSpans, []);
      expect(a.distanceMeters).toBe(f.device.distanceMeters);
      expect(a.movingSeconds).toBe(f.device.movingSeconds);
      expect(a.totalAscentMeters).toBe(f.device.totalAscentMeters);
      expect(a.maxSpeedMps).toBeCloseTo(f.device.maxSpeedMps!, 1);
      expect(Math.abs(a.avgHeartRate! - f.device.avgHeartRate!)).toBeLessThanOrEqual(1);
      expect(Math.abs(a.maxHeartRate! - f.device.maxHeartRate!)).toBeLessThanOrEqual(1);
      const zones = (a.timeInHrZone as { timeInHrZone: number[] }).timeInHrZone;
      expect(zones).toEqual((f.device.timeInHrZone as { timeInHrZone: number[] }).timeInHrZone);
      expect(a.removed).toEqual({ distanceMeters: 0, movingSeconds: 0, elapsedSeconds: 0, totalAscentMeters: 0 });
    });
  }
});

describe("suggestCuts", () => {
  it("11/7: the drive home, from the end of the stop where the bike went on the car to the end", () => {
    const [cut, ...rest] = suggestCuts(nov7.stream, null);
    expect(rest).toEqual([]);
    expect(cut.reason).toBe("drive");
    expect(cut.startSeconds).toBe(3560); // 59:20, the last bucket of the minute stood still
    expect(cut.endSeconds).toBe(3930); // the end of the recording
  });

  it("9/26: the mid-ride drive, from the trailhead stop to where the timer stopped", () => {
    const cuts = suggestCuts(sep26.stream, null);
    expect(cuts).toEqual([drive(2700, 3040)]);
  });

  it("10/18: the closest non-drive (25+ mph for 20 s on a descent) is left alone", () => {
    expect(suggestCuts(oct18.stream, null)).toEqual([]);
  });

  it("suggests nothing once a ride is reviewed, even with no cuts", () => {
    expect(suggestCuts(nov7.stream, [])).toEqual([]);
    expect(suggestCuts(nov7.stream, [drive(3560, 3930)])).toEqual([]);
    expect(suggestCuts(null, null)).toEqual([]);
  });
});

describe("applyCuts: the two real drives", () => {
  it("11/7 keeps the riding: 2.48 mi, ~59 min, ~292 ft, top speed back under 16 mph", () => {
    const a = applyCuts(nov7.device, nov7.samples, nov7.timerSpans, suggestCuts(nov7.stream, null));
    expect(a.distanceMeters! / MI).toBeCloseTo(2.48, 2);
    expect(a.removed.distanceMeters / MI).toBeCloseTo(2.55, 2);
    // Distance is exact: kept + removed is the device's total.
    expect(a.distanceMeters! + a.removed.distanceMeters).toBeCloseTo(nov7.device.distanceMeters!, 6);
    // The Instinct's timer ran the whole recording, so the cut's time is its whole length.
    expect(a.removed.movingSeconds).toBeCloseTo(3920 - 3560, 6);
    expect(a.movingSeconds).toBeCloseTo(nov7.device.movingSeconds - (3920 - 3560), 6);
    expect(Math.round(a.totalAscentMeters! * FT)).toBe(292);
    expect(a.maxSpeedMps! * MPH).toBeLessThan(16);
    expect(a.avgSpeedMps).toBeCloseTo(a.distanceMeters! / a.movingSeconds, 9);
    expect(a.normalizedPowerWatts).toBeNull();
    // The zone histogram loses about the cut's time (the drive sat in the lowest zones).
    const sum = (z: unknown) => (z as { timeInHrZone: number[] }).timeInHrZone.reduce((s, x) => s + x, 0);
    expect(sum(nov7.device.timeInHrZone) - sum(a.timeInHrZone)).toBeCloseTo(a.removed.movingSeconds, -1);
  });

  it("9/26 keeps the riding on both sides of the drive: 3.76 mi, ~253 ft, 17 mph top", () => {
    const a = applyCuts(sep26.device, sep26.samples, sep26.timerSpans, [drive(2700, 3040)]);
    expect(a.distanceMeters! / MI).toBeCloseTo(3.76, 2);
    expect(Math.round(a.totalAscentMeters! * FT)).toBe(253);
    expect(a.maxSpeedMps! * MPH).toBeCloseTo(17.0, 0);
    // Only the timer-running part of the cut counts: the timer stopped at 3038.
    expect(a.removed.movingSeconds).toBeCloseTo(3038 - 2700, 0);
    expect(a.removed.elapsedSeconds).toBe(340);
  });

  it("a cut over a timer stop removes no timer time for the stopped part", () => {
    const a = applyCuts(sep26.device, sep26.samples, sep26.timerSpans, [drive(3100, 3900)]);
    expect(a.removed.movingSeconds).toBe(0);
    expect(a.removed.elapsedSeconds).toBe(800);
    expect(a.movingSeconds).toBe(sep26.device.movingSeconds);
  });
});
