/**
 * How a tag was made, in a few words: "rule: GRAVEL", "you", "backfill: named in the ride".
 * A plain module, not part of the "use client" BikePicker, so server components can call it.
 */
export function tagProvenance(tag: { assignedBy: string; reason: string | null }): string {
  if (tag.assignedBy === "manual") return "you";
  return tag.reason ? `${tag.assignedBy}: ${tag.reason}` : tag.assignedBy;
}
