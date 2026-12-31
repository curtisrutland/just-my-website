import { scaleLinear } from "d3-scale";
import type { FC, ReactNode } from "react";
import { pieceCompositions } from "../../src/kit/compose";
import { FONT } from "../../src/kit/fonts";
import { Stage } from "../../src/kit/Stage";
import { body, INNER, monthName, QUIET, small, StoryPage } from "../../src/kit/story";
import { dark as theme } from "../../src/kit/theme";
import { mdShort } from "../../src/kit/units";
import type { Snapshot } from "./data";

const PIECE = "2026-12-zero-missed";
const SCALE = theme.accent;
const FOOD = theme.warning;

const Page = ({ n, title, titleSize, sub, children }: { n: number; title: ReactNode; titleSize?: number; sub: ReactNode; children: ReactNode }) => (
  <StoryPage series={n === 1 ? "Jul 5 – Dec 31, 2026" : "180 days, zero missed"} n={n} of={3} title={title} titleSize={titleSize} sub={sub}>
    {children}
  </StoryPage>
);

/** Room on the left for a chart's axis labels, so no mark is drawn over them. */
const AXIS = 104;

/** Where each month starts along a run of days, for the labels under a chart. The first day names its month too. */
const monthStarts = (dates: string[]) => dates.flatMap((date, i) => (i === 0 || date.endsWith("-01") ? [{ i, name: monthName(date) }] : []));

// 1 ---------------------------------------------------------------------------------------------

function Streak({ data }: { data: Snapshot }) {
  const columns = 15;
  const gap = 8;
  const cell = (INNER - (columns - 1) * gap) / columns;
  const key = (colour: string, name: string) => (
    <span style={{ ...small, color: theme.text, display: "flex", alignItems: "center", gap: 12 }}>
      <span style={{ width: 24, height: 24, background: colour }} />
      {name}
    </span>
  );
  return (
    <Page n={1} titleSize={136} title={<>{data.window.days} days.<br />Zero missed.</>} sub="On the scale and in the food log, every single day.">
      <div style={{ display: "flex", flexWrap: "wrap", gap }}>
        {data.days.map((day) => (
          <div key={day.date} style={{ width: cell, height: cell, background: `linear-gradient(135deg, ${SCALE} 50%, ${FOOD} 50%)` }} />
        ))}
      </div>
      <div style={{ display: "flex", gap: 44, marginTop: 30 }}>
        {key(SCALE, "weighed in")}
        {key(FOOD, "logged food")}
        <span style={{ ...small, marginLeft: "auto" }}>1 square = 1 day</span>
      </div>
    </Page>
  );
}

// 2 ---------------------------------------------------------------------------------------------

function Ups({ data }: { data: Snapshot }) {
  const chart = 620;
  const y = scaleLinear().domain([5, -5]).range([0, chart]);
  const step = (INNER - AXIS) / data.changes.length;
  const stats: [number, string, string][] = [
    [data.counts.up, "up", SCALE],
    [data.counts.down, "down", theme.text],
    [data.counts.same, "no change", QUIET],
  ];
  return (
    <Page n={2} title={`The scale went up ${data.counts.up} times`} sub="I logged those too.">
      <div style={{ height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
        <div>
          <svg width={INNER} height={chart} style={{ display: "block", overflow: "visible" }}>
            {[4, 2, -2, -4].map((pounds) => (
              <g key={pounds}>
                <line x1={AXIS} x2={INNER} y1={y(pounds)} y2={y(pounds)} stroke={theme.border} strokeWidth={2} />
                <text x={0} y={y(pounds) + 9} fill={QUIET} fontFamily={FONT.mono} fontSize={25}>{`${pounds > 0 ? "+" : "−"}${Math.abs(pounds)} lb`}</text>
              </g>
            ))}
            {data.changes.map((change, i) => (
              <rect key={i} x={AXIS + i * step + step * 0.12} width={step * 0.76} y={Math.min(y(0), y(change))} height={Math.abs(y(change) - y(0))} fill={change > 0 ? SCALE : "#5b6a72"} />
            ))}
            <line x1={AXIS} x2={INNER} y1={y(0)} y2={y(0)} stroke={QUIET} strokeWidth={3} />
          </svg>
          <div style={{ position: "relative", height: 44 }}>
            {monthStarts(data.days.slice(1).map((d) => d.date)).map(({ i, name }) => (
              <span key={name} style={{ ...small, position: "absolute", left: AXIS + i * step, top: 10 }}>{name}</span>
            ))}
          </div>
          <div style={{ ...small, marginTop: 6, marginLeft: AXIS }}>change from the day before</div>
        </div>
        <div style={{ display: "flex", gap: 84, borderTop: `2px solid ${theme.border}`, paddingTop: 30 }}>
          {stats.map(([value, name, colour]) => (
            <div key={name}>
              <div style={{ fontFamily: FONT.display, fontWeight: 700, fontSize: 104, lineHeight: 1, color: colour }}>{value}</div>
              <div style={{ ...body, marginTop: 4 }}>{name}</div>
            </div>
          ))}
        </div>
      </div>
    </Page>
  );
}

// 3 ---------------------------------------------------------------------------------------------

function Down({ data }: { data: Snapshot }) {
  const chart = 790;
  const x = scaleLinear().domain([0, data.days.length - 1]).range([72, INNER - 14]);
  const y = scaleLinear().domain([300, 204]).range([0, chart]);
  const { from, to, pounds } = data.down;
  const start = data.days.findIndex((d) => d.date === from.date);
  const line = data.days.slice(start).map((d, i) => `${x(i + start)},${y(d.avg)}`);
  const end = data.days.length - 1;
  const mark = (i: number, avg: number, anchor: "start" | "end", dx: number, dy: number) => (
    <g>
      <circle cx={x(i)} cy={y(avg)} r={13} fill={theme.bg} stroke={SCALE} strokeWidth={6} />
      <text x={x(i) + dx} y={y(avg) + dy} textAnchor={anchor} fill={theme.text} fontFamily={FONT.display} fontWeight={700} fontSize={64}>
        {Math.round(avg)}
        <tspan fontSize={32} dx={8}>lb</tspan>
      </text>
    </g>
  );
  return (
    <Page n={3} title={`Down ${Math.round(pounds)} pounds`} sub={`Including the ${data.counts.up} days it went the wrong way.`}>
      <svg width={INNER} height={chart} style={{ display: "block", overflow: "visible" }}>
        <defs>
          <linearGradient id="slope" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={SCALE} stopOpacity={0.42} />
            <stop offset="1" stopColor={SCALE} stopOpacity={0.04} />
          </linearGradient>
        </defs>
        {[280, 260, 240, 220].map((weight) => (
          <g key={weight}>
            <line x1={72} x2={INNER} y1={y(weight)} y2={y(weight)} stroke={theme.border} strokeWidth={2} />
            <text x={0} y={y(weight) + 9} fill={QUIET} fontFamily={FONT.mono} fontSize={25}>{weight}</text>
          </g>
        ))}
        <polygon points={[`${x(start)},${chart}`, ...line, `${x(end)},${chart}`].join(" ")} fill="url(#slope)" />
        {data.days.map((d, i) => <circle key={d.date} cx={x(i)} cy={y(d.weight)} r={4} fill={theme.text} opacity={0.42} />)}
        <polyline points={line.join(" ")} fill="none" stroke={SCALE} strokeWidth={8} strokeLinejoin="round" strokeLinecap="round" />
        {mark(start, from.avg, "start", 0, -48)}
        {mark(end, to.avg, "end", 14, 86)}
        <line x1={72} x2={INNER} y1={chart} y2={chart} stroke={QUIET} strokeWidth={3} />
      </svg>
      <div style={{ position: "relative", height: 44 }}>
        {monthStarts(data.days.map((d) => d.date)).map(({ i, name }) => (
          <span key={name} style={{ ...small, position: "absolute", left: x(i), top: 10 }}>{name}</span>
        ))}
      </div>
      <div style={{ ...small, lineHeight: 1.4, marginTop: 14, marginLeft: 72 }}>
        dots: every weigh-in
        <br />
        {`line: 7-day average, ${mdShort(from.date)} to ${mdShort(to.date)}`}
      </div>
    </Page>
  );
}

const image = (name: string, View: FC<{ data: Snapshot }>) =>
  pieceCompositions({
    slug: `zero-missed-${name}`,
    component: function ZeroMissed() {
      return <Stage<Snapshot> piece={PIECE}>{(data) => <View data={data} />}</Stage>;
    },
    variants: [{ format: "tall" }, { format: "post" }],
  });

export const zeroMissed = [...image("1-streak", Streak), ...image("2-ups", Ups), ...image("3-down", Down)];
