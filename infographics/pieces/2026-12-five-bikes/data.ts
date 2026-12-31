import { addDays } from "../../../src/lib/date";
import { all, unwrap } from "../../src/data/client";
import type { PieceData } from "../../src/data/piece";
import { settleQuestionableRides } from "../../src/data/sanity";

/** The piece covers the first recorded ride to the end of 2026, the last day included (brief: Data). */
const FROM = "2026-07-28";
const TO = "2026-12-31";

/** The name each bike wears on the images, in the order they were first ridden. */
const NAME_ON_PIECE: Record<string, BikeName> = {
  "Neuron 6": "Neuron",
  "Checkpoint ALR4": "Checkpoint",
  "Roscoe 8": "Roscoe",
  "Model C": "Model C",
  Heinz: "Fit 57",
};
const BMX: BikeName[] = ["Model C", "Fit 57"];

/** Two recordings on the same bike less than this far apart are one ride (brief: Derived figures). */
const SAME_RIDE_GAP_SECONDS = 60;

export type BikeName = "Neuron" | "Checkpoint" | "Roscoe" | "Model C" | "Fit 57";

export type Sums = { rides: number; movingSeconds: number; distanceMeters: number; ascentMeters: number };

export type Snapshot = {
  window: { start: string; end: string };
  totals: Sums & { rideDays: number };
  /** Most miles first. */
  bikes: (Sums & { name: BikeName })[];
  /** The BMX bikes' share of all miles and of all time, 0 to 1. */
  bmx: { milesShare: number; timeShare: number };
  /** Monday-start weeks covering the window. */
  weeks: { start: string; rideDays: number; distanceMeters: number; byBike: Partial<Record<BikeName, number>> }[];
  /** Calendar months, `YYYY-MM`. */
  months: (Sums & { month: string; byBike: Partial<Record<BikeName, number>> })[];
  records: {
    longestDistance: { date: string; bike: BikeName; distanceMeters: number };
    longestTime: { date: string; bike: BikeName; movingSeconds: number };
  };
};

const mondayOf = (iso: string) => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));
const empty = (): Sums => ({ rides: 0, movingSeconds: 0, distanceMeters: 0, ascentMeters: 0 });

const build: PieceData<Snapshot> = async ({ api, log }) => {
  const [listed, tags, bikeList] = await Promise.all([
    all((limit, offset) => api.rides.GET("/api/rides", { params: { query: { sport: "cycling", from: FROM, to: TO, limit, offset } } }).then(unwrap)),
    all((limit, offset) => api.garage.GET("/api/garage/rides", { params: { query: { limit, offset } } }).then(unwrap)),
    api.garage.GET("/api/garage/bikes", { params: { query: { includeRetired: true } } }).then(unwrap),
  ]);
  const { rides: kept, excluded } = settleQuestionableRides(listed, {});
  if (excluded.length > 0) throw new Error("A ride in this window is left out of totals. Ask Curtis how to treat it.");

  const bikeName = new Map(bikeList.items.map((b) => [b.id, b.name]));
  const bikeOf = new Map(tags.map((t) => [t.activityId, bikeName.get(t.bikeId)]));

  const recordings = [...kept]
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .map((r) => {
      const name = NAME_ON_PIECE[bikeOf.get(r.id) ?? ""];
      if (!name) throw new Error(`The ride on ${r.localDate} (${r.id}) is on no bike this piece knows. Tag it in the garage first.`);
      return {
        date: r.localDate,
        bike: name,
        startMs: Date.parse(r.startedAt),
        endMs: Date.parse(r.startedAt) + r.elapsedSeconds * 1000,
        movingSeconds: r.movingSeconds,
        distanceMeters: r.distanceMeters ?? 0,
        ascentMeters: r.totalAscentMeters ?? 0,
      };
    });

  // Join the halves of a ride that was saved as two recordings.
  const rides: typeof recordings = [];
  for (const r of recordings) {
    const last = rides.at(-1);
    if (last && last.bike === r.bike && r.startMs - last.endMs < SAME_RIDE_GAP_SECONDS * 1000) {
      last.endMs = r.endMs;
      last.movingSeconds += r.movingSeconds;
      last.distanceMeters += r.distanceMeters;
      last.ascentMeters += r.ascentMeters;
      log(`joined two recordings on ${r.date} (${r.bike})`);
    } else rides.push({ ...r });
  }
  if (rides.length === 0) throw new Error("No rides to draw.");

  const add = (into: Sums, r: (typeof rides)[number]) => {
    into.rides += 1;
    into.movingSeconds += r.movingSeconds;
    into.distanceMeters += r.distanceMeters;
    into.ascentMeters += r.ascentMeters;
  };

  const totals = empty();
  const bikes = new Map<BikeName, Sums & { name: BikeName }>();
  const months = new Map<string, Snapshot["months"][number]>();
  const weeks: Snapshot["weeks"] = [];
  for (let monday = mondayOf(FROM); monday <= TO; monday = addDays(monday, 7)) weeks.push({ start: monday, rideDays: 0, distanceMeters: 0, byBike: {} });

  for (const r of rides) {
    add(totals, r);
    if (!bikes.has(r.bike)) bikes.set(r.bike, { ...empty(), name: r.bike });
    add(bikes.get(r.bike)!, r);
    const key = r.date.slice(0, 7);
    if (!months.has(key)) months.set(key, { ...empty(), month: key, byBike: {} });
    const month = months.get(key)!;
    add(month, r);
    const week = weeks.find((w) => w.start === mondayOf(r.date))!;
    week.distanceMeters += r.distanceMeters;
    for (const group of [month, week]) group.byBike[r.bike] = (group.byBike[r.bike] ?? 0) + r.distanceMeters;
  }
  for (const week of weeks) week.rideDays = new Set(rides.filter((r) => mondayOf(r.date) === week.start).map((r) => r.date)).size;

  const onBmx = rides.filter((r) => BMX.includes(r.bike));
  const share = (key: "distanceMeters" | "movingSeconds") => onBmx.reduce((sum, r) => sum + r[key], 0) / totals[key];
  const farthest = rides.reduce((best, r) => (r.distanceMeters > best.distanceMeters ? r : best));
  const longest = rides.reduce((best, r) => (r.movingSeconds > best.movingSeconds ? r : best));
  log(`${recordings.length} recordings, ${rides.length} rides, the last on ${rides.at(-1)!.date}`);

  // The images say these in words, so a change in the data must stop the build, not make them untrue.
  const december = months.get("2026-12");
  for (const key of ["rides", "distanceMeters", "movingSeconds", "ascentMeters"] as const) {
    if (![...months.values()].every((m) => m === december || m[key] < (december?.[key] ?? 0))) throw new Error(`December is not the biggest month in ${key}.`);
  }
  if (weeks.some((w) => w.rideDays === 0)) throw new Error("A week has no ride.");

  return {
    window: { start: FROM, end: TO },
    totals: { ...totals, rideDays: new Set(rides.map((r) => r.date)).size },
    bikes: [...bikes.values()].sort((a, b) => b.distanceMeters - a.distanceMeters),
    bmx: { milesShare: share("distanceMeters"), timeShare: share("movingSeconds") },
    weeks,
    months: [...months.values()],
    records: {
      longestDistance: { date: farthest.date, bike: farthest.bike, distanceMeters: farthest.distanceMeters },
      longestTime: { date: longest.date, bike: longest.bike, movingSeconds: longest.movingSeconds },
    },
  };
};

export default build;
