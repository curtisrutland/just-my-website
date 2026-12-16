import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import { hms, mdShort, mi } from "@/components/rides/format";
import { AppShell } from "@/components/shell/AppShell";
import { DifficultyMark } from "@/components/trails/DifficultyMark";
import { listTrails } from "@/lib/trails/repo";
import type { TrailView } from "@/lib/trails/types";

export const dynamic = "force-dynamic";

const mono = "var(--font-mono)";

/**
 * Your trails (docs/trails-model.md), grouped by system: how often and how recently each was
 * ridden, and the best time each way. A trail is made on a ride's page by marking a stretch.
 */
export default async function TrailsPage() {
  const trails = await listTrails();
  const groups = new Map<string, TrailView[]>();
  for (const t of trails) {
    const k = t.system ?? "";
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const systems = [...groups.keys()].filter(Boolean).length;

  return (
    <AppShell
      routeSegment="trails"
      activeModule="trails"
      navFooter={<UserButton />}
      headerRight={
        <span style={{ fontFamily: mono, fontSize: 11, color: "var(--color-text-muted)" }}>
          {trails.length} trail{trails.length === 1 ? "" : "s"}
          {systems ? ` · ${systems} system${systems === 1 ? "" : "s"}` : ""}
        </span>
      }
    >
      {trails.length === 0 ? (
        <div style={{ border: "1px dashed var(--color-border)", borderRadius: "var(--radius)", padding: "22px 20px", fontFamily: mono, fontSize: 12, color: "var(--color-text-muted)", lineHeight: 1.7 }}>
          No trails yet. Open a ride, choose <span style={{ color: "var(--color-text)" }}>mark a trail</span>, scrub to where the trail starts and
          ends, and name it. It&rsquo;s then found on every ride that covers it, either way round.
        </div>
      ) : (
        [...groups.entries()].map(([system, list]) => (
          <section key={system || "—"} style={{ marginBottom: 26 }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", paddingBottom: 8, borderBottom: "1px solid var(--color-border)" }}>
              <span style={{ fontFamily: "var(--font-display)", fontSize: 17, fontWeight: 600, letterSpacing: "-0.02em", color: system ? "var(--color-text)" : "var(--color-text-muted)" }}>
                {system || "No system"}
              </span>
              <span style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)" }}>
                {list.length} trail{list.length === 1 ? "" : "s"} · {list.reduce((n, t) => n + t.history.passes, 0)} times ridden
              </span>
            </div>
            {list.map((t) => (
              <Link
                key={t.id}
                href={`/trails/${t.id}`}
                style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 14, alignItems: "baseline", padding: "11px 2px", borderBottom: "1px solid var(--color-border)", textDecoration: "none" }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
                  <DifficultyMark difficulty={t.difficulty} />
                  <span style={{ fontFamily: "var(--font-body)", fontSize: 15, color: "var(--color-text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.name}</span>
                  <span style={{ fontFamily: mono, fontSize: 10.5, color: "var(--color-text-muted)" }}>{mi(t.lengthMeters)} mi</span>
                </span>
                <span style={{ fontFamily: mono, fontSize: 11.5, color: "var(--color-text)", fontVariantNumeric: "tabular-nums", display: "flex", gap: 16, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  <span>
                    {t.history.passes}× <span style={{ color: "var(--color-text-muted)" }}>{t.history.lastRiddenOn ? `· last ${mdShort(t.history.lastRiddenOn)}` : "· not yet"}</span>
                  </span>
                  {t.history.forward && <span title="best, as marked">→ {hms(t.history.forward.best.movingSeconds)}</span>}
                  {t.history.reverse && <span title="best, reversed">← {hms(t.history.reverse.best.movingSeconds)}</span>}
                </span>
              </Link>
            ))}
          </section>
        ))
      )}
    </AppShell>
  );
}
