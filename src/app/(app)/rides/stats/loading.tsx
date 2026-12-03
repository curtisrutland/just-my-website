import { AppShell } from "@/components/shell/AppShell";
import { Skeleton } from "@/components/shell/Skeleton";

/** Route-transition skeleton mirroring the stats layout (tabs, period, totals, the chart, two cards). */
export default function RideStatsLoading() {
  return (
    <AppShell routeSegment="rides/stats" activeModule="rides" loading navFooter={<Skeleton width={28} height={28} radius={9999} />}>
      <div style={{ display: "grid", gap: 14 }}>
        <Skeleton width={130} height={30} />
        <Skeleton height={34} />
        <Skeleton height={64} />
        <Skeleton height={230} />
        <Skeleton height={180} />
      </div>
    </AppShell>
  );
}
