import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hardDeleteBike } from "@/lib/garage/repo";
import { hardDeleteGoal } from "@/lib/lifting/repo";
import { hardDeleteBatch, hardDeleteEntry as hardDeleteMacroEntry, hardDeleteFood, hardDeleteTargetProfile } from "@/lib/macros/repo";
import { MCP_READ_SCOPES, MCP_WRITE_SCOPES, type McpScope } from "@/lib/mcp/oauth";
import { hardDeleteItem } from "@/lib/shopping/repo";
import { hardDeleteEntry as hardDeleteWeightEntry } from "@/lib/weight/repo";
import { mcpTestKit } from "./test-kit";

/**
 * Every MCP write tool (`docs/mcp-writes-spec.md`), against the real database: what each one may
 * change, under which scope, and that it changes it through the module's own write path.
 *
 * Every row this file makes is dated 1972 or named `test-mcp-writes …`, and is HARD-deleted in
 * `afterAll` through the module's own repo, so no test row outlives the run. Nothing here touches a
 * real ride, session or watch day: those tools are exercised on ids that match nothing, and the
 * happy paths that need a real ride (tagging, cutting) are left to the glue's own tests.
 */
const { connect, call, tool, cleanup } = mcpTestKit("test-mcp-writes");

type Listed = {
  name: string;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint: boolean };
  inputSchema: { properties?: Record<string, unknown>; additionalProperties?: unknown };
};

/** Each write tool, its scope, and a call that is refused before any write (for the scope checks). */
const WRITES: { name: string; scope: McpScope; args: Record<string, unknown> }[] = [
  { name: "weight_save", scope: "weight:write", args: { measuredOn: "1972-04-01", weight: 180 } },
  { name: "shopping_save", scope: "shopping:write", args: { category: "test-mcp-writes", text: "scope probe" } },
  { name: "rides_save", scope: "rides:write", args: { id: randomUUID(), note: "x" } },
  { name: "garage_bike_save", scope: "garage:write", args: { id: randomUUID(), note: "x" } },
  { name: "garage_tag", scope: "garage:write", args: { activityId: randomUUID(), bikeId: null } },
  { name: "garage_apply_rules", scope: "garage:write", args: {} },
  { name: "trails_save", scope: "trails:write", args: { id: randomUUID(), note: "x" } },
  { name: "lifting_session_save", scope: "lifting:write", args: { id: randomUUID(), focus: "push" } },
  { name: "lifting_goal_set", scope: "lifting:write", args: { statement: "x", effectiveFrom: "1972-01-01" } },
  { name: "lifting_pull", scope: "lifting:write", args: {} },
  { name: "vitals_reprocess", scope: "vitals:write", args: { date: "1972-04-01" } },
  { name: "macros_log", scope: "macros:write", args: { entries: [{ consumedOn: "1972-04-01", quantityGrams: 1, confidence: "estimated" }] } },
  { name: "macros_entry_save", scope: "macros:write", args: { id: randomUUID(), note: "x" } },
  { name: "macros_food_save", scope: "macros:write", args: { id: randomUUID(), brand: "x" } },
  { name: "macros_batch_save", scope: "macros:write", args: { id: randomUUID(), note: "x" } },
  { name: "macros_target_add", scope: "macros:write", args: { effectiveFrom: "1972-01-01", calories: 1 } },
  { name: "macros_usda_resolve", scope: "macros:write", args: { fdcId: 1 } },
  { name: "remove", scope: "weight:write", args: { kind: "weight_entry", id: randomUUID() } },
];

/** Rows made here, hard-deleted at the end through each module's repo. */
const made: { kind: string; id: string }[] = [];
const keep = (kind: string, id: string) => made.push({ kind, id });
const HARD: Record<string, (id: string) => Promise<unknown>> = {
  weight: hardDeleteWeightEntry,
  shopping: hardDeleteItem,
  bike: hardDeleteBike,
  goal: hardDeleteGoal,
  entry: hardDeleteMacroEntry,
  food: hardDeleteFood,
  batch: hardDeleteBatch,
  target: hardDeleteTargetProfile,
};

let full: string;
let listed: Listed[];

beforeAll(async () => {
  full = (await connect()).access_token;
  listed = (await call(full, "tools/list")).body?.result?.tools as Listed[];
});

afterAll(async () => {
  for (const { kind, id } of made.reverse()) await HARD[kind](id);
  await cleanup();
});

const ok = async (name: string, args: Record<string, unknown>) => {
  const answer = await tool(full, name, args);
  expect(answer.isError, `${name}: ${answer.text.slice(0, 300)}`).toBe(false);
  return JSON.parse(answer.text);
};
const refused = async (name: string, args: Record<string, unknown>, bearer = full) => {
  const answer = await tool(bearer, name, args);
  expect(answer.isError, `${name} ${JSON.stringify(args)}`).toBe(true);
  return answer.text;
};

describe("the write tools as listed", () => {
  it("are exactly these, none read-only, each refusing fields it doesn't know", () => {
    const writes = listed.filter((t) => !t.annotations.readOnlyHint);
    expect(writes.map((t) => t.name).sort()).toEqual(WRITES.map((t) => t.name).sort());
    for (const t of writes) expect(t.inputSchema.additionalProperties, t.name).toBe(false);
  });

  it("only remove is destructive, and only the Hevy and USDA tools reach outside", () => {
    const writes = listed.filter((t) => !t.annotations.readOnlyHint);
    expect(writes.filter((t) => t.annotations.destructiveHint).map((t) => t.name)).toEqual(["remove"]);
    expect(writes.filter((t) => t.annotations.openWorldHint).map((t) => t.name).sort()).toEqual(["lifting_pull", "macros_usda_resolve"]);
  });

  it("publish no long date or id pattern", () => {
    // Dates and ids use the read tools' light refinements; a 200-character regex per field would bloat
    // every conversation.
    const long: string[] = [];
    for (const t of listed.filter((l) => !l.annotations.readOnlyHint)) {
      for (const m of JSON.stringify(t.inputSchema).matchAll(/"pattern":"((?:[^"\\]|\\.)*)"/g)) {
        if (m[1].length > 100) long.push(t.name);
      }
    }
    expect(long).toEqual([]);
  });
});

describe("scopes", () => {
  it("a read-only grant can't run any write tool, and is told to reconnect", async () => {
    const { access_token } = await connect([...MCP_READ_SCOPES]);
    for (const spec of WRITES) {
      const text = await refused(spec.name, spec.args, access_token);
      expect(text, spec.name).toContain(`not granted the ${spec.scope} scope`);
      expect(text).toContain("Reconnect");
    }
  });

  it("each write scope opens its own module's tools and no other's", async () => {
    for (const scope of MCP_WRITE_SCOPES) {
      const { access_token } = await connect([scope]);
      for (const spec of WRITES.filter((w) => w.scope !== scope && w.name !== "remove")) {
        expect((await tool(access_token, spec.name, spec.args)).text, `${scope} → ${spec.name}`).toContain("not granted");
      }
    }
  }, 60_000);

  it("remove checks the scope of the kind it removes", async () => {
    const { access_token } = await connect(["shopping:write"]);
    expect(await refused("remove", { kind: "weight_entry", id: randomUUID() }, access_token)).toContain("weight:write");
    expect(await refused("remove", { kind: "shopping_item", id: randomUUID() }, access_token)).toContain("Not found");
  });
});

describe("weight and shopping: add, change, remove", () => {
  it("weight_save adds (an upsert by date), changes, and remove hides it", async () => {
    const added = await ok("weight_save", { measuredOn: "1972-04-01", weight: 181.4, note: "test-mcp-writes" });
    keep("weight", added.id);
    expect(added).toMatchObject({ measuredOn: "1972-04-01", weight: 181.4 });
    const again = await ok("weight_save", { measuredOn: "1972-04-01", weight: 181.0 });
    expect(again.id).toBe(added.id); // same day, same entry
    expect(await ok("weight_save", { id: added.id, note: null })).toMatchObject({ weight: 181.0, note: null });
    const other = await ok("weight_save", { measuredOn: "1972-04-02", weight: 182 });
    keep("weight", other.id);
    expect(await refused("weight_save", { id: other.id, measuredOn: "1972-04-01" })).toContain("already has a weigh-in");
    expect((await ok("weight_save", { id: other.id, measuredOn: "1972-04-04" })).measuredOn).toBe("1972-04-04");
    expect(await ok("remove", { kind: "weight_entry", id: added.id })).toEqual({ removed: true });
    expect(await refused("weight_entries", { date: "1972-04-01" })).toContain("Not found");
  });

  it("shopping_save adds, checks off and puts back an item", async () => {
    const item = await ok("shopping_save", { category: "test-mcp-writes", text: "oat milk" });
    keep("shopping", item.id);
    expect(item.status).toBe("needed");
    expect((await ok("shopping_save", { id: item.id, status: "bought" })).status).toBe("bought");
    expect((await ok("shopping_save", { id: item.id, status: "needed", text: "oat milk, 2" })).text).toBe("oat milk, 2");
    expect(await ok("remove", { kind: "shopping_item", id: item.id })).toEqual({ removed: true });
  });
});

describe("refusals carry the reason, as the route's 400 does", () => {
  it("schema.parse: a missing field on add, a bad value, an empty change", async () => {
    expect(await refused("weight_save", { measuredOn: "1972-04-02" })).toContain("weight");
    expect(await refused("weight_save", { measuredOn: "1972-04-02", weight: -3 })).toContain("weight");
    expect(await refused("shopping_save", { category: "test-mcp-writes", text: "x", status: "bought" })).toContain("Not saved");
    expect(await refused("weight_save", { id: randomUUID() })).toContain("Nothing to change");
  });

  it("an unknown field is refused, never dropped: measured numbers can't be written", async () => {
    await refused("rides_save", { id: randomUUID(), avgPowerWatts: 250 });
    await refused("lifting_session_save", { id: randomUUID(), tonnageKg: 1 });
    await refused("weight_save", { measuredOn: "1972-04-02", weight: 180, kg: 81 });
  });

  it("an id that matches nothing is 'not found'", async () => {
    for (const spec of WRITES.filter((w) => "id" in w.args && w.name !== "remove")) {
      expect(await refused(spec.name, spec.args), spec.name).toContain("Not found");
    }
    expect(await refused("garage_tag", { activityId: randomUUID(), bikeId: randomUUID() })).toContain("no ride has that id");
    expect(await refused("vitals_reprocess", { date: "1972-04-01" })).toContain("Not found");
    expect(await refused("remove", { kind: "vitals_day", id: "1972-04-01" })).toContain("Not found");
  });

  it("remove refuses an id of the wrong form for its kind", async () => {
    expect(await refused("remove", { kind: "vitals_day", id: randomUUID() })).toContain("YYYY-MM-DD");
    expect(await refused("remove", { kind: "ride", id: "1972-04-01" })).toContain("not an id");
    await refused("remove", { kind: "bike", id: randomUUID() });
  });
});

describe("garage and lifting", () => {
  it("garage_bike_save adds a bike and changes its kind; a clashing profile is refused with the reason", async () => {
    const bike = await ok("garage_bike_save", { brand: "Test", model: "test-mcp-writes", modelYear: 1972, profiles: ["test-mcp-writes"] });
    keep("bike", bike.id);
    expect(bike).toMatchObject({ name: "test-mcp-writes", kind: null });
    expect((await ok("garage_bike_save", { id: bike.id, kind: "bmx" })).kind).toBe("bmx");
    const clash = await refused("garage_bike_save", { brand: "Test", model: "test-mcp-writes 2", modelYear: 1972, profiles: ["test-mcp-writes"] });
    expect(clash).toContain("Not saved");
  });

  it("lifting_goal_set dates a goal", async () => {
    const goal = await ok("lifting_goal_set", { statement: "test-mcp-writes", effectiveFrom: "1972-01-01" });
    keep("goal", goal.id);
    expect(goal).toMatchObject({ statement: "test-mcp-writes", effectiveFrom: "1972-01-01" });
  });
});

describe("macros", () => {
  it("macros_log logs several entries at once, macros_entry_save corrects one, remove hides it", async () => {
    const entries = await ok("macros_log", {
      entries: [
        { consumedOn: "1972-04-01", name: "test-mcp-writes a", quantityGrams: 100, confidence: "estimated", calories: 200, proteinContent: 20, fatContent: 5, carbohydrateContent: 10, note: "test" },
        { consumedOn: "1972-04-01", name: "test-mcp-writes b", quantityGrams: 50, confidence: "measured", calories: 80, proteinContent: 1, fatContent: 0, carbohydrateContent: 20 },
      ],
    });
    for (const e of entries) keep("entry", e.id);
    expect(entries).toHaveLength(2);
    const day = await ok("macros_day", { date: "1972-04-01" });
    expect(day.totals.calories).toBe(280);
    expect((await ok("macros_entry_save", { id: entries[0].id, calories: 220 })).calories).toBe(220);
    expect(await ok("remove", { kind: "macros_entry", id: entries[1].id })).toEqual({ removed: true });
    expect((await ok("macros_day", { date: "1972-04-01" })).totals.calories).toBe(220);
  });

  it("macros_log is all or nothing: one bad entry writes none", async () => {
    await refused("macros_log", {
      entries: [
        { consumedOn: "1972-04-03", quantityGrams: 10, confidence: "estimated", calories: 1 },
        { consumedOn: "1972-04-03", quantityGrams: 10, confidence: "estimated", foodId: randomUUID(), batchId: randomUUID() },
      ],
    });
    expect((await ok("macros_day", { date: "1972-04-03" })).estimation.entryCount).toBe(0);
  });

  it("macros_food_save adds a food per 100 g and changes it; a non-usda food needs a category", async () => {
    const food = await ok("macros_food_save", { name: "test-mcp-writes food", source: "estimated", category: "other", calories: 100, proteinContent: 10 });
    keep("food", food.id);
    expect((await ok("macros_food_save", { id: food.id, brand: "test-mcp-writes" })).brand).toBe("test-mcp-writes");
    expect(await refused("macros_food_save", { name: "test-mcp-writes x", source: "estimated" })).toContain("category");
    expect(await refused("macros_food_save", { name: "test-mcp-writes x", source: "other", category: "other" })).toContain("source");
  });

  it("macros_batch_save starts a batch, finishes it, and logging against a finished batch is refused", async () => {
    const batch = await ok("macros_batch_save", { name: "test-mcp-writes batch", madeOn: "1972-04-01", calories: 150, proteinContent: 25, fatContent: 5, carbohydrateContent: 2 });
    keep("batch", batch.id);
    expect(batch).toMatchObject({ status: "active", activeNameMatches: expect.any(Array) });
    expect((await ok("macros_batch_save", { id: batch.id, finishedOn: "1972-04-02" })).status).toBe("finished");
    const finished = await refused("macros_log", { entries: [{ consumedOn: "1972-04-05", batchId: batch.id, quantityGrams: 100, confidence: "measured" }] });
    expect(finished).toContain("Not saved");
    expect(await refused("macros_batch_save", { name: "test-mcp-writes x", madeOn: "1972-04-01", calories: 1 })).toContain("requires");
  });

  it("macros_target_add dates a target profile", async () => {
    const target = await ok("macros_target_add", { effectiveFrom: "1972-01-01", calories: 2000, proteinContent: 150, fatContent: 60, carbohydrateContent: 200 });
    keep("target", target.id);
    expect(target).toMatchObject({ effectiveFrom: "1972-01-01", calories: 2000 });
  });
});
