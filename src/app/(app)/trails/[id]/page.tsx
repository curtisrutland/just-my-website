import { notFound } from "next/navigation";
import { UserButton } from "@clerk/nextjs";
import { AppShell } from "@/components/shell/AppShell";
import { TrailDetailView } from "@/components/trails/TrailDetailView";
import { getTrail, listSystems } from "@/lib/trails/repo";
import { deleteTrailAction, saveTrailFieldsAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function TrailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [trail, systems] = await Promise.all([getTrail(id), listSystems()]);
  if (!trail) notFound();
  return (
    <AppShell routeSegment={`trails/${trail.name}`} activeModule="trails" navFooter={<UserButton />}>
      <TrailDetailView key={`${trail.updatedAt}`} trail={trail} systems={systems} save={saveTrailFieldsAction.bind(null, id)} remove={deleteTrailAction.bind(null, id)} />
    </AppShell>
  );
}
