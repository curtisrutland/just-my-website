import { scaleLinear } from "d3-scale";
import type { CSSProperties, FC, ReactNode } from "react";
import { addDays } from "../../../src/lib/date";
import { pieceCompositions } from "../../src/kit/compose";
import { FONT } from "../../src/kit/fonts";
import { Stage } from "../../src/kit/Stage";
import { dark as theme } from "../../src/kit/theme";
import { hours, mdShort, mi } from "../../src/kit/units";
import type { BikeName, Snapshot } from "./data";
import { fill, PAINT } from "./paint";

const PIECE = "2026-12-five-bikes";
const IMAGES = 6;

// The story frame, 1080 × 1920. Instagram draws its own controls over the top and bottom.
const W = 1080;
const SAFE = { top: 250, bottom: 340, side: 84 };
const INNER = W - 2 * SAFE.side;

/** Curtis's own count (brief: Derived figures). No module records these. */
const NOT_TO_BEAT = { ribsBruised: 3, helmetsRetired: 1 };

const EVEREST_FEET = 29_032;
const FEET = 3.28084;
const MILE = 1609.344;

/** Quiet text, a step brighter than the site's: a story is read at arm's length on a phone. */
const QUIET = "#93a2a9";

const mono: CSSProperties = { fontFamily: FONT.mono };
const small: CSSProperties = { ...mono, fontSize: 27, color: QUIET };
const body: CSSProperties = { fontSize: 38, lineHeight: 1.35, color: "#a9b7bd" };

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthName = (iso: string) => MONTH[Number(iso.slice(5, 7)) - 1];
const percent = (share: number) => `${Math.round(share * 100)}%`;
const aboutFeet = (meters: number, step: number) => (Math.round((meters * FEET) / step) * step).toLocaleString("en-US");

/** The shared page: series name and number, headline, a line under it, then the picture. */
function Page({ n, title, sub, children }: { n: number; title: string; sub: ReactNode; children: ReactNode }) {
  return (
    <div style={{ position: "absolute", left: SAFE.side, right: SAFE.side, top: SAFE.top, bottom: SAFE.bottom, display: "flex", flexDirection: "column" }}>
      <div style={{ ...small, letterSpacing: 2, display: "flex", justifyContent: "space-between" }}>
        <span>FIVE MONTHS, FIVE BIKES</span>
        <span>{`${n}/${IMAGES}`}</span>
      </div>
      <div style={{ fontFamily: FONT.display, fontWeight: 700, fontSize: 104, lineHeight: 1.02, letterSpacing: -2, marginTop: 22 }}>{title}</div>
      <div style={{ ...body, marginTop: 22 }}>{sub}</div>
      <div style={{ flex: 1, minHeight: 0, marginTop: 44, position: "relative" }}>{children}</div>
    </div>
  );
}

function Legend({ bikes }: { bikes: Snapshot["bikes"] }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between" }}>
      {bikes.map(({ name }) => (
        <span key={name} style={{ ...small, color: theme.text, display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ width: 24, height: 24, background: fill(name), borderBottom: `6px solid ${PAINT[name].accent}`, boxSizing: "border-box" }} />
          {name}
        </span>
      ))}
    </div>
  );
}

/** One column stacked by bike, most-ridden at the bottom, with each bike's accent as its top edge. */
function Stack({ x, width, height, byBike, order, y, dim }: { x: number; width: number; height: number; byBike: Partial<Record<BikeName, number>>; order: BikeName[]; y: (meters: number) => number; dim?: boolean }) {
  let base = 0;
  return (
    <>
      {order.map((bike) => {
        const meters = byBike[bike];
        if (!meters) return null;
        const from = y(base);
        const to = y((base += meters));
        return <div key={bike} style={{ position: "absolute", left: x, width, top: height - to, height: Math.max(2, to - from - 3), background: fill(bike, "up"), borderTop: `5px solid ${PAINT[bike].accent}`, boxSizing: "border-box", opacity: dim ? 0.38 : 1 }} />;
      })}
    </>
  );
}

// 1 ---------------------------------------------------------------------------------------------

function Cover({ data }: { data: Snapshot }) {
  const band = 96;
  return (
    <>
      <div style={{ position: "absolute", left: -200, width: W + 400, top: 1130, transform: "rotate(-11deg)" }}>
        {data.bikes.map(({ name }, i) => (
          <div key={name} style={{ height: band, marginBottom: 12, background: fill(name), borderBottom: `12px solid ${PAINT[name].accent}`, boxSizing: "border-box", display: "flex", alignItems: "center", paddingLeft: 200 + SAFE.side + 20 - i * (band + 12) * Math.tan((11 * Math.PI) / 180), // so the names line up once tilted
 fontFamily: FONT.display, fontWeight: 700, fontSize: 44, color: PAINT[name].ink }}>
            {name}
          </div>
        ))}
      </div>
      <div style={{ position: "absolute", left: SAFE.side, right: SAFE.side, top: SAFE.top }}>
        <div style={{ ...small, letterSpacing: 2 }}>{`${mdShort(data.window.start)} – ${mdShort(data.window.end)}, 2026`.toUpperCase()}</div>
        <div style={{ fontFamily: FONT.display, fontWeight: 700, fontSize: 142, lineHeight: 0.98, letterSpacing: -4, marginTop: 22 }}>
          Five months,
          <br />
          five bikes
        </div>
        <div style={{ display: "flex", gap: 76, marginTop: 64 }}>
          {[
            [Math.round(data.totals.distanceMeters / MILE), "miles"],
            [data.totals.rides, "rides"],
            [data.totals.rideDays, "days on a bike"],
          ].map(([value, unit]) => (
            <div key={unit}>
              <div style={{ fontFamily: FONT.display, fontWeight: 700, fontSize: 116, lineHeight: 1, color: theme.accent }}>{value}</div>
              <div style={{ ...body, marginTop: 6 }}>{unit}</div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

// 2 ---------------------------------------------------------------------------------------------

function Bikes({ data }: { data: Snapshot }) {
  const x = scaleLinear().domain([0, data.bikes[0].distanceMeters]).range([0, INNER]);
  return (
    <Page n={2} title="The lineup" sub={`${mi(data.totals.distanceMeters)} miles, split five ways.`}>
      <div style={{ height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
        {data.bikes.map((bike) => (
          <div key={bike.name}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 24 }}>
              <span style={{ fontFamily: FONT.display, fontWeight: 700, fontSize: 48 }}>{bike.name}</span>
              <span style={small}>{`${bike.rides} rides · ${hours(bike.movingSeconds)} hours out`}</span>
              <span style={{ marginLeft: "auto", fontFamily: FONT.display, fontWeight: 700, fontSize: 48 }}>
                {mi(bike.distanceMeters)}
                <span style={{ ...small, marginLeft: 10 }}>mi</span>
              </span>
            </div>
            <div style={{ width: x(bike.distanceMeters), height: 58, marginTop: 10, background: fill(bike.name), borderBottom: `10px solid ${PAINT[bike.name].accent}`, boxSizing: "border-box" }} />
          </div>
        ))}
        <div style={{ ...body, color: theme.text, borderTop: `2px solid ${theme.border}`, paddingTop: 26 }}>
          BMX was <b style={{ color: theme.accent }}>{percent(data.bmx.milesShare)}</b> of the miles and <b style={{ color: theme.accent }}>{percent(data.bmx.timeShare)}</b> of the time.
        </div>
      </div>
    </Page>
  );
}

// 3 ---------------------------------------------------------------------------------------------

function Weeks({ data }: { data: Snapshot }) {
  const chart = 780;
  const axis = 58;
  const biggest = data.weeks.reduce((best, w) => (w.distanceMeters > best.distanceMeters ? w : best));
  const y = scaleLinear().domain([0, 80 * MILE]).range([0, chart]);
  const step = (INNER - axis) / data.weeks.length;
  const fewest = Math.min(...data.weeks.map((w) => w.rideDays));
  const order = data.bikes.map((b) => b.name);
  const at = data.weeks.indexOf(biggest);
  return (
    <Page n={3} title="Not one week off" sub={`${data.weeks.length} weeks in a row, with at least ${fewest === 2 ? "two" : fewest} days on a bike in every one.`}>
      <Legend bikes={data.bikes} />
      <div style={{ position: "relative", height: chart, marginTop: 54 }}>
        {[20, 40, 60].map((miles) => (
          <div key={miles} style={{ position: "absolute", left: 0, right: 0, top: chart - y(miles * MILE), borderTop: `2px solid ${theme.border}` }}>
            <span style={{ ...small, position: "absolute", left: 0, top: 4 }}>{miles}</span>
          </div>
        ))}
        {data.weeks.map((week, i) => (
          <Stack key={week.start} x={axis + i * step + step * 0.12} width={step * 0.76} height={chart} byBike={week.byBike} order={order} y={y} />
        ))}
        <div style={{ position: "absolute", right: INNER - axis - at * step + 14, top: chart - y(biggest.distanceMeters) - 6, textAlign: "right" }}>
          <div style={{ fontFamily: FONT.display, fontWeight: 700, fontSize: 46, lineHeight: 1 }}>{`${mi(biggest.distanceMeters)} miles`}</div>
          <div style={{ ...small, marginTop: 8 }}>biggest week</div>
        </div>
        <div style={{ position: "absolute", left: 0, right: 0, top: chart, borderTop: `3px solid ${QUIET}` }} />
        {data.weeks.map((week, i) => {
          // Name a month under the week that holds its 1st (and the first week, for July).
          const first = Array.from({ length: 7 }, (_, d) => addDays(week.start, d)).find((day) => day.endsWith("-01"));
          return first && first <= data.window.end ? (
            <span key={week.start} style={{ ...small, position: "absolute", top: chart + 14, left: axis + i * step }}>{monthName(first)}</span>
          ) : null;
        })}
      </div>
      <div style={{ ...small, marginTop: 66 }}>miles per week</div>
    </Page>
  );
}

// 4 ---------------------------------------------------------------------------------------------

function Climb({ data }: { data: Snapshot }) {
  const height = 920;
  const total = data.totals.ascentMeters * FEET;
  const y = scaleLinear().domain([0, total]).range([height, 0]);
  const bikes = [...data.bikes].sort((a, b) => b.ascentMeters - a.ascentMeters);
  const peak = 330;
  // The ridge, as [x, share of the full height]. Only height carries the number.
  const ridge: [number, number][] = [[0, 0], [70, 0.2], [112, 0.17], [190, 0.47], [226, 0.45], [282, 0.8], [300, 0.79], [peak, 1], [366, 0.84], [384, 0.86], [440, 0.58], [478, 0.608], [560, 0.33], [596, 0.35], [690, 0]];
  const points = ridge.map(([x, share]) => `${x},${height - share * height}`).join(" ");
  const edge = (feet: number) => {
    // The ridge's right-hand x at this height, for the label's leader line.
    const share = feet / total;
    for (let i = ridge.length - 1; i > 0; i--) {
      const [[x0, s0], [x1, s1]] = [ridge[i - 1], ridge[i]];
      if (share <= s0) return x1 + ((share - s1) / (s0 - s1)) * (x0 - x1);
    }
    return peak;
  };
  const everest = total / EVEREST_FEET;
  let base = 0;
  const bands = bikes.map((bike) => {
    const from = base;
    base += bike.ascentMeters * FEET;
    // Half the width its paint spans: a fade must fit the narrow part of the peak it covers.
    const half = Math.max(edge(from) - peak, 1) + 4;
    return { ...bike, from, to: base, half: PAINT[bike.name].chrome || PAINT[bike.name].candy ? half : INNER, labelY: 0 };
  });
  // Labels sit level with their band, pushed down where two would touch. Top band first.
  let free = 0;
  for (const band of [...bands].reverse()) {
    band.labelY = Math.max(free, y((band.from + band.to) / 2) - 18);
    free = band.labelY + 76;
  }
  return (
    <Page n={4} title={`~${aboutFeet(data.totals.ascentMeters, 1000)} feet up`} sub={`About ${everest.toFixed(1)} Everests, sea level to summit.`}>
      <svg width={INNER} height={height + 6} style={{ position: "absolute", bottom: 0, left: 0, overflow: "visible" }}>
        <defs>
          <clipPath id="ridge">
            <polygon points={points} />
          </clipPath>
          {bikes.map(({ name }) => {
            const stops = PAINT[name].chrome ?? PAINT[name].candy ?? [PAINT[name].main, PAINT[name].main];
            return (
              <linearGradient key={name} id={`paint-${name.replace(" ", "-")}`} x1="0" x2="1">
                {stops.map((colour, i) => <stop key={i} offset={i / (stops.length - 1)} stopColor={colour} />)}
              </linearGradient>
            );
          })}
        </defs>
        <g clipPath="url(#ridge)">
          {bands.map((b) => (
            <g key={b.name}>
              <rect x={peak - b.half} width={2 * b.half} y={y(b.to)} height={y(b.from) - y(b.to)} fill={`url(#paint-${b.name.replace(" ", "-")})`} />
              <rect x={0} width={690} y={y(b.from) - 7} height={7} fill={PAINT[b.name].accent} />
            </g>
          ))}
        </g>
        <line x1={0} x2={INNER} y1={y(EVEREST_FEET)} y2={y(EVEREST_FEET)} stroke={theme.text} strokeWidth={3} strokeDasharray="12 10" />
        <text x={0} y={y(EVEREST_FEET) - 44} fill={theme.text} fontFamily={FONT.display} fontWeight={700} fontSize={32}>Everest</text>
        <text x={0} y={y(EVEREST_FEET) - 14} fill={QUIET} fontFamily={FONT.mono} fontSize={25}>{EVEREST_FEET.toLocaleString("en-US")} ft</text>
        {bands.map((b) => {
          const mid = (b.from + b.to) / 2;
          return (
            <g key={b.name}>
              <polyline points={`${edge(mid) + 8},${y(mid)} 640,${y(mid)} 694,${b.labelY}`} fill="none" stroke={QUIET} strokeWidth={2} />
              <text x={706} y={b.labelY + 4} fill={theme.text} fontFamily={FONT.display} fontWeight={700} fontSize={34}>{b.name}</text>
              <text x={706} y={b.labelY + 34} fill={QUIET} fontFamily={FONT.mono} fontSize={25}>{aboutFeet(b.ascentMeters, 100)} ft</text>
            </g>
          );
        })}
        <line x1={0} x2={INNER} y1={height + 1} y2={height + 1} stroke={QUIET} strokeWidth={3} />
      </svg>
    </Page>
  );
}

// 5 ---------------------------------------------------------------------------------------------

function December({ data }: { data: Snapshot }) {
  const chart = 520;
  const last = data.months.at(-1)!;
  const y = scaleLinear().domain([0, Math.max(...data.months.map((m) => m.distanceMeters))]).range([0, chart]);
  const step = INNER / data.months.length;
  const order = data.bikes.map((b) => b.name);
  const stats: [string, string][] = [
    [String(last.rides), "rides"],
    [mi(last.distanceMeters), "miles"],
    [hours(last.movingSeconds), "hours out"],
    [`~${aboutFeet(last.ascentMeters, 100)}`, "feet up"],
  ];
  return (
    <Page n={5} title="Saved the biggest for last" sub="December beat every other month on rides, miles, hours and climbing.">
      <div style={{ height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
        <div style={{ display: "flex", justifyContent: "space-between" }}>
          {stats.map(([value, unit]) => (
            <div key={unit}>
              <div style={{ fontFamily: FONT.display, fontWeight: 700, fontSize: 70, lineHeight: 1, letterSpacing: -1, color: theme.accent }}>{value}</div>
              <div style={{ ...small, marginTop: 8 }}>{unit}</div>
            </div>
          ))}
        </div>
        <div>
          <div style={{ position: "relative", height: chart }}>
            {data.months.map((month, i) => {
              const on = month === last;
              return (
                <div key={month.month}>
                  <Stack x={i * step + step * 0.1} width={step * 0.8} height={chart} byBike={month.byBike} order={order} y={y} dim={!on} />
                  <div style={{ position: "absolute", left: i * step, width: step, textAlign: "center", top: chart - y(month.distanceMeters) - 46, fontFamily: FONT.display, fontWeight: 700, fontSize: 34, color: on ? theme.text : QUIET }}>{Math.round(month.distanceMeters / MILE)}</div>
                  <div style={{ ...small, position: "absolute", left: i * step, width: step, textAlign: "center", top: chart + 14, color: on ? theme.text : QUIET }}>{i === 0 ? `${monthName(month.month)} 28+` : monthName(month.month)}</div>
                </div>
              );
            })}
            <div style={{ position: "absolute", left: 0, right: 0, top: chart, borderTop: `3px solid ${QUIET}` }} />
          </div>
          <div style={{ ...small, marginTop: 64, marginBottom: 22 }}>miles per month</div>
          <Legend bikes={data.bikes} />
        </div>
      </div>
    </Page>
  );
}

// 6 ---------------------------------------------------------------------------------------------

function Highlights({ data }: { data: Snapshot }) {
  const { longestDistance, longestTime } = data.records;
  const week = data.weeks.reduce((best, w) => (w.distanceMeters > best.distanceMeters ? w : best));
  const order = data.bikes.map((b) => b.name).filter((name) => week.byBike[name]);
  const item = (key: string, stripe: ReactNode, value: string, unit: string, what: string, detail: string) => (
    <div key={key} style={{ display: "flex", gap: 36 }}>
      <div style={{ width: 26, flex: "none", display: "flex", flexDirection: "column" }}>{stripe}</div>
      <div>
        <div style={{ ...body, color: theme.text }}>{what}</div>
        <div style={{ fontFamily: FONT.display, fontWeight: 700, fontSize: 150, lineHeight: 1.02, letterSpacing: -4 }}>
          {value}
          <span style={{ fontSize: 54, letterSpacing: 0, marginLeft: 18 }}>{unit}</span>
        </div>
        <div style={small}>{detail}</div>
      </div>
    </div>
  );
  const solid = (bike: BikeName) => <div style={{ flex: 1, background: fill(bike, "up"), borderRight: `7px solid ${PAINT[bike].accent}` }} />;
  return (
    <Page n={6} title="The big ones" sub="Three to beat next year.">
      <div style={{ height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
        {item("ride", solid(longestDistance.bike), mi(longestDistance.distanceMeters), "miles", "Longest ride", `${longestDistance.bike} · ${mdShort(longestDistance.date)}`)}
        {item("time", solid(longestTime.bike), hours(longestTime.movingSeconds), "hours", "Longest session", `${longestTime.bike} · ${mdShort(longestTime.date)}`)}
        {item("week", order.map((bike) => <div key={bike} style={{ flex: week.byBike[bike], background: fill(bike, "up"), borderRight: `7px solid ${PAINT[bike].accent}` }} />), mi(week.distanceMeters), "miles", "Biggest week", `${order.join(" + ")} · ${mdShort(week.start)} – ${mdShort(addDays(week.start, 6))}`)}
        <div style={{ borderTop: `2px solid ${theme.border}`, paddingTop: 26 }}>
          <div style={{ ...body, color: theme.text }}>
            Ribs bruised: <b style={{ color: theme.accent }}>{NOT_TO_BEAT.ribsBruised}</b>
            <span style={{ color: QUIET }}>{"  ·  "}</span>
            Helmets retired: <b style={{ color: theme.accent }}>{NOT_TO_BEAT.helmetsRetired}</b>
          </div>
          <div style={{ ...small, marginTop: 8 }}>not trying to beat these</div>
        </div>
      </div>
    </Page>
  );
}

const image = (name: string, View: FC<{ data: Snapshot }>) =>
  pieceCompositions({
    slug: `five-bikes-${name}`,
    component: function FiveBikes() {
      return <Stage<Snapshot> piece={PIECE}>{(data) => <View data={data} />}</Stage>;
    },
    variants: [{ format: "tall" }],
  });

export const fiveBikes = [
  ...image("1-cover", Cover),
  ...image("2-bikes", Bikes),
  ...image("3-weeks", Weeks),
  ...image("4-climb", Climb),
  ...image("5-december", December),
  ...image("6-highlights", Highlights),
];
