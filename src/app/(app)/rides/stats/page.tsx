import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import { AppShell } from "@/components/shell/AppShell";
import { ft, hm, mdShort, mi, miTotal, mph, rideTitle, toFeet, toHours, toMiles } from "@/components/rides/format";
import { RidesTabs } from "@/components/rides/stats/RidesTabs";
import { StackedBars, type BarBucket, type BarSeries } from "@/components/rides/stats/StackedBars";
import { todayISO } from "@/lib/date";
import {
  RIDE_TYPES,
  PLAUSIBLE_MAX_SPEED_MPS,
  NO_TOTALS,
  change,
  inProgress,
  isMetric,
  isRideType,
  metricValue,
  parsePeriod,
  stepPeriod,
  type Metric,
  type Period,
  type RideType,
  type Totals,
} from "@/lib/rides/stats";
import { loadRideStats } from "@/lib/surfaces/ride-stats";

export const dynamic = "force-dynamic";

const mono = "var(--font-mono)";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MON3 = MONTHS.map((m) => m.slice(0, 3));
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const OTHER = "var(--series-other)";

type Search = {
  period?: string;
  type?: string;
  bike?: string;
  metric?: string;
  split?: string;
};
type Split = "type" | "bike";

// --- display helpers ---

const METRIC_LABEL: Record<Metric, string> = {
  distance: "distance",
  time: "time",
  climb: "climbing",
  rides: "rides",
};
const METRIC_UNIT: Record<Metric, string | undefined> = {
  distance: "mi",
  time: "h",
  climb: "ft",
  rides: undefined,
};

/** A metric in the chart's display unit (mi, h, ft, count). */
function chartValue(t: Totals, metric: Metric): number {
  const v = metricValue(t, metric);
  return metric === "distance" ? toMiles(v) : metric === "time" ? toHours(v) : metric === "climb" ? toFeet(v) : v;
}

function metricText(t: Totals, metric: Metric): string {
  switch (metric) {
    case "distance":
      return `${mi(t.distanceMeters)} mi`;
    case "time":
      return hm(t.movingSeconds);
    case "climb":
      return `${ft(t.totalAscentMeters)} ft`;
    case "rides":
      return `${t.rides} ride${t.rides === 1 ? "" : "s"}`;
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The period's name, long ("September 2026 so far") and short for a phone ("Sep 2026"). On a phone
 * "so far" moves to the range line under it, so the bar stays one row.
 */
function periodTitle(p: Period, today: string): { long: string; short: string } {
  if (p.kind === "all") return { long: "All rides", short: "All rides" };
  const [y, m] = p.from.split("-").map(Number);
  const suffix = inProgress(p, today) ? " so far" : "";
  if (p.kind === "year") return { long: `${y}${suffix}`, short: String(y) };
  return { long: `${MONTHS[m - 1]} ${y}${suffix}`, short: `${MON3[m - 1]} ${y}` };
}

function rangeText(from: string, to: string): string {
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  if (fy === ty && fm === tm) return `${MON3[fm - 1]} ${Number(from.slice(8))}–${td}`;
  return `${mdShort(from)}${fy !== ty ? `, ${fy}` : ""} – ${mdShort(to)}, ${ty}`;
}

function comparisonLabel(p: Period, cmp: { from: string; to: string }, today: string): string {
  if (!inProgress(p, today)) {
    const [y, m] = cmp.from.split("-").map(Number);
    return p.kind === "month" ? `vs ${MON3[m - 1]}` : `vs ${y}`;
  }
  return p.kind === "month" ? `vs ${rangeText(cmp.from, cmp.to)}` : `vs ${cmp.from.slice(0, 4)} to ${mdShort(cmp.to)}`;
}

function deltaText(now: number, before: number): string {
  const c = change(now, before);
  if (c == null) return now > 0 ? "new" : "—";
  const pct = Math.round(c * 100);
  if (pct === 0) return "same";
  return `${pct > 0 ? "▲" : "▼"} ${Math.abs(pct)}%`;
}

// --- page ---

/**
 * Rides stats: how much riding, sliced by period, ride type and bike. Every number is a sum or a
 * count of the device's own facts (src/lib/rides/stats.ts); rides marked "leave out of totals"
 * are listed at the foot, never summed. Bikes come from the garage, joined here as a surface: the
 * rides module knows nothing of bikes (CONVENTIONS §9). All state lives in the URL; the page's own
 * controls navigate with `scroll={false}`, so changing the period or a filter keeps your place.
 */
export default async function RideStatsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const today = todayISO();

  // The view is built once, by the same function as GET /api/rides/stats (docs/ios-app.md §11), so
  // the page and the app can't drift. The signed-in owner can read the garage, so bikes come along.
  const view = await loadRideStats({ period: sp.period, type: isRideType(sp.type) ? sp.type : undefined, bike: sp.bike }, today, { withGarage: true });
  const firstRide = view.logStartsOn;
  const period: Period = parsePeriod(view.period.param, today, firstRide);
  const type: RideType | undefined = view.slice.type ?? undefined;
  const bike = view.slice.bike ?? undefined;
  const metric: Metric = isMetric(sp.metric) ? sp.metric : "distance";
  const split: Split = sp.split === "bike" ? "bike" : "type";
  const bikeOrder = view.bikes ?? [];
  const bikeName = new Map(bikeOrder.map((b) => [b.id, b.name]));

  const href = (over: Partial<Record<keyof Search, string | undefined>>) => {
    const next = {
      period: sp.period,
      type,
      bike,
      metric: metric === "distance" ? undefined : metric,
      split: split === "type" ? undefined : split,
      ...over,
    };
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) if (v) q.set(k, v);
    const s = q.toString();
    return s ? `/rides/stats?${s}` : "/rides/stats";
  };

  const now = view.totals;
  const before = view.previousTotals;
  const cmp = view.comparison;
  const cmpLabel = cmp ? `${comparisonLabel(period, cmp, today)}${cmp.partial ? ` (log starts ${mdShort(firstRide!)})` : ""}` : null;
  const leftOut = view.leftOut;
  const suspect = view.suspect;
  const countedRides = now.rides;

  // Series: ride types in their fixed order, or bikes by garage order (5th bike on folds into "other").
  type Series = BarSeries & { key: string };
  const slotColor = (slot: number | null) => (slot == null ? OTHER : `var(--series-${slot})`);
  const typeSeries: Series[] = view.types.map((t) => ({ key: t.key, label: t.label, color: slotColor(t.slot) }));
  const bikeSeries: Series[] = [
    ...bikeOrder.filter((b) => b.slot != null).map((b) => ({ key: b.id, label: b.name, color: slotColor(b.slot) })),
    { key: "other", label: bikeOrder.length > 4 ? "Other / untagged" : "Untagged", color: OTHER },
  ];
  const byType = new Map(view.byType.map((r) => [r.key as string, r.totals]));
  const byBike = new Map((view.byBike ?? []).map((r) => [r.key, r.totals]));
  const present = split === "type" ? byType : byBike;
  const series = (split === "type" ? typeSeries : bikeSeries).filter((s) => present.has(s.key));

  // Over time.
  const timeBars: BarBucket[] = view.buckets.map((b, i) => {
    const g = new Map(Object.entries((split === "type" ? b.byType : b.byBike) ?? {}));
    const t = [...Object.values(b.byType)].reduce<Totals>(
      (a, x) => ({
        rides: a.rides + x.rides,
        distanceMeters: a.distanceMeters + x.distanceMeters,
        movingSeconds: a.movingSeconds + x.movingSeconds,
        totalAscentMeters: a.totalAscentMeters + x.totalAscentMeters,
        days: a.days + x.days,
      }),
      { ...NO_TOTALS }
    );
    const [y, m, d] = b.from.split("-").map(Number);
    const isMonth = period.kind === "month";
    const count = view.buckets.length;
    const showTick = isMonth ? d === 1 || d % 7 === 1 : count <= 12 || m === 1 || i === 0;
    return {
      label: isMonth ? `${WEEKDAYS[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7]} ${mdShort(b.from)}` : `${MONTHS[m - 1]} ${y}`,
      tick: showTick ? (isMonth ? String(d) : m === 1 && count > 12 ? `${MON3[0]} ${String(y).slice(2)}` : MON3[m - 1]) : undefined,
      values: series.map((s) => chartValue(g.get(s.key) ?? NO_TOTALS, metric)),
      display: series.map((s) => metricText(g.get(s.key) ?? NO_TOTALS, metric)),
      total: metricText(t, metric),
      note: t.rides && metric !== "rides" ? plural(t.rides, "ride") : undefined,
      href: isMonth ? undefined : href({ period: b.key }),
    };
  });

  // Breakdowns: biggest first by the chosen metric; each row keeps its entity's color whatever its rank.
  const breakdown = (list: Series[], g: Map<string, Totals>, filterParam: "type" | "bike", filterValue: (key: string) => string | undefined) => {
    const top = Math.max(1, ...[...g.values()].map((t) => metricValue(t, metric)));
    return list
      .filter((s) => g.has(s.key))
      .map((s) => ({ ...s, t: g.get(s.key)!, share: metricValue(g.get(s.key)!, metric) / top, filterParam, filterValue: filterValue(s.key) }))
      .sort((a, b) => b.share - a.share);
  };
  const typeRows = breakdown(typeSeries, byType, "type", (k) => k);
  const bikeRows = breakdown(bikeSeries, byBike, "bike", (k) => (k === "other" ? (bikeOrder.length > 4 ? undefined : "untagged") : k));

  // When.
  const weekday = view.weekday;
  const hours = view.startHour;
  const hourLabel = (h: number) => (h === 0 ? "12a" : h < 12 ? `${h}a` : h === 12 ? "12p" : `${h - 12}p`);
  const whenSeries: BarSeries[] = [{ label: "time", color: "var(--series-1)" }];

  // Heart rate: the watch's own zone histograms, summed. Labels use the newest ride's limits.
  const zones = view.hrZones;
  const latestLimits = zones.latestLimits;
  const zoneSpread = zones.limits.length ? Math.max(...zones.limits.map((l) => l.max - l.min)) : 0;
  const zoneTotal = zones.seconds.reduce((a, s) => a + s, 0);
  const zoneBars: BarBucket[] = zones.seconds.map((s, i) => {
    const L = latestLimits;
    const range = !L ? "" : i === 0 ? `under ${L[0]} bpm` : i === 6 ? `over ${L[5]} bpm` : `${L[i - 1]}–${L[i]} bpm`;
    const name = i === 0 ? "Below zone 1" : i === 6 ? "Above zone 5" : `Zone ${i}`;
    return {
      label: `${name}${range ? ` · ${range}` : ""}`,
      tick: i === 0 ? "<Z1" : i === 6 ? ">Z5" : `Z${i}`,
      values: [toHours(s)],
      display: [hm(s)],
      note: zoneTotal ? `${Math.round((s / zoneTotal) * 100)}% of time with heart rate` : undefined,
    };
  });

  // --- render helpers ---

  const chip = (label: string, to: string, on: boolean, swatch?: string) => (
    <Link
      key={label + to}
      href={to}
      scroll={false}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        fontFamily: mono,
        fontSize: 11,
        padding: "5px 11px",
        borderRadius: "calc(var(--radius) * 3)",
        textDecoration: "none",
        whiteSpace: "nowrap",
        border: `1px solid ${on ? "var(--color-accent)" : "var(--color-border)"}`,
        background: on ? "var(--band)" : "none",
        color: on ? "var(--color-accent)" : "var(--color-text-muted)",
      }}
    >
      {swatch && <span style={{ width: 8, height: 8, borderRadius: 2, background: swatch }} />}
      {label}
    </Link>
  );

  const sectionHead = (title: string, right?: React.ReactNode) => (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        flexWrap: "wrap",
        paddingBottom: 12,
      }}
    >
      <span
        style={{
          fontFamily: mono,
          fontSize: 9.5,
          letterSpacing: "0.14em",
          color: "var(--color-text-muted)",
        }}
      >
        {title}
      </span>
      {right}
    </div>
  );

  const card = (children: React.ReactNode) => (
    <section
      style={{
        border: "1px solid var(--color-border)",
        borderRadius: "var(--radius)",
        background: "var(--color-surface)",
        padding: "14px 16px 16px",
        marginTop: 14,
      }}
    >
      {children}
    </section>
  );

  const prev = stepPeriod(period, -1);
  const next = stepPeriod(period, 1);
  const nextIsFuture = view.period.nextParam == null;
  const arrow = (to: string | null, glyph: string, disabled: boolean) =>
    to && !disabled ? (
      <Link
        href={href({ period: to })}
        scroll={false}
        style={{
          fontFamily: mono,
          fontSize: 14,
          color: "var(--color-text)",
          textDecoration: "none",
          padding: "2px 8px",
        }}
        aria-label={glyph === "‹" ? "earlier" : "later"}
      >
        {glyph}
      </Link>
    ) : (
      <span
        style={{
          fontFamily: mono,
          fontSize: 14,
          color: "var(--color-border)",
          padding: "2px 8px",
        }}
      >
        {glyph}
      </span>
    );

  const tiles: {
    label: string;
    value: string;
    now: number;
    before?: number;
  }[] = [
    {
      label: "RIDES",
      value: String(now.rides),
      now: now.rides,
      before: before?.rides,
    },
    {
      label: "DISTANCE",
      value: `${miTotal(now.distanceMeters)} mi`,
      now: now.distanceMeters,
      before: before?.distanceMeters,
    },
    {
      label: "MOVING TIME",
      value: hm(now.movingSeconds),
      now: now.movingSeconds,
      before: before?.movingSeconds,
    },
    {
      label: "CLIMBING",
      value: `${ft(now.totalAscentMeters)} ft`,
      now: now.totalAscentMeters,
      before: before?.totalAscentMeters,
    },
    {
      label: "DAYS RIDDEN",
      value: String(now.days),
      now: now.days,
      before: before?.days,
    },
  ];

  const sliceNote = [type && RIDE_TYPES.find((t) => t.key === type)?.label, bike && (bike === "untagged" ? "untagged" : bikeName.get(bike))].filter(Boolean).join(" · ");

  const breakdownList = (title: string, rows: ReturnType<typeof breakdown>, current: string | undefined) =>
    card(
      <>
        {sectionHead(
          title,
          <span
            style={{
              fontFamily: mono,
              fontSize: 10,
              color: "var(--color-text-muted)",
            }}
          >
            bar · {METRIC_LABEL[metric]}
          </span>,
        )}
        {rows.length === 0 ? (
          <div
            style={{
              fontFamily: mono,
              fontSize: 11,
              color: "var(--color-text-muted)",
            }}
          >
            nothing in this slice
          </div>
        ) : (
          rows.map((row) => {
            const on = current != null && current === row.filterValue;
            const to = row.filterValue ? href({ [row.filterParam]: on ? undefined : row.filterValue }) : undefined;
            const body = (
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "baseline",
                    justifyContent: "space-between",
                    gap: 10,
                  }}
                >
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 7,
                      fontFamily: "var(--font-display)",
                      fontSize: 14,
                      fontWeight: 600,
                      color: on ? "var(--color-accent)" : "var(--color-text)",
                    }}
                  >
                    <span
                      style={{
                        width: 9,
                        height: 9,
                        borderRadius: 2,
                        background: row.color,
                        flex: "none",
                      }}
                    />
                    {row.label}
                  </span>
                  <span
                    style={{
                      fontFamily: mono,
                      fontSize: 12.5,
                      color: "var(--color-text)",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {metricText(row.t, metric)}
                  </span>
                </div>
                <div
                  style={{
                    height: 6,
                    marginTop: 7,
                    background: "var(--color-border)",
                    borderRadius: 3,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${Math.max(row.share * 100, 1)}%`,
                      height: "100%",
                      background: row.color,
                      borderRadius: 3,
                    }}
                  />
                </div>
                <div
                  style={{
                    fontFamily: mono,
                    fontSize: 10.5,
                    color: "var(--color-text-muted)",
                    marginTop: 6,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {[plural(row.t.rides, "ride"), `${mi(row.t.distanceMeters)} mi`, hm(row.t.movingSeconds), `${ft(row.t.totalAscentMeters)} ft`].join(" · ")}
                </div>
              </>
            );
            return to ? (
              <Link
                key={row.key}
                href={to}
                scroll={false}
                className="ride-card"
                style={{
                  display: "block",
                  textDecoration: "none",
                  padding: "10px 10px",
                  margin: "0 -10px",
                  borderRadius: "var(--radius)",
                  border: "1px solid transparent",
                }}
              >
                {body}
              </Link>
            ) : (
              <div key={row.key} style={{ padding: "10px 0" }}>
                {body}
              </div>
            );
          })
        )}
      </>,
    );

  return (
    <AppShell routeSegment="rides/stats" activeModule="rides" navFooter={<UserButton />}>
      <RidesTabs active="stats" />

      {/* period: ‹ November 2026 › and month · year · all, plus the range it covers. Sticky, so the
          period can change from anywhere down the page. */}
      <div className="stats-period">
        <section
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            {arrow(prev, "‹", period.kind === "all")}
            <h1
              className="stats-period-title"
              style={{
                fontFamily: "var(--font-display)",
                fontWeight: 600,
                letterSpacing: "-0.02em",
                margin: 0,
                minWidth: 0,
              }}
            >
              <span className="stats-period-long">{periodTitle(period, today).long}</span>
              <span className="stats-period-short">{periodTitle(period, today).short}</span>
            </h1>
            {arrow(next, "›", period.kind === "all" || nextIsFuture)}
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            {chip(
              "month",
              href({
                period: period.kind === "month" ? period.param : period.kind === "year" && period.param !== today.slice(0, 4) ? `${period.param}-12` : undefined,
              }),
              period.kind === "month",
            )}
            {chip(
              "year",
              href({
                period: period.kind === "all" ? today.slice(0, 4) : period.from.slice(0, 4),
              }),
              period.kind === "year",
            )}
            {chip("all", href({ period: "all" }), period.kind === "all")}
          </div>
        </section>
        <div
          style={{
            fontFamily: mono,
            fontSize: 10.5,
            color: "var(--color-text-muted)",
            padding: "6px 0 10px",
          }}
        >
          {rangeText(period.from, period.kind === "all" || inProgress(period, today) ? today : period.to)}
          {period.kind !== "all" && inProgress(period, today) && <span className="stats-period-short"> · so far</span>}
          {sliceNote ? ` · ${sliceNote}` : ""}
        </div>
      </div>

      {/* slicers: ride type and bike */}
      <section className="ride-chips" style={{ gap: 6, paddingTop: 14, alignItems: "center" }}>
        {chip("all types", href({ type: undefined }), !type)}
        {RIDE_TYPES.filter((t) => t.key !== "other" || type === "other" || view.byType.some((r) => r.key === "other")).map((t, i) =>
          chip(t.label.toLowerCase(), href({ type: type === t.key ? undefined : t.key }), type === t.key, t.key === "other" ? OTHER : `var(--series-${i + 1})`),
        )}
      </section>
      <section className="ride-chips" style={{ gap: 6, paddingTop: 8, alignItems: "center" }}>
        {chip("all bikes", href({ bike: undefined }), !bike)}
        {bikeOrder.map((b) => chip(b.name, href({ bike: bike === b.id ? undefined : b.id }), bike === b.id, slotColor(b.slot)))}
        {view.hasUntagged && chip("untagged", href({ bike: bike === "untagged" ? undefined : "untagged" }), bike === "untagged", OTHER)}
      </section>

      {/* headline totals */}
      <section
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 1,
          background: "var(--color-border)",
          border: "1px solid var(--color-border)",
          borderRadius: "var(--radius)",
          marginTop: 16,
          overflow: "hidden",
        }}
      >
        {tiles.map((t) => (
          <div
            key={t.label}
            style={{
              flex: "1 1 120px",
              minWidth: 120,
              background: "var(--color-surface)",
              padding: "12px 14px",
            }}
          >
            <div
              style={{
                fontFamily: mono,
                fontSize: 9,
                letterSpacing: "0.12em",
                color: "var(--color-text-muted)",
              }}
            >
              {t.label}
            </div>
            <div
              style={{
                fontFamily: mono,
                fontSize: 19,
                fontWeight: 600,
                color: "var(--color-text)",
                fontVariantNumeric: "tabular-nums",
                letterSpacing: "-0.02em",
                marginTop: 5,
              }}
            >
              {t.value}
            </div>
            {t.before != null && cmpLabel && (
              <div
                style={{
                  fontFamily: mono,
                  fontSize: 10,
                  color: "var(--color-text-muted)",
                  marginTop: 4,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {deltaText(t.now, t.before)} {cmpLabel}
              </div>
            )}
          </div>
        ))}
      </section>

      {countedRides === 0 ? (
        <div
          style={{
            border: "1px dashed var(--color-border)",
            borderRadius: "var(--radius)",
            padding: "38px 20px",
            textAlign: "center",
            fontFamily: mono,
            fontSize: 12,
            color: "var(--color-text-muted)",
            marginTop: 14,
          }}
        >
          no rides in this {period.kind === "all" ? "slice" : period.kind}
        </div>
      ) : (
        <>
          {/* over time */}
          {card(
            <>
              {sectionHead(
                `${METRIC_LABEL[metric].toUpperCase()} BY ${period.kind === "month" ? "DAY" : "MONTH"}`,
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {(["distance", "time", "climb", "rides"] as Metric[]).map((m) => chip(METRIC_LABEL[m], href({ metric: m === "distance" ? undefined : m }), metric === m))}
                </div>,
              )}
              <div
                style={{
                  display: "flex",
                  gap: 6,
                  alignItems: "center",
                  paddingBottom: 12,
                }}
              >
                <span
                  style={{
                    fontFamily: mono,
                    fontSize: 10,
                    color: "var(--color-text-muted)",
                    letterSpacing: "0.08em",
                  }}
                >
                  SPLIT BY
                </span>
                {chip("type", href({ split: undefined }), split === "type")}
                {chip("bike", href({ split: "bike" }), split === "bike")}
              </div>
              <StackedBars series={series} buckets={timeBars} unit={METRIC_UNIT[metric]} legend />
            </>,
          )}

          {/* breakdowns */}
          <div className="stats-pair">
            {breakdownList("BY RIDE TYPE", typeRows, type)}
            {breakdownList("BY BIKE", bikeRows, bike)}
          </div>

          {/* when */}
          <div className="stats-pair">
            {card(
              <>
                {sectionHead("TIME BY WEEKDAY")}
                <StackedBars
                  series={whenSeries}
                  height={120}
                  unit="h"
                  buckets={weekday.map((w, i) => ({
                    label: WEEKDAYS[i],
                    tick: WEEKDAYS[i],
                    values: [toHours(w.movingSeconds)],
                    display: [hm(w.movingSeconds)],
                    note: plural(w.rides, "ride"),
                  }))}
                />
              </>,
            )}
            {card(
              <>
                {sectionHead("TIME BY START HOUR")}
                <StackedBars
                  series={whenSeries}
                  height={120}
                  unit="h"
                  buckets={hours.map((h, i) => ({
                    label: `Started ${hourLabel(i)}–${hourLabel((i + 1) % 24)}`,
                    tick: i % 6 === 0 ? hourLabel(i) : undefined,
                    values: [toHours(h.movingSeconds)],
                    display: [hm(h.movingSeconds)],
                    note: plural(h.rides, "ride"),
                  }))}
                />
              </>,
            )}
          </div>

          {/* heart rate */}
          {zones.rides > 0 &&
            card(
              <>
                {sectionHead(
                  "TIME IN HEART-RATE ZONES",
                  <span
                    style={{
                      fontFamily: mono,
                      fontSize: 10,
                      color: "var(--color-text-muted)",
                    }}
                  >
                    {plural(zones.rides, "ride")} · {hm(zoneTotal)}
                  </span>,
                )}
                <StackedBars series={[{ label: "time", color: "var(--series-2)" }]} height={130} unit="h" buckets={zoneBars} />
                <div
                  style={{
                    fontFamily: mono,
                    fontSize: 10,
                    color: "var(--color-text-muted)",
                    paddingTop: 10,
                    lineHeight: 1.6,
                  }}
                >
                  the watch&apos;s own zones
                  {latestLimits ? `, limits as of the latest ride (${latestLimits.join(" / ")} bpm)` : ""}
                  {zoneSpread > 0 ? `; they moved up to ${zoneSpread} bpm across these rides` : ""}
                </div>
              </>,
            )}
        </>
      )}

      {/* honesty footer: what isn't counted, and what might not be riding */}
      {(leftOut.length > 0 || suspect.length > 0) && (
        <section
          style={{
            marginTop: 18,
            fontFamily: mono,
            fontSize: 11,
            color: "var(--color-text-muted)",
            lineHeight: 1.8,
          }}
        >
          {leftOut.length > 0 && (
            <div>
              {plural(leftOut.length, "ride")} left out of these totals:{" "}
              {leftOut.map((r, i) => (
                <span key={r.id}>
                  {i > 0 && ", "}
                  <Link href={`/rides/${r.id}`} style={{ color: "var(--color-text)" }}>
                    {rideTitle({ ...r, sport: "cycling" })}
                  </Link>
                </span>
              ))}
            </div>
          )}
          {suspect.length > 0 && (
            <div>
              counted, but topping {mph(PLAUSIBLE_MAX_SPEED_MPS).split(".")[0]} mph (a recorded drive?):{" "}
              {suspect.map((r, i) => (
                <span key={r.id}>
                  {i > 0 && ", "}
                  <Link href={`/rides/${r.id}`} style={{ color: "var(--color-warning)" }}>
                    {rideTitle({ ...r, sport: "cycling" })} · {mph(r.maxSpeedMps!)} mph
                  </Link>
                </span>
              ))}
            </div>
          )}
        </section>
      )}
    </AppShell>
  );
}
