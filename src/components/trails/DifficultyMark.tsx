import type { Difficulty } from "@/lib/trails/schema";
import { DIFFICULTY_LABELS } from "@/lib/trails/schema";

/**
 * A trail's posted rating as the trailhead sign shows it: green circle, blue square, black diamond,
 * double black diamond. Nothing when unrated.
 */
export function DifficultyMark({ difficulty, size = 10 }: { difficulty: Difficulty | null; size?: number }) {
  if (!difficulty) return null;
  const s = size;
  const title = DIFFICULTY_LABELS[difficulty];
  const diamond = (x: number, fill: string) => <rect x={x + s * 0.15} y={s * 0.15} width={s * 0.7} height={s * 0.7} transform={`rotate(45 ${x + s / 2} ${s / 2})`} fill={fill} />;
  const ink = "var(--color-text)";
  return (
    <svg width={difficulty === "double_black" ? s * 2 : s} height={s} viewBox={`0 0 ${difficulty === "double_black" ? s * 2 : s} ${s}`} aria-label={title} style={{ flex: "none", verticalAlign: "-1px" }}>
      <title>{title}</title>
      {difficulty === "green" && <circle cx={s / 2} cy={s / 2} r={s / 2 - 0.5} fill="#2e9e4f" />}
      {difficulty === "blue" && <rect x={0.5} y={0.5} width={s - 1} height={s - 1} fill="#2a78d6" />}
      {difficulty === "black" && diamond(0, ink)}
      {difficulty === "double_black" && (
        <>
          {diamond(0, ink)}
          {diamond(s, ink)}
        </>
      )}
    </svg>
  );
}

/** "as marked" / "reversed": a pass's direction against the way the trail was marked. */
export const directionLabel = (d: "forward" | "reverse") => (d === "forward" ? "as marked" : "reversed");
