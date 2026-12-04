import { describe, expect, it } from "vitest";
import { buildRideStats, type StatsBikes } from "./stats-view";
import type { RideView } from "./types";

/** A ride view with only what the stats read; the rest is filler. */
let n = 0;
const ride = (localDate: string, over: Partial<RideView> = {}): RideView =>
  ({
    id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    name: null,
    note: null,
    excludeFromStats: false,
    cuts: null,
    recorded: null,
    cutSummary: null,
    sport: "cycling",
    subSport: "mountain",
    sportProfileName: "MTB",
    startedAt: `${localDate}T23:00:00.000Z`,
    localDate,
    elapsedSeconds: 3600,
    movingSeconds: 3600,
    distanceMeters: 10000,
    totalAscentMeters: 100,
    maxSpeedMps: 8,
    timeInHrZone: null,
    ...over,
  }) as RideView;

const TODAY = "2026-12-03";

describe("buildRideStats: periods and comparison", () => {
  // The log starts 9/15, so October is fully covered and August is before it began.
  const rides = [ride("2026-11-02"), ride("2026-11-02"), ride("2026-11-20", { subSport: "bmx" }), ride("2026-12-02"), ride("2026-10-05"), ride("2026-09-15")];

  it("totals the month, with the whole month before beside it", () => {
    const v = buildRideStats(rides, { period: "2026-11" }, TODAY, null);
    expect(v.period).toMatchObject({ kind: "month", from: "2026-11-01", to: "2026-11-30", inProgress: false, previousParam: "2026-10", nextParam: "2026-12" });
    expect(v.totals).toEqual({ rides: 3, distanceMeters: 30000, movingSeconds: 10800, totalAscentMeters: 300, days: 2 });
    expect(v.comparison).toEqual({ from: "2026-10-01", to: "2026-10-31", partial: false });
    expect(v.previousTotals?.rides).toBe(1);
    expect(v.buckets).toHaveLength(30);
    expect(v.buckets[1].byType).toEqual({ mtb: expect.objectContaining({ rides: 2 }) });
    expect(v.buckets[0].byType).toEqual({});
  });

  it("compares a month in progress with the same days before, and has no next period", () => {
    const v = buildRideStats(rides, {}, TODAY, null);
    expect(v.period).toMatchObject({ param: "2026-12", inProgress: true, nextParam: null });
    expect(v.comparison).toEqual({ from: "2026-11-01", to: "2026-11-03", partial: false });
    expect(v.previousTotals?.rides).toBe(2);
  });

  it("compares with nothing before the log began, and marks a comparison that starts before it", () => {
    expect(buildRideStats(rides, { period: "2026-09" }, TODAY, null).comparison).toBeNull();
    expect(buildRideStats(rides, { period: "2026-11" }, TODAY, null).logStartsOn).toBe("2026-09-15");
    const late = [ride("2026-10-20"), ride("2026-11-10")];
    expect(buildRideStats(late, { period: "2026-11" }, TODAY, null).comparison).toEqual({ from: "2026-10-01", to: "2026-10-31", partial: true });
  });
});

describe("buildRideStats: slices, left-out and suspect rides", () => {
  it("slices by ride type", () => {
    const v = buildRideStats([ride("2026-11-02"), ride("2026-11-03", { subSport: "bmx" })], { period: "2026-11", type: "bmx" }, TODAY, null);
    expect(v.slice).toEqual({ type: "bmx", bike: null, bikeIgnored: false });
    expect(v.totals.rides).toBe(1);
  });

  it("lists rides left out of totals without summing them, and flags counted rides over 30 mph", () => {
    const left = ride("2026-11-05", { excludeFromStats: true, name: "the drive" });
    const fast = ride("2026-11-06", { maxSpeedMps: 20 });
    const v = buildRideStats([ride("2026-11-02"), left, fast], { period: "2026-11" }, TODAY, null);
    expect(v.totals.rides).toBe(2);
    expect(v.leftOut).toEqual([{ id: left.id, localDate: "2026-11-05", name: "the drive", sportProfileName: "MTB" }]);
    expect(v.suspect.map((s) => [s.id, s.maxSpeedMps])).toEqual([[fast.id, 20]]);
  });
});

describe("buildRideStats: bikes come from the caller, or not at all", () => {
  const bikes = ["A", "B", "C", "D", "E"].map((name, i) => ({
    id: `10000000-0000-4000-8000-00000000000${i}`,
    name,
    createdAt: `2026-0${i + 1}-01T00:00:00.000Z`,
    retiredOn: null,
    kind: null as string | null,
  }));
  const rA = ride("2026-11-02");
  const rE = ride("2026-11-03");
  const rU = ride("2026-11-04");
  const garage: StatsBikes = { bikes: [...bikes].reverse(), tagOf: new Map([[rA.id, bikes[0].id], [rE.id, bikes[4].id]]) };

  it("without garage access every bike field is null and a bike slice is ignored", () => {
    const v = buildRideStats([rA, rE, rU], { period: "2026-11", bike: bikes[0].id }, TODAY, null);
    expect(v.bikes).toBeNull();
    expect(v.byBike).toBeNull();
    expect(v.hasUntagged).toBeNull();
    expect(v.buckets.every((b) => b.byBike === null)).toBe(true);
    expect(v.slice).toEqual({ type: null, bike: null, bikeIgnored: true });
    expect(v.totals.rides).toBe(3);
  });

  it("slots bikes by when they joined the garage; the fifth bike and untagged rides fold into other", () => {
    const v = buildRideStats([rA, rE, rU], { period: "2026-11" }, TODAY, garage);
    expect(v.bikes!.map((b) => [b.name, b.slot])).toEqual([["A", 1], ["B", 2], ["C", 3], ["D", 4], ["E", null]]);
    expect(v.hasUntagged).toBe(true);
    expect(Object.fromEntries(v.byBike!.map((b) => [b.key, b.totals.rides]))).toEqual({ [bikes[0].id]: 1, other: 2 });
  });

  it("slices by one bike, or by untagged", () => {
    expect(buildRideStats([rA, rE, rU], { period: "2026-11", bike: bikes[4].id }, TODAY, garage).totals.rides).toBe(1);
    expect(buildRideStats([rA, rE, rU], { period: "2026-11", bike: "untagged" }, TODAY, garage).totals.rides).toBe(1);
    expect(buildRideStats([rA], { period: "2026-11", bike: "nope" }, TODAY, garage).slice.bikeIgnored).toBe(true);
  });
});

describe("buildRideStats: a ride's type is its bike's kind, not its watch profile", () => {
  const checkpoint = { id: "20000000-0000-4000-8000-000000000001", name: "Checkpoint", createdAt: "2026-01-01T00:00:00.000Z", retiredOn: null, kind: "gravel_road" };
  const modelC = { id: "20000000-0000-4000-8000-000000000002", name: "Model C", createdAt: "2026-02-01T00:00:00.000Z", retiredOn: null, kind: "bmx" };
  const unset = { id: "20000000-0000-4000-8000-000000000003", name: "Mystery", createdAt: "2026-03-01T00:00:00.000Z", retiredOn: null, kind: null };
  // Recorded on the MTB profile, ridden on the Checkpoint / the Model C / a bike with no kind; one untagged.
  const onCheckpoint = ride("2026-11-02", { subSport: "mountain", sportProfileName: "MTB" });
  const onModelC = ride("2026-11-03", { subSport: "mountain", sportProfileName: "MTB" });
  const onUnset = ride("2026-11-04", { subSport: "bmx", sportProfileName: "BMX" });
  const untagged = ride("2026-11-05", { subSport: "generic", sportProfileName: "Bike" });
  const all = [onCheckpoint, onModelC, onUnset, untagged];
  const garage: StatsBikes = {
    bikes: [checkpoint, modelC, unset],
    tagOf: new Map([[onCheckpoint.id, checkpoint.id], [onModelC.id, modelC.id], [onUnset.id, unset.id]]),
  };
  const types = (v: ReturnType<typeof buildRideStats>) => Object.fromEntries(v.byType.map((t) => [t.key, t.totals.rides]));

  it("uses the bike's kind for tagged rides; the profile only for an untagged ride or a bike with no kind", () => {
    const v = buildRideStats(all, { period: "2026-11" }, TODAY, garage);
    expect(v.typesFrom).toBe("bike");
    // Checkpoint (MTB profile) → gravel_road; untagged Bike profile → gravel_road; Model C (MTB) → bmx;
    // the no-kind bike's BMX-profile ride → bmx by its profile.
    expect(types(v)).toEqual({ gravel_road: 2, bmx: 2 });
    expect(buildRideStats(all, { period: "2026-11", type: "gravel_road" }, TODAY, garage).totals.rides).toBe(2);
    expect(buildRideStats(all, { period: "2026-11", type: "mtb" }, TODAY, garage).totals.rides).toBe(0);
  });

  it("without the garage every ride falls back to its profile, and says so", () => {
    const v = buildRideStats(all, { period: "2026-11" }, TODAY, null);
    expect(v.typesFrom).toBe("profile");
    expect(types(v)).toEqual({ mtb: 2, bmx: 1, gravel_road: 1 });
  });
});
