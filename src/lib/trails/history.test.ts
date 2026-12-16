import { describe, expect, it } from "vitest";
import { historyOf } from "./repo";
import type { TrailPassView } from "./types";

let n = 0;
const pass = (o: Partial<TrailPassView>): TrailPassView => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  trailId: "00000000-0000-4000-8000-aaaaaaaaaaaa",
  rideId: "00000000-0000-4000-8000-bbbbbbbbbbbb",
  lineVersion: 1,
  direction: "forward",
  startSeconds: 100,
  endSeconds: 200,
  movingSeconds: 100,
  elapsedSeconds: 110,
  distanceMeters: 500,
  jumps: 0,
  doubtfulJumps: 0,
  rideLocalDate: "2026-12-01",
  rideStartedAt: "2026-12-01T14:00:00.000Z",
  ...o,
});

describe("historyOf", () => {
  it("is empty without passes", () => {
    expect(historyOf([])).toEqual({
      passes: 0,
      rides: 0,
      firstRiddenOn: null,
      lastRiddenOn: null,
      jumps: 0,
      forward: null,
      reverse: null,
    });
  });

  it("keeps directions apart, picks the best by moving time and the latest by date", () => {
    const old = pass({ rideId: "00000000-0000-4000-8000-000000000001", rideLocalDate: "2026-09-01", rideStartedAt: "2026-09-01T14:00:00.000Z", movingSeconds: 90, jumps: 2, doubtfulJumps: 3 });
    const mid = pass({ rideId: "00000000-0000-4000-8000-000000000002", rideLocalDate: "2026-10-01", rideStartedAt: "2026-10-01T14:00:00.000Z", movingSeconds: 120, jumps: 1 });
    const newest = pass({ rideId: "00000000-0000-4000-8000-000000000003", rideLocalDate: "2026-12-10", rideStartedAt: "2026-12-10T14:00:00.000Z", movingSeconds: 100 });
    const back = pass({ rideId: "00000000-0000-4000-8000-000000000003", direction: "reverse", rideLocalDate: "2026-12-10", rideStartedAt: "2026-12-10T14:00:00.000Z", startSeconds: 900, movingSeconds: 70 });
    const h = historyOf([mid, back, old, newest]);
    expect(h.passes).toBe(4);
    expect(h.rides).toBe(3);
    expect(h.firstRiddenOn).toBe("2026-09-01");
    expect(h.lastRiddenOn).toBe("2026-12-10");
    expect(h.jumps).toBe(3); // doubtful ones not counted
    expect(h.forward).toMatchObject({ passes: 3, best: { passId: old.id, movingSeconds: 90 }, latest: { passId: newest.id } });
    expect(h.reverse).toMatchObject({ passes: 1, best: { passId: back.id }, latest: { passId: back.id } });
  });

  it("orders laps on one ride by their start for 'latest'", () => {
    const lap1 = pass({ startSeconds: 100 });
    const lap2 = pass({ startSeconds: 500 });
    expect(historyOf([lap1, lap2]).forward!.latest.passId).toBe(lap2.id);
  });
});
