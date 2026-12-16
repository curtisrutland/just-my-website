import Link from "next/link";
import type { ReactNode } from "react";
import { ThemeToggle } from "./ThemeToggle";
import { NavPendingDot } from "./NavPendingDot";
import { PullToRefresh } from "./PullToRefresh";
import { RefreshControl } from "./RefreshControl";
import { todayISO } from "@/lib/date";

/**
 * The shell chrome (UI-CONTRACT §2 / DESIGN-HANDOFF §2): a 210px nav rail, a fixed terminal header
 * with the shell-path breadcrumb, and a single content slot. The page fills the module-specific
 * `headerRight` (e.g. weight's TREND readout) and `navFooter` (e.g. Clerk UserButton) slots. Only the content
 * slot scrolls — the chrome is a fixed frame.
 */
export function AppShell({
  routeSegment,
  activeModule,
  headerRight,
  navFooter,
  loading,
  children,
}: {
  routeSegment: string;
  activeModule?: "macros" | "weight" | "shopping" | "lifting" | "rides" | "trails" | "vitals" | "garage" | "devices";
  headerRight?: ReactNode;
  navFooter?: ReactNode;
  /** Rendered by a module's `loading.tsx`: pulses the active nav marker so the clicked module
   *  reads as "loading" through the skeleton phase. */
  loading?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="shell">
      <aside className="rail">
        <div className="rail-head">
          justmy<span style={{ color: "var(--color-accent)" }}>.website</span>
        </div>
        <nav className="rail-mods">
          <IndexLink />
          {/* Link straight to today's dated view — /macros is a force-dynamic redirect stub, so
              linking it would force a hard navigation (redirect hop, no prefetch). The dated URL is
              a real, prefetchable page → soft client-side transition. */}
          <NavItem label="macros" href={`/macros/${todayISO()}`} active={activeModule === "macros"} loading={loading} />
          <NavItem label="weight" href="/weight" active={activeModule === "weight"} loading={loading} />
          <NavItem label="lifting" href="/lifting" active={activeModule === "lifting"} loading={loading} />
          <NavItem label="rides" href="/rides" active={activeModule === "rides"} loading={loading} />
          <NavItem label="trails" href="/trails" active={activeModule === "trails"} loading={loading} />
          <NavItem label="garage" href="/garage" active={activeModule === "garage"} loading={loading} />
          <NavItem label="vitals" href="/vitals" active={activeModule === "vitals"} loading={loading} />
          <NavItem label="shopping" href="/shopping" active={activeModule === "shopping"} loading={loading} />
          <NavItem label="devices" href="/settings/devices" active={activeModule === "devices"} loading={loading} />
          <RecipesNavLink />
          <GithubNavLink />
        </nav>
        <div className="rail-foot">
          {navFooter}
          <ThemeToggle />
        </div>
      </aside>

      <div className="main-col">
        <header className="topbar">
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            <span style={{ color: "var(--color-success)" }}>curtis@justmy</span>
            <span style={{ color: "var(--color-text-muted)" }}> ~/{routeSegment}</span>
            <span style={{ color: "var(--color-accent)" }}> $</span>
            <span className="caret-blink" style={{ color: "var(--color-accent)", marginLeft: 4 }}>
              ▋
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
            {headerRight}
            <RefreshControl />
          </div>
        </header>

        <main className="content">
          {/* Leaf indicator + native listeners on this scroller; must stay the first child. */}
          <PullToRefresh />
          <div className="content-inner">{children}</div>
        </main>
      </div>
    </div>
  );
}

function NavItem({
  label,
  href,
  active,
  soon,
  loading,
}: {
  label: string;
  href?: string;
  active?: boolean;
  soon?: boolean;
  /** When this is the active item and the route is mid-load, its marker pulses. */
  loading?: boolean;
}) {
  const style: React.CSSProperties = {
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "9px 12px",
    borderRadius: "var(--radius)",
    background: active ? "var(--color-surface-raised)" : "transparent",
    border: active ? "1px solid var(--color-border)" : "1px solid transparent",
    color: active ? "var(--color-text)" : "var(--color-text-muted)",
    fontFamily: "var(--font-mono)",
    fontSize: 12.5,
    textDecoration: "none",
  };
  const inner = (
    <>
      {active && (
        <span style={{ position: "absolute", left: 0, top: 6, bottom: 6, width: 2, background: "var(--color-accent)", borderRadius: 2 }} />
      )}
      <span
        className={active && loading ? "nav-pending" : undefined}
        style={{ color: active ? "var(--color-accent)" : "var(--color-text-muted)", width: 10 }}
      >
        {active ? "▸" : "▹"}
      </span>
      <span>{label}</span>
      {soon && (
        <span
          style={{
            marginLeft: "auto",
            fontSize: 8.5,
            letterSpacing: "0.1em",
            border: "1px solid var(--color-border)",
            borderRadius: 3,
            padding: "1px 4px",
          }}
        >
          SOON
        </span>
      )}
      {/* Click affordance for the pre-skeleton window; sits at the far right so it never
          nudges the label. Only meaningful inside a real <Link>. */}
      {href && !soon && <NavPendingDot />}
    </>
  );
  return href ? (
    <Link href={href} style={style}>
      {inner}
    </Link>
  ) : (
    <div style={style}>{inner}</div>
  );
}

/** Return-to-index affordance, styled as a terminal `../` (up a directory) to match the shell
 *  breadcrumb. Links back to the root module switcher. */
function IndexLink() {
  return (
    <Link
      href="/"
      className="rail-index"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "9px 12px",
        color: "var(--color-text-muted)",
        fontFamily: "var(--font-mono)",
        fontSize: 12.5,
        textDecoration: "none",
      }}
    >
      <span style={{ color: "var(--color-text-muted)", width: 10 }}>▲</span>
      <span>../</span>
    </Link>
  );
}

const RECIPES = "#c9804f"; // justmy.recipes brand color (terracotta)

/** A subtle cross-link out to the sibling site, in the recipes brand color. */
function RecipesNavLink() {
  return (
    <a
      href="https://justmy.recipes"
      target="_blank"
      rel="noopener noreferrer"
      style={{ textDecoration: "none", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "9px 12px", borderRadius: "var(--radius)", color: "var(--color-text-muted)", border: "1px solid transparent" }}
    >
      <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ width: 10, display: "flex", justifyContent: "center" }}>
          <span style={{ width: 8, height: 8, borderRadius: 2, background: RECIPES }} />
        </span>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 12.5 }}>recipes</span>
      </span>
      <span style={{ fontFamily: "var(--font-mono)", fontSize: 8.5, letterSpacing: "0.08em", border: `1px solid ${RECIPES}`, borderRadius: 3, padding: "2px 5px", color: RECIPES }}>SITE ↗</span>
    </a>
  );
}

const GITHUB_URL = "https://github.com/curtisrutland/just-my-website";

/** Off-site link to the source repo — the machine-facing counterpart to the module list. Muted and
 *  neutral (an outline marker + REPO badge) so it sits quieter than the recipes site link. */
function GithubNavLink() {
  return (
    <a
      href={GITHUB_URL}
      target="_blank"
      rel="noopener noreferrer"
      style={{ textDecoration: "none", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "9px 12px", borderRadius: "var(--radius)", color: "var(--color-text-muted)", border: "1px solid transparent" }}
    >
      <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ width: 10, display: "flex", justifyContent: "center" }}>
          <span style={{ width: 8, height: 8, borderRadius: 2, border: "1px solid var(--color-text-muted)" }} />
        </span>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 12.5 }}>github</span>
      </span>
      <span style={{ fontFamily: "var(--font-mono)", fontSize: 8.5, letterSpacing: "0.08em", border: "1px solid var(--color-border)", borderRadius: 3, padding: "2px 5px", color: "var(--color-text-muted)" }}>REPO ↗</span>
    </a>
  );
}
