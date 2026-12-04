import {
  bucketOf,
  byStartHour,
  byWeekday,
  comparisonPeriod,
  countedRides,
  groupTotals,
  hrZoneTotals,
  inProgress,
  isRideType,
  NO_TOTALS,
  parsePeriod,
  PLAUSIBLE_MAX_SPEED_MPS,
  RIDE_TYPES,
  rideType,
  stepPeriod,
  timeBuckets,
  totals,
  type RideType,
  type Totals,
} from "./stats";
import type { RideStatsQuery, RideStatsView, RideView } from "./types";

/**
 * The riding stats view (docs/ios-app.md §11): everything the web `/rides/stats` page and
 * `GET /api/rides/stats` show, built once so the two can't drift. Pure: no DB, no garage import.
 *
 * Bikes are a GARAGE fact, so they arrive as plain data from the caller (a surface, which may read
 * both modules, CONVENTIONS §9). `bikes: null` means the caller can't read the garage: every bike
 * field in the view is then null and a bike slice is ignored.
 */

/** What a surface hands over from the garage: the bikes and which bike each ride was on. */
export type StatsBikes = {
  /** `kind` (mtb | gravel_road | bmx | null) is what each bike's rides count as. */
  bikes: { id: string; name: string; createdAt: string; retiredOn: string | null; kind: string | null }[];
  /** ride id → bike id, for tagged rides. */
  tagOf: Map<string, string>;
};

/** How many bikes get their own color; later ones fold into "other" with untagged rides. */
const BIKE_SLOTS = 4;

const ref = (r: RideView) => ({ id: r.id, localDate: r.localDate, name: r.name, sportProfileName: r.sportProfileName });

/**
 * Build the view for one period and slice. `rides` is every cycling ride (any order); `today` is
 * the rider's local date.
 */
export function buildRideStats(rides: RideView[], query: RideStatsQuery, today: string, garage: StatsBikes | null): RideStatsView {
  const all = [...rides].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const logStartsOn = all.length ? all[all.length - 1].localDate : null;
  const period = parsePeriod(query.period, today, logStartsOn);

  // Bikes keep one slot for good: by when each joined the garage, never by this period's rank.
  const bikeOrder = garage ? [...garage.bikes].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : [];
  const slotOf = new Map(bikeOrder.map((b, i) => [b.id, i]));
  const bikeOf = (r: RideView) => garage?.tagOf.get(r.id) ?? "untagged";
  /** The split-by-bike key: a bike with a slot, else "other" (untagged and fifth-on bikes). */
  const bikeKeyOf = (r: RideView) => {
    const id = bikeOf(r);
    return id !== "untagged" && (slotOf.get(id) ?? Infinity) < BIKE_SLOTS ? id : "other";
  };

  // A ride's type: its bike's kind when it's tagged to a bike with one; the profile otherwise.
  const kindOf = new Map(bikeOrder.map((b) => [b.id, isRideType(b.kind ?? undefined) ? (b.kind as RideType) : null]));
  const typeOf = (r: RideView): RideType => {
    const bikeId = garage?.tagOf.get(r.id);
    return (bikeId && kindOf.get(bikeId)) || rideType(r);
  };

  const type: RideType | null = isRideType(query.type) ? query.type : null;
  const bikeKnown = !!query.bike && (query.bike === "untagged" || slotOf.has(query.bike));
  const bike = garage && bikeKnown ? query.bike! : null;
  const sliced = (r: RideView) => (!type || typeOf(r) === type) && (!bike || bikeOf(r) === bike);
  const within = (from: string, to: string) => (r: RideView) => r.localDate >= from && r.localDate <= to;

  const inPeriod = all.filter((r) => sliced(r) && within(period.from, period.to)(r));
  const counted = countedRides(inPeriod);

  // Nothing to compare with before the log began; a comparison starting before it is partial.
  const cmpRaw = comparisonPeriod(period, today);
  const comparison = cmpRaw && logStartsOn && cmpRaw.to >= logStartsOn ? { ...cmpRaw, partial: cmpRaw.from < logStartsOn } : null;
  const previousTotals = comparison ? totals(countedRides(all.filter((r) => sliced(r) && within(comparison.from, comparison.to)(r)))) : null;

  // Over time: every column, empty ones included.
  const byBucket = new Map<string, RideView[]>();
  for (const r of counted) {
    const k = bucketOf(period, r.localDate);
    byBucket.set(k, [...(byBucket.get(k) ?? []), r]);
  }
  const record = (g: Map<string, Totals>) => Object.fromEntries(g);
  const buckets = timeBuckets(period).map((b) => {
    const rs = byBucket.get(b.key) ?? [];
    return {
      key: b.key,
      from: b.from,
      to: b.to,
      byType: record(groupTotals(rs, (r) => typeOf(r) as string)),
      byBike: garage ? record(groupTotals(rs, bikeKeyOf)) : null,
    };
  });

  const byDistance = <K>(g: Map<K, Totals>) =>
    [...g].map(([key, t]) => ({ key, totals: t })).sort((a, b) => b.totals.distanceMeters - a.totals.distanceMeters);

  const zones = hrZoneTotals(counted);
  const latestLimits = counted.find((r) => r.timeInHrZone?.hrZoneHighBoundary?.length === 6)?.timeInHrZone?.hrZoneHighBoundary ?? null;

  const next = stepPeriod(period, 1);
  return {
    period: {
      kind: period.kind,
      param: period.param,
      from: period.from,
      to: period.to,
      inProgress: inProgress(period, today),
      previousParam: stepPeriod(period, -1),
      nextParam: next != null && parsePeriod(next, today, null).from <= today ? next : null,
    },
    logStartsOn,
    comparison,
    typesFrom: garage ? "bike" : "profile",
    slice: { type, bike, bikeIgnored: !!query.bike && !bike },
    totals: counted.length ? totals(counted) : { ...NO_TOTALS },
    previousTotals,
    types: RIDE_TYPES.map((t, i) => ({ key: t.key, label: t.label, slot: t.key === "other" ? null : i + 1 })),
    bikes: garage ? bikeOrder.map((b, i) => ({ id: b.id, name: b.name, slot: i < BIKE_SLOTS ? i + 1 : null, retired: b.retiredOn != null })) : null,
    hasUntagged: garage ? all.some((r) => !garage.tagOf.has(r.id)) : null,
    buckets,
    byType: byDistance(groupTotals(counted, typeOf)),
    byBike: garage ? byDistance(groupTotals(counted, bikeKeyOf)) : null,
    weekday: byWeekday(counted),
    startHour: byStartHour(counted),
    hrZones: { seconds: zones.seconds, limits: zones.limits, latestLimits, rides: zones.rides },
    leftOut: inPeriod.filter((r) => r.excludeFromStats).map(ref),
    suspect: counted.filter((r) => (r.maxSpeedMps ?? 0) > PLAUSIBLE_MAX_SPEED_MPS).map((r) => ({ ...ref(r), maxSpeedMps: r.maxSpeedMps! })),
  };
}
