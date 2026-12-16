import type { NextRequest } from "next/server";
import { requireBearer, requirePrimary, requireScope } from "@/lib/auth/tokens";
import { notFound, parseJson, unauthorized } from "@/lib/http/errors";
import { noContent, ok } from "@/lib/http/responses";
import { updateTrail } from "@/lib/surfaces/trail-matching";
import { trailWrite } from "@/lib/trails/http";
import { getTrail, hardDeleteTrail, softDeleteTrail } from "@/lib/trails/repo";
import { trailPatchSchema } from "@/lib/trails/schema";

type Ctx = { params: Promise<{ id: string }> };

/** GET — the trail, its line, and every pass newest first. `trails:read`. */
export async function GET(request: NextRequest, { params }: Ctx) {
  const auth = await requireScope(request, "trails:read");
  if (!auth.ok) return auth.response;
  const t = await getTrail((await params).id);
  return t ? ok(t) : notFound("Trail not found");
}

/**
 * PATCH — `name`, `system`, `difficulty`, `note`; and `source` to replace the line from another ride
 * (rematching every ride). Replacing the line is marking, so it needs the full-access key.
 */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const auth = requireBearer(request);
  if (!auth.ok) return auth.response;
  const parsed = await parseJson(request, trailPatchSchema);
  if (!parsed.ok) return parsed.response;
  if (parsed.data.source && auth.kind !== "primary") return unauthorized("Replacing a trail's line needs the full-access key");
  const id = (await params).id;
  return trailWrite(async () => {
    const t = await updateTrail(id, parsed.data);
    return t ? ok(t) : notFound("Trail not found");
  });
}

/** DELETE — soft by default; `?hard=true` (with its passes) requires the full-access key. */
export async function DELETE(request: NextRequest, { params }: Ctx) {
  const hard = request.nextUrl.searchParams.get("hard") === "true";
  const auth = hard ? requirePrimary(request) : requireBearer(request);
  if (!auth.ok) return auth.response;
  const id = (await params).id;
  const done = hard ? await hardDeleteTrail(id) : await softDeleteTrail(id);
  return done ? noContent() : notFound("Trail not found");
}
