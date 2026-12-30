import { scaleLinear } from "d3-scale";
import { area, line } from "d3-shape";
import type { CSSProperties, ReactNode } from "react";
import { useVideoConfig } from "remotion";
import { pieceCompositions, type PieceProps } from "../../src/kit/compose";
import { FONT } from "../../src/kit/fonts";
import { CATEGORICAL, mix } from "../../src/kit/palette";
import { Stage } from "../../src/kit/Stage";
import { dark } from "../../src/kit/theme";
import { hms, mdShort, mi } from "../../src/kit/units";
import type { Day, Lap, Snapshot } from "./data";

const PIECE = "2026-12-what-faster-cost";
const theme = dark;

// Each day wears its bike's colour (src/kit/palette.ts): Neuron 6 blue, Roscoe 8 green.
const SUN = CATEGORICAL[0];
const WED = CATEGORICAL[2];
const HOT = theme.over;

/** Laps standing still this long say so: it inflates their time. */
const STOOD_NOTE_S = 10;
const HERO = "Shark Fighter";
const FAHRENHEIT = (c: number) => Math.round((c * 9) / 5 + 32);

const whole = (lap: Lap) => Math.floor(lap.movingSeconds); // as hms() shows it
/** Beats per minute from one lap to another, rounded once. */
const beats = (from: Lap, to: Lap) => Math.round(to.heartRate - from.heartRate);
const signed = (n: number) => (n === 0 ? "0" : `${n > 0 ? "+" : "−"}${Math.abs(n)}`);
const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

function Layout({ data }: { data: Snapshot }) {
  const { width } = useVideoConfig();
  const pad = 60;
  const inner = width - 2 * pad;
  const { sunday, wednesday } = data;

  const mono: CSSProperties = { fontFamily: FONT.mono };
  const label: CSSProperties = { ...mono, fontSize: 16, letterSpacing: 1.4, color: theme.textMuted };
  const Section = ({ title, children }: { title: ReactNode; children: ReactNode }) => (
    <div>
      <div style={{ ...label, marginBottom: 9 }}>{title}</div>
      {children}
    </div>
  );

  // --- Trail by trail, biggest gain first. ---
  const pairs = [...data.pairs].sort((a, b) => whole(a.wednesday) - whole(a.sunday) - (whole(b.wednesday) - whole(b.sunday)));
  const quicker = pairs.filter((p) => whole(p.wednesday) < whole(p.sunday));
  const higher = pairs.filter((p) => beats(p.sunday, p.wednesday) > 0);

  // --- The strips: one clock and one scale for both days. ---
  const strip = { h: 98, left: 46 };
  const longest = Math.max(sunday.elapsedSeconds, wednesday.elapsedSeconds);
  const sx = scaleLinear().domain([0, longest]).range([strip.left, inner]);
  const sy = scaleLinear().domain([80, 186]).range([strip.h, 0]);

  const Strip = ({ day, colour, name, last }: { day: Day; colour: string; name: string; last?: boolean }) => {
    const { step, heartRate } = day.trace;
    const points = heartRate.map((v, i) => ({ x: sx(Math.min((i + 0.5) * step, day.elapsedSeconds)), v }));
    const shape = area<(typeof points)[number]>().defined((p) => p.v != null).x((p) => p.x).y0(strip.h).y1((p) => sy(p.v!));
    const edge = line<(typeof points)[number]>().defined((p) => p.v != null).x((p) => p.x).y((p) => sy(p.v!));
    const id = `hot-${name}`;
    const note = (x: number, y: number, text: string, anchor: "start" | "middle" | "end" = "middle", fill: string = theme.text) => (
      <text x={x} y={y} textAnchor={anchor} fontFamily={FONT.mono} fontSize={14.5} fill={fill} stroke={theme.bg} strokeWidth={5} paintOrder="stroke" strokeLinejoin="round">
        {text}
      </text>
    );
    return (
      <svg width={inner} height={strip.h + (last ? 28 : 6)} style={{ display: "block", overflow: "visible" }}>
        <clipPath id={id}>
          <rect x={0} y={-20} width={inner} height={sy(day.redFrom) + 20} />
        </clipPath>
        {day.laps
          .filter((l) => l.trail === HERO)
          .map((l) => (
            <rect key={l.startSeconds} x={sx(l.startSeconds)} y={0} width={sx(l.endSeconds) - sx(l.startSeconds)} height={strip.h} fill={theme.surfaceRaised} />
          ))}
        <path d={shape(points) ?? ""} fill={mix(colour, theme.bg, 0.34)} />
        <path d={shape(points) ?? ""} fill={HOT} clipPath={`url(#${id})`} />
        <path d={edge(points) ?? ""} fill="none" stroke={colour} strokeWidth={1.8} strokeLinejoin="round" />
        <path d={edge(points) ?? ""} fill="none" stroke={HOT} strokeWidth={1.8} strokeLinejoin="round" clipPath={`url(#${id})`} />
        <line x1={strip.left} x2={inner} y1={sy(day.redFrom)} y2={sy(day.redFrom)} stroke={theme.textMuted} strokeWidth={1} strokeDasharray="3 4" />
        <line x1={strip.left} x2={inner} y1={strip.h} y2={strip.h} stroke={theme.textMuted} strokeWidth={1} />
        {[100, 162].map((v) => (
          <text key={v} x={strip.left - 9} y={sy(v)} dy="0.35em" textAnchor="end" fill={theme.textMuted} fontFamily={FONT.mono} fontSize={14.5}>
            {v}
          </text>
        ))}
        {note(sx(0) + 8, 13, name, "start", colour)}
        {note(sx(day.chewsAt) + 14, strip.h - 9, "chews")}
        {name === "WEDNESDAY" ? note(sx(day.peak.seconds) + 14, sy(day.peak.heartRate) + 9, `${day.peak.heartRate} peak`, "start") : null}
        {day.laps
          .filter((l) => l.trail === HERO)
          .map((l) => (
            <g key={`t${l.startSeconds}`}>{note((sx(l.startSeconds) + sx(l.endSeconds)) / 2, strip.h - 9, HERO)}</g>
          ))}
        {last
          ? [0, 30, 60, 90, 120, 150].map((m) => (
              <text key={m} x={sx(m * 60)} y={strip.h + 21} textAnchor={m === 0 ? "start" : "middle"} fill={theme.textMuted} fontFamily={FONT.mono} fontSize={14.5}>
                {m === 0 ? "start" : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`}
              </text>
            ))
          : null}
      </svg>
    );
  };

  // --- The rows. ---
  const col = { name: 268, chart: 330, times: 150, diff: 72, stood: 140 };
  const rowH = 24.5;
  const all = pairs.flatMap((p) => [p.sunday.heartRate, p.wednesday.heartRate]);
  const hx = scaleLinear().domain([Math.floor(Math.min(...all) - 2), Math.ceil(Math.max(...all) + 1)]).range([8, col.chart - 40]);

  // --- Shark Fighter, every lap. ---
  const hero = [
    { day: "Sun", colour: SUN, laps: sunday.laps.filter((l) => l.trail === HERO) },
    { day: "Wed", colour: WED, laps: wednesday.laps.filter((l) => l.trail === HERO) },
  ];
  const plot = { w: 452, h: 176, left: 40, bottom: 28 };
  const heroLaps = hero.flatMap((d) => d.laps);
  const px = scaleLinear().domain([Math.min(...heroLaps.map(whole)) - 8, Math.max(...heroLaps.map(whole)) + 9]).range([plot.left, plot.w]);
  const py = scaleLinear().domain([141, 166]).range([plot.h - plot.bottom, 0]);
  const [sunLast, wedLast] = hero.map((d) => d.laps[d.laps.length - 1]);

  // --- Wednesday's second loop. ---
  // Every trail ridden twice with no real standing still in either lap, in the order of loop two.
  const twice = data.pairs
    .map(({ trail }) => wednesday.laps.filter((l) => l.trail === trail))
    .filter((laps) => laps.length === 2 && laps.every((l) => l.stoodSeconds < STOOD_NOTE_S))
    .map(([one, two]) => ({ trail: one.trail, one, two }))
    .sort((a, b) => a.two.startSeconds - b.two.startSeconds);
  const held = twice.findIndex(({ one, two }) => whole(two) > whole(one));
  if (!twice.slice(held).every(({ one, two }) => whole(two) > whole(one))) throw new Error("The loop-two caption no longer holds.");

  const facts: [string, (d: Day) => string][] = [
    ["MILES", (d) => mi(d.distanceMeters)],
    ["TIME RIDING", (d) => hms(d.movingSeconds)],
    ["AVERAGE BPM", (d) => String(d.avgHeartRate)],
    [`MINUTES ABOVE ${sunday.redFrom}`, (d) => (d.redSeconds / 60).toFixed(1)],
  ];

  return (
    <div style={{ position: "absolute", inset: 0, padding: pad, paddingTop: 48, paddingBottom: 40, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
      <div>
        <div style={label}>{`Sun ${mdShort(sunday.date)} and Wed ${mdShort(wednesday.date)}, ${wednesday.date.slice(0, 4)}  ·  San Gabriel  ·  2 rides`.toUpperCase()}</div>
        <div style={{ fontFamily: FONT.display, fontWeight: 600, fontSize: 76, lineHeight: 1.02, marginTop: 2 }}>What faster cost</div>
        <div style={{ fontSize: 22, lineHeight: 1.3, color: theme.text, marginTop: 6 }}>
          Wednesday beat Sunday on {quicker.length} of {pairs.length} trails. It ran a higher heart rate on {higher.length} of them.
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "196px 1fr 1.2fr 1.1fr 1.35fr", rowGap: 2, alignItems: "baseline" }}>
        <div />
        {facts.map(([name]) => (
          <div key={name} style={label}>{name}</div>
        ))}
        {([["Sunday", sunday, SUN], ["Wednesday", wednesday, WED]] as const).flatMap(([name, d, colour]) => [
          <div key={name} style={{ lineHeight: 1.15 }}>
            <span style={{ fontFamily: FONT.display, fontWeight: 600, fontSize: 23, color: colour }}>{name}</span>
            <span style={{ ...mono, fontSize: 14.5, color: theme.textMuted, display: "block" }}>{d.bike}</span>
          </div>,
          ...facts.map(([fact, value], i) => (
            <div key={`${name}${fact}`} style={{ ...mono, fontWeight: 500, fontSize: 35, lineHeight: 1.2, color: i === 3 ? HOT : theme.text }}>{value(d)}</div>
          )),
        ])}
      </div>

      <Section
        title={
          <>
            HEART RATE, START TO FINISH{"  ·  "}
            <span style={{ color: HOT }}>RED IS ABOVE {sunday.redFrom} BPM</span>
          </>
        }
      >
        <Strip day={sunday} colour={SUN} name="SUNDAY" />
        <div style={{ height: 10 }} />
        <Strip day={wednesday} colour={WED} name="WEDNESDAY" last />
      </Section>

      <Section title="FIRST TIME THROUGH EACH TRAIL  ·  BIGGEST GAIN FIRST">
        <div style={{ ...mono, fontSize: 14.5, color: theme.textMuted, display: "flex", marginBottom: 2 }}>
          <div style={{ width: col.name }} />
          <div style={{ width: col.chart }}>
            heart rate, <span style={{ color: SUN }}>Sun</span> to <span style={{ color: WED }}>Wed</span>
          </div>
          <div style={{ width: col.times }}>time</div>
          <div style={{ width: col.diff }}>sec</div>
          <div style={{ width: col.stood, textAlign: "right" }}>stood still</div>
        </div>
        {pairs.map((p) => {
          const diff = whole(p.wednesday) - whole(p.sunday);
          const [a, b] = [hx(p.sunday.heartRate), hx(p.wednesday.heartRate)];
          const stood = [["Sun", p.sunday], ["Wed", p.wednesday]] as const;
          const noted = stood.filter(([, l]) => l.stoodSeconds >= STOOD_NOTE_S).map(([d, l]) => `${d} ${Math.round(l.stoodSeconds)}s`);
          const faster = diff < 0;
          return (
            <div key={p.trail} style={{ display: "flex", alignItems: "center", height: rowH, whiteSpace: "nowrap" }}>
              <div style={{ width: col.name, fontSize: 19, color: faster ? theme.text : theme.textMuted, fontWeight: faster ? 600 : 400 }}>{p.trail}</div>
              <svg width={col.chart} height={rowH} style={{ display: "block", overflow: "visible" }}>
                <line x1={hx.range()[0]} x2={hx.range()[1]} y1={rowH / 2} y2={rowH / 2} stroke={theme.border} strokeWidth={1} />
                <line x1={a} x2={b} y1={rowH / 2} y2={rowH / 2} stroke={mix(WED, theme.bg, 0.6)} strokeWidth={5} />
                <circle cx={a} cy={rowH / 2} r={6} fill={SUN} />
                <circle cx={b} cy={rowH / 2} r={6} fill={WED} />
                <text x={Math.max(a, b) + 13} y={rowH / 2} dy="0.35em" fill={theme.text} fontFamily={FONT.mono} fontSize={15.5}>
                  {signed(beats(p.sunday, p.wednesday))}
                </text>
              </svg>
              <div style={{ ...mono, width: col.times, fontSize: 16.5, color: faster ? theme.text : theme.textMuted }}>{`${hms(p.sunday.movingSeconds)} → ${hms(p.wednesday.movingSeconds)}`}</div>
              <div style={{ ...mono, width: col.diff, fontSize: 16.5, fontWeight: 600, color: faster ? theme.success : theme.textMuted }}>{signed(diff)}</div>
              <div style={{ ...mono, width: col.stood, fontSize: 14.5, color: theme.textMuted, textAlign: "right" }}>{noted.join(", ")}</div>
            </div>
          );
        })}
      </Section>

      <div style={{ display: "flex", justifyContent: "space-between" }}>
        <div style={{ width: plot.w }}>
          <Section title={`EVERY LAP OF ${HERO.toUpperCase()}  ·  BPM BY TIME`}>
            <svg width={plot.w} height={plot.h} style={{ display: "block", overflow: "visible" }}>
              {[145, 155, 165].map((v) => (
                <g key={v}>
                  <line x1={plot.left} x2={plot.w} y1={py(v)} y2={py(v)} stroke={theme.border} strokeWidth={1} />
                  <text x={plot.left - 9} y={py(v)} dy="0.35em" textAnchor="end" fill={theme.textMuted} fontFamily={FONT.mono} fontSize={14.5}>{v}</text>
                </g>
              ))}
              {[500, 510, 520, 530].map((s) => (
                <text key={s} x={px(s)} y={plot.h - 6} textAnchor="middle" fill={theme.textMuted} fontFamily={FONT.mono} fontSize={14.5}>{hms(s)}</text>
              ))}
              {hero.map(({ day, colour, laps }) => (
                <g key={day}>
                  <path d={line<Lap>().x((l) => px(whole(l))).y((l) => py(l.heartRate))(laps) ?? ""} fill="none" stroke={mix(colour, theme.bg, 0.6)} strokeWidth={3} />
                  {laps.map((l, i) => (
                    <g key={i}>
                      <circle cx={px(whole(l))} cy={py(l.heartRate)} r={8} fill={colour} />
                      <text x={px(whole(l)) + (day === "Sun" && i === 0 ? -14 : 14)} y={py(l.heartRate)} dy={day === "Wed" && i === 0 ? "-0.3em" : "0.35em"} textAnchor={day === "Sun" && i === 0 ? "end" : "start"} fill={theme.text} fontFamily={FONT.mono} fontSize={14.5} stroke={theme.bg} strokeWidth={5} paintOrder="stroke">
                        {`${day} ${i + 1}`}
                      </text>
                    </g>
                  ))}
                </g>
              ))}
            </svg>
          </Section>
          <div style={{ fontSize: 16.5, lineHeight: 1.35, marginTop: 8, whiteSpace: "nowrap" }}>
            The last laps: {Math.abs(whole(wedLast) - whole(sunLast))} s apart, but Wednesday&apos;s took {beats(sunLast, wedLast)} bpm more.
          </div>
        </div>

        <div style={{ width: inner - plot.w - 48 }}>
          <Section title="WEDNESDAY, LOOP TWO AGAINST LOOP ONE">
            {twice.map(({ trail, one, two }) => (
              <div key={trail} style={{ display: "flex", alignItems: "baseline", height: 25, whiteSpace: "nowrap" }}>
                <div style={{ width: 232, fontSize: 18 }}>{trail}</div>
                <div style={{ ...mono, fontWeight: 500, fontSize: 18, width: 104, color: whole(two) > whole(one) ? theme.text : theme.success }}>
                  {signed(whole(two) - whole(one))}
                  <span style={{ fontSize: 14.5, color: theme.textMuted }}> sec</span>
                </div>
                <div style={{ ...mono, fontWeight: 500, fontSize: 18, color: WED }}>
                  {signed(beats(one, two))}
                  <span style={{ fontSize: 14.5, color: theme.textMuted }}> bpm</span>
                </div>
              </div>
            ))}
          </Section>
          <div style={{ fontSize: 16.5, lineHeight: 1.35, marginTop: 8, whiteSpace: "nowrap" }}>The first {held === 2 ? "two" : held} held. From {twice[held].trail} on, all were slower.</div>
        </div>
      </div>

      <div style={{ ...mono, fontSize: 13, lineHeight: 1.5, color: theme.textMuted, display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 36 }}>
        <div>
          Two rides, not a trend: different bikes, {FAHRENHEIT(sunday.temperatureC)}°F and {FAHRENHEIT(wednesday.temperatureC)}°F, and{" "}
          {data.between.map((r) => `a ${mi(r.distanceMeters)} mi ride on the ${r.bike} the day before`).join(", ")} Wednesday. Trail heart rate is the average while rolling. Times include standing still, shown from {STOOD_NOTE_S} s; loop two lists only trails with less than that in both laps. Connectors, reverse laps and Wednesday&apos;s first {mi(data.extra.distanceMeters)} mi (no heart rate) are left out.
        </div>
        <div style={{ flex: "none" }}>justmy.website</div>
      </div>
    </div>
  );
}

function WhatFasterCost(_: PieceProps) {
  return <Stage<Snapshot> piece={PIECE}>{(data) => <Layout data={data} />}</Stage>;
}

export const whatFasterCost = pieceCompositions({ slug: "what-faster-cost", component: WhatFasterCost, variants: [{ format: "poster" }] });
