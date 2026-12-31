import { unwrap } from "../../src/data/client";
import type { PieceData } from "../../src/data/piece";
import { settleQuestionableRides } from "../../src/data/sanity";

/** The two rides. Wednesday's is the main recording, not its short first part. */
// `chewsAt`: the stop where he ate, from each ride's own note ("1:25 in", "around 45 minutes in").
const SUNDAY = { date: "2026-12-27", id: "f87294e2-d9e7-4d62-bb36-220aa071ef5b", chewsAt: 86 * 60 };
const WEDNESDAY = { date: "2026-12-30", id: "90a30861-1ee5-4fff-ab9c-f2a869d14ae7", chewsAt: 46.5 * 60 };

/** Below this the bike is standing still (0.5 m/s, about 1 mph). */
const ROLLING_MPS = 0.5;
/** A sample stands for the time to the next one, but never more than this (a paused timer leaves a gap). */
const MAX_HOLD_S = 5;
const TRACE_BUCKET_S = 15;

export type Lap = {
  trail: string;
  startSeconds: number;
  endSeconds: number;
  /** The site's own time for the pass (the device's moving clock). */
  movingSeconds: number;
  /** Mean heart rate while rolling (brief: Derived figures). */
  heartRate: number;
  /** Part of `movingSeconds` spent standing still. */
  stoodSeconds: number;
};

export type Day = {
  date: string;
  bike: string;
  distanceMeters: number;
  movingSeconds: number;
  elapsedSeconds: number;
  avgHeartRate: number;
  maxHeartRate: number;
  temperatureC: number;
  /** Time above the watch's zone 4, from the ride's own histogram, and where that begins. */
  redSeconds: number;
  redFrom: number;
  peak: { seconds: number; heartRate: number };
  chewsAt: number;
  /** Mean heart rate per 15 s, null where nothing was recorded. */
  trace: { step: number; heartRate: (number | null)[] };
  laps: Lap[];
};

export type Snapshot = {
  sunday: Day;
  wednesday: Day;
  /** First time through each trail on each day, same direction, in Wednesday's order. */
  pairs: { trail: string; sunday: Lap; wednesday: Lap }[];
  between: { date: string; bike: string; distanceMeters: number; avgHeartRate: number | null }[];
  /** Wednesday's first bit, recorded separately without heart rate. */
  extra: { distanceMeters: number };
};

const build: PieceData<Snapshot> = async ({ api, fit, log }) => {
  const [list, tags, bikeList] = await Promise.all([
    api.rides.GET("/api/rides", { params: { query: { sport: "cycling", from: SUNDAY.date, to: WEDNESDAY.date, limit: 100 } } }).then(unwrap),
    api.garage.GET("/api/garage/rides", { params: { query: { limit: 100 } } }).then(unwrap),
    api.garage.GET("/api/garage/bikes", { params: { query: { includeRetired: true } } }).then(unwrap),
  ]);
  const { rides, excluded } = settleQuestionableRides(list.items, {});
  if (excluded.length > 0) throw new Error("A ride in this window is left out of totals. Ask Curtis how to treat it.");
  const bikeName = new Map(bikeList.items.map((b) => [b.id, b.name]));
  const bikeOf = (id: string) => {
    const tag = tags.items.find((t) => t.activityId === id);
    const name = tag && bikeName.get(tag.bikeId);
    if (!name) throw new Error(`Ride ${id} is on no bike.`);
    return name;
  };

  const day = async ({ id, chewsAt }: typeof SUNDAY): Promise<Day> => {
    const ride = rides.find((r) => r.id === id);
    if (!ride) throw new Error(`Ride ${id} is not in the window.`);
    const [{ data }, passes] = await Promise.all([
      fit(id),
      api.trails.GET("/api/trails/passes", { params: { query: { rideId: id } } }).then(unwrap),
    ]);
    const t = data.t as number[];
    const hr = data.heartRate;
    const speed = data.speed;
    const hold = t.map((s, i) => Math.min((t[i + 1] ?? s) - s, MAX_HOLD_S));

    /** Rolling seconds and mean heart rate over them, between two times. */
    const rolling = (from: number, to: number) => {
      let seconds = 0;
      let sum = 0;
      for (let i = 0; i < t.length; i++) {
        if (t[i] < from || t[i] >= to || hr[i] == null || (speed[i] ?? 0) < ROLLING_MPS) continue;
        seconds += hold[i];
        sum += hr[i]! * hold[i];
      }
      return { seconds, heartRate: sum / seconds };
    };

    const laps = passes.items
      .filter((p) => p.direction === "forward")
      .map((p): Lap => {
        const r = rolling(p.startSeconds, p.endSeconds);
        return {
          trail: p.trail.name,
          startSeconds: p.startSeconds,
          endSeconds: p.endSeconds,
          movingSeconds: p.movingSeconds,
          heartRate: r.heartRate,
          stoodSeconds: Math.max(0, p.movingSeconds - r.seconds),
        };
      })
      .sort((a, b) => a.startSeconds - b.startSeconds);

    const trace: (number | null)[] = [];
    for (let from = 0; from < ride.elapsedSeconds; from += TRACE_BUCKET_S) {
      const inside = hr.filter((v, i) => v != null && t[i] >= from && t[i] < from + TRACE_BUCKET_S) as number[];
      trace.push(inside.length ? inside.reduce((a, b) => a + b, 0) / inside.length : null);
    }
    const top = hr.reduce<number>((best, v, i) => (v != null && v > (hr[best] ?? 0) ? i : best), 0);
    // Seven buckets: below zone 1, zones 1 to 5, above the max setting. Zone 5 starts at limit [4].
    const z = ride.timeInHrZone?.timeInHrZone;
    const limits = ride.timeInHrZone?.hrZoneHighBoundary;
    if (!z || z.length !== 7 || !limits || ride.avgHeartRate == null || ride.maxHeartRate == null || ride.avgTemperatureC == null) {
      throw new Error(`Ride ${id} is missing heart rate, zones or temperature.`);
    }
    return {
      date: ride.localDate,
      bike: bikeOf(id),
      distanceMeters: ride.distanceMeters ?? 0,
      movingSeconds: ride.movingSeconds,
      elapsedSeconds: ride.elapsedSeconds,
      avgHeartRate: ride.avgHeartRate,
      maxHeartRate: ride.maxHeartRate,
      temperatureC: ride.avgTemperatureC,
      redSeconds: z[5] + z[6],
      redFrom: limits[4],
      peak: { seconds: t[top], heartRate: hr[top]! },
      chewsAt,
      trace: { step: TRACE_BUCKET_S, heartRate: trace },
      laps,
    };
  };

  const [sunday, wednesday] = await Promise.all([day(SUNDAY), day(WEDNESDAY)]);
  if (sunday.redFrom !== wednesday.redFrom) throw new Error("The watch's zones changed between the two rides.");

  // The connectors are too short for a mean heart rate to say anything.
  const isConnector = (name: string) => / to /.test(name);
  const seen = new Set<string>();
  const pairs: Snapshot["pairs"] = [];
  for (const lap of wednesday.laps) {
    if (seen.has(lap.trail) || isConnector(lap.trail)) continue;
    seen.add(lap.trail);
    const before = sunday.laps.find((l) => l.trail === lap.trail);
    if (before) pairs.push({ trail: lap.trail, sunday: before, wednesday: lap });
  }

  const others = rides.filter((r) => r.id !== SUNDAY.id && r.id !== WEDNESDAY.id);
  for (const p of pairs) {
    const f = (l: Lap) => `${Math.round(l.movingSeconds)} s, ${l.heartRate.toFixed(1)} bpm, stood ${l.stoodSeconds.toFixed(0)} s`;
    log(`${p.trail}: ${f(p.sunday)}  ->  ${f(p.wednesday)}`);
  }
  for (const name of ["Shark Fighter", "Magic Meadows", "Smith's Tank", "Rabbit Ear", "Toll Road"]) {
    for (const [d, r] of [["Sun", sunday], ["Wed", wednesday]] as const) {
      log(`${name} ${d}: ${r.laps.filter((l) => l.trail === name).map((l) => `${Math.round(l.movingSeconds)} s @ ${l.heartRate.toFixed(1)} (stood ${l.stoodSeconds.toFixed(0)})`).join(" | ")}`);
    }
  }
  return {
    sunday,
    wednesday,
    pairs,
    between: others
      .filter((r) => r.localDate > SUNDAY.date && r.localDate < WEDNESDAY.date)
      .map((r) => ({ date: r.localDate, bike: bikeOf(r.id), distanceMeters: r.distanceMeters ?? 0, avgHeartRate: r.avgHeartRate })),
    extra: { distanceMeters: others.filter((r) => r.localDate === WEDNESDAY.date).reduce((s, r) => s + (r.distanceMeters ?? 0), 0) },
  };
};

export default build;
