import type { CSSProperties, ReactNode } from "react";
import { useVideoConfig } from "remotion";
import { FONT } from "./fonts";

/**
 * The page of an Instagram image, for a piece that is a series: the series name and image number, a
 * headline, a line under it, then the picture. It serves a story (`tall`) and a post (`post`).
 */

/**
 * The margins. Instagram draws its own controls over the top and bottom of a story, so nothing that
 * matters goes there. A post has no controls over it, but is cropped to 3:4, so it is a shorter page.
 */
const SIDE = 84;
const STORY = { top: 250, bottom: 340, side: SIDE };
const POST = { top: 66, bottom: 64, side: SIDE };
export const useSafe = () => (useVideoConfig().height > 1440 ? STORY : POST);
export const STORY_WIDTH = 1080;
export const INNER = STORY_WIDTH - 2 * SIDE;

/** Quiet text, a step brighter than the site's: a story is read at arm's length on a phone. */
export const QUIET = "#93a2a9";

export const small: CSSProperties = { fontFamily: FONT.mono, fontSize: 27, color: QUIET };
export const body: CSSProperties = { fontSize: 38, lineHeight: 1.35, color: "#a9b7bd" };

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthName = (iso: string) => MONTH[Number(iso.slice(5, 7)) - 1];

export function StoryPage({ series, n, of, title, titleSize = 104, sub, children }: { series: string; n: number; of: number; title: ReactNode; titleSize?: number; sub: ReactNode; children: ReactNode }) {
  const safe = useSafe();
  return (
    <div style={{ position: "absolute", left: safe.side, right: safe.side, top: safe.top, bottom: safe.bottom, display: "flex", flexDirection: "column" }}>
      <div style={{ ...small, letterSpacing: 2, display: "flex", justifyContent: "space-between" }}>
        <span>{series.toUpperCase()}</span>
        <span>{`${n}/${of}`}</span>
      </div>
      <div style={{ fontFamily: FONT.display, fontWeight: 700, fontSize: titleSize, lineHeight: 1.02, letterSpacing: -titleSize / 52, marginTop: 22 }}>{title}</div>
      <div style={{ ...body, marginTop: 22 }}>{sub}</div>
      <div style={{ flex: 1, minHeight: 0, marginTop: 44, position: "relative" }}>{children}</div>
    </div>
  );
}
