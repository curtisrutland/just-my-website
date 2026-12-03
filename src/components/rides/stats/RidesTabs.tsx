import Link from "next/link";

const mono = "var(--font-mono)";

/** The rides module's two views: the log (the record) and stats (its totals). */
export function RidesTabs({ active }: { active: "log" | "stats" }) {
  const tab = (key: "log" | "stats", href: string, label: string) => (
    <Link
      href={href}
      aria-current={active === key ? "page" : undefined}
      style={{
        fontFamily: mono,
        fontSize: 11,
        letterSpacing: "0.08em",
        padding: "6px 14px",
        textDecoration: "none",
        color: active === key ? "var(--color-accent)" : "var(--color-text-muted)",
        background: active === key ? "var(--band)" : "none",
      }}
    >
      {label}
    </Link>
  );
  return (
    <nav style={{ display: "inline-flex", border: "1px solid var(--color-border)", borderRadius: "var(--radius)", overflow: "hidden", marginBottom: 16 }}>
      {tab("log", "/rides", "LOG")}
      <span style={{ width: 1, background: "var(--color-border)" }} />
      {tab("stats", "/rides/stats", "STATS")}
    </nav>
  );
}
