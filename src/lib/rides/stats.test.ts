import { describe, expect, it } from "vitest";
import {
  byStartHour,
  byWeekday,
  change,
  comparisonPeriod,
  countedRides,
  groupTotals,
  hrZoneTotals,
  parsePeriod,
  rideType,
  stepPeriod,
  timeBuckets,
  totals,
} from "./stats";

const ride = (over: Record<string, unknown> = {}) => ({
  localDate: "2026-11-03",
  startedAt: "2026-11-03T23:30:00.000Z", // 5:30 PM in Chicago (CST)
  distanceMeters: 10000,
  movingSeconds: 3600,
  totalAscentMeters: 100,
  excludeFromStats: false,
  subSport: "mountain" as string | null,
  timeInHrZone: null as null | { timeInHrZone?: number[]; hrZoneHighBoundary?: number[] },
  ...over,
});

describe("rideType", () => {
  it("falls back from the device's sub-sport to the three kinds (road and gravel are one)", () => {
    expect(rideType({ subSport: "mountain" })).toBe("mtb");
    expect(rideType({ subSport: "gravelCycling" })).toBe("gravel_road");
    expect(rideType({ subSport: "generic" })).toBe("gravel_road");
    expect(rideType({ subSport: "bmx" })).toBe("bmx");
    expect(rideType({ subSport: null })).toBe("other");
    expect(rideType({ subSport: "indoor_cycling" })).toBe("other");
  });
});

describe("totals", () => {
  it("sums distance, time and climbing, counts distinct days, treats missing numbers as absent", () => {
    const t = totals([ride(), ride({ localDate: "2026-11-03", distanceMeters: null, totalAscentMeters: null }), ride({ localDate: "2026-11-05" })]);
    expect(t).toEqual({ rides: 3, distanceMeters: 20000, movingSeconds: 10800, totalAscentMeters: 200, days: 2 });
  });

  it("countedRides drops rides left out of totals", () => {
    expect(countedRides([ride(), ride({ excludeFromStats: true })])).toHaveLength(1);
  });

  it("groupTotals groups by whatever key the caller gives", () => {
    const g = groupTotals([ride(), ride({ subSport: "bmx" }), ride({ subSport: "bmx" })], rideType);
    expect(g.get("bmx")?.rides).toBe(2);
    expect(g.get("mtb")?.rides).toBe(1);
  });
});

describe("periods", () => {
  const today = "2026-12-03";

  it("parses month, year and all; anything else is the current month", () => {
    expect(parsePeriod("2026-11", today, null)).toEqual({ kind: "month", param: "2026-11", from: "2026-11-01", to: "2026-11-30" });
    expect(parsePeriod("2024-02", today, null).to).toBe("2024-02-29");
    expect(parsePeriod("2026", today, null)).toMatchObject({ kind: "year", from: "2026-01-01", to: "2026-12-31" });
    expect(parsePeriod("all", today, "2026-07-28")).toMatchObject({ kind: "all", from: "2026-07-28", to: today });
    expect(parsePeriod(undefined, today, null).param).toBe("2026-12");
    expect(parsePeriod("2026-13", today, null).param).toBe("2026-12");
    expect(parsePeriod("junk", today, null).param).toBe("2026-12");
  });

  it("steps across year boundaries", () => {
    expect(stepPeriod(parsePeriod("2026-01", today, null), -1)).toBe("2025-12");
    expect(stepPeriod(parsePeriod("2026-12", today, null), 1)).toBe("2027-01");
    expect(stepPeriod(parsePeriod("2026", today, null), -1)).toBe("2025");
    expect(stepPeriod(parsePeriod("all", today, null), -1)).toBeNull();
  });

  it("compares a finished month with the whole month before", () => {
    expect(comparisonPeriod(parsePeriod("2026-11", today, null), today)).toEqual({ from: "2026-10-01", to: "2026-10-31" });
  });

  it("compares a month in progress with the same days of the month before", () => {
    expect(comparisonPeriod(parsePeriod("2026-12", today, null), today)).toEqual({ from: "2026-11-01", to: "2026-11-03" });
    // March 31 against a February that has no 31st.
    expect(comparisonPeriod(parsePeriod("2026-03", "2026-03-31", null), "2026-03-31")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });

  it("compares a year in progress with last year up to the same date; all has nothing before it", () => {
    expect(comparisonPeriod(parsePeriod("2026", today, null), today)).toEqual({ from: "2025-01-01", to: "2025-12-03" });
    expect(comparisonPeriod(parsePeriod("2025", today, null), today)).toEqual({ from: "2024-01-01", to: "2024-12-31" });
    expect(comparisonPeriod(parsePeriod("all", today, "2026-07-28"), today)).toBeNull();
  });

  it("buckets a month by day and longer periods by month, empty ones included", () => {
    const nov = timeBuckets(parsePeriod("2026-11", today, null));
    expect(nov).toHaveLength(30);
    expect(nov[0]).toEqual({ key: "2026-11-01", from: "2026-11-01", to: "2026-11-01" });
    const all = timeBuckets(parsePeriod("all", today, "2026-07-28"));
    expect(all.map((b) => b.key)).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(timeBuckets(parsePeriod("2026", today, null))).toHaveLength(12);
  });
});

describe("when", () => {
  it("counts by weekday, Monday first", () => {
    const w = byWeekday([ride({ localDate: "2026-11-02" }), ride({ localDate: "2026-11-08" })]); // Mon, Sun
    expect(w[0].rides).toBe(1);
    expect(w[6].rides).toBe(1);
  });

  it("counts by local start hour, across the DST change", () => {
    const h = byStartHour([
      ride({ startedAt: "2026-11-03T23:30:00.000Z" }), // CST: 17:30
      ride({ startedAt: "2026-10-01T22:30:00.000Z" }), // CDT: 17:30
    ]);
    expect(h[17].rides).toBe(2);
  });
});

describe("hrZoneTotals", () => {
  it("sums the watch's histograms by zone and reports how far the limits moved", () => {
    const z = hrZoneTotals([
      ride({ timeInHrZone: { timeInHrZone: [1, 2, 3, 4, 5, 6, 7], hrZoneHighBoundary: [90, 106, 123, 143, 161, 179] } }),
      ride({ timeInHrZone: { timeInHrZone: [1, 1, 1, 1, 1, 1, 1], hrZoneHighBoundary: [88, 107, 125, 141, 160, 176] } }),
      ride({ timeInHrZone: null }),
    ]);
    expect(z.rides).toBe(2);
    expect(z.seconds).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(z.limits[0]).toEqual({ min: 88, max: 90 });
    expect(z.limits[5]).toEqual({ min: 176, max: 179 });
  });
});

describe("change", () => {
  it("is relative, and null against nothing", () => {
    expect(change(15, 10)).toBeCloseTo(0.5);
    expect(change(5, 0)).toBeNull();
  });
});
