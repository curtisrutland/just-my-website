import { addDays } from "../../../src/lib/date";
import { all, unwrap } from "../../src/data/client";
import type { PieceData } from "../../src/data/piece";

/** The last day is included on purpose (brief: Data). */
const TO = "2026-12-31";
const AVERAGE_DAYS = 7;

/** Weights are pounds. */
export type Snapshot = {
  window: { start: string; end: string; days: number };
  /** One per day: the weigh-in and the weight module's 7-day average. */
  days: { date: string; weight: number; avg: number }[];
  /** Each weigh-in against the day before's. `changes[0]` belongs to the second day. */
  changes: number[];
  counts: { up: number; down: number; same: number };
  /** The 7-day average on its first full week and on the last day. */
  down: { from: { date: string; avg: number }; to: { date: string; avg: number }; pounds: number };
};

const build: PieceData<Snapshot> = async ({ api, log }) => {
  const entries = await all((limit, offset) => api.weight.GET("/api/weight/entries", { params: { query: { limit, offset } } }).then(unwrap));
  const start = entries.map((e) => e.measuredOn).sort()[0];
  const dates: string[] = [];
  for (let day = start; day <= TO; day = addDays(day, 1)) dates.push(day);

  const [rollup, food] = await Promise.all([
    api.weight.GET("/api/weight/rollup", { params: { query: { window: dates.length, end: TO } } }).then(unwrap),
    api.macros.GET("/api/macros/range", { params: { query: { start, end: TO } } }).then(unwrap),
  ]);

  // "Zero missed" is the whole point, so a single gap stops the build.
  const byDate = new Map(rollup.series.map((d) => [d.date, d]));
  const eaten = new Map(food.map((d) => [d.date, d.totals.calories ?? 0]));
  const days = dates.map((date) => {
    const day = byDate.get(date);
    if (day?.weight == null || day.avg == null) throw new Error(`No weigh-in on ${date}: the streak is broken.`);
    if (!eaten.get(date)) throw new Error(`No food logged on ${date}: the streak is broken.`);
    return { date, weight: day.weight, avg: day.avg };
  });

  // A tenth of a pound is the scale's step; rounding keeps 0.30000000000001 out of the counts.
  const changes = days.slice(1).map((d, i) => Math.round((d.weight - days[i].weight) * 10) / 10);
  const from = days[AVERAGE_DAYS - 1];
  const to = days[days.length - 1];
  const counts = { up: changes.filter((c) => c > 0).length, down: changes.filter((c) => c < 0).length, same: changes.filter((c) => c === 0).length };
  log(`${days.length} days, none missed; up ${counts.up}, down ${counts.down}, same ${counts.same}; ${(from.avg - to.avg).toFixed(1)} lb down`);

  return {
    window: { start, end: TO, days: days.length },
    days,
    changes,
    counts,
    down: { from: { date: from.date, avg: from.avg }, to: { date: to.date, avg: to.avg }, pounds: from.avg - to.avg },
  };
};

export default build;
