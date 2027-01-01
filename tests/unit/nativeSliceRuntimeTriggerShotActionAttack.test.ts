import { describe, expect, it, vi } from "vitest";
import type { SkillCastWiringContext } from "../../src/runtime/skillCastWiring";
import { baseRuntimeSettings, runtimeBoundaryMocks, useNativeSliceRuntimeHarness } from "../support/nativeSliceRuntimeHarness";

const capturedSkillCastWiring = vi.hoisted(() => ({ context: null as SkillCastWiringContext | null }));

vi.mock("../../src/runtime/skillCastWiring", async importOriginal => {
  const actual = await importOriginal<typeof import("../../src/runtime/skillCastWiring")>();
  return { ...actual, wireSkillCast: (context: SkillCastWiringContext) => { capturedSkillCastWiring.context = context; return actual.wireSkillCast(context); } };
});

describe("native slice runtime TriggerShot Action_Attack", () => {
  const { stops, startRuntime } = useNativeSliceRuntimeHarness();

  it("hands an agent TriggerShot Action_Attack to the spawned actor combat sounds, which record the critical and damage sounds on the primary target", async () => {
    stops.push(await startRuntime(baseRuntimeSettings, new AbortController().signal));
    const diagnostics = window.__nativeSlice!;
    diagnostics.dispatch({ type: "spawn-npc", npcId: 20001 });
    const gremlin = runtimeBoundaryMocks.uis.at(-1)!.adapter.getInitialState().find(entity => entity.kind !== "local-player")!;
    capturedSkillCastWiring.context!.triggerShotActionAttack({ type: "skill-cast", casterId: "local-player", skillId: 1184, level: 1, hitTimeMilliseconds: 3100,
      magicSkillUseFirstShortList: [0], targetId: gremlin.id });
    const triggerShotRecords = diagnostics.snapshot().nativeAudio?.combat?.recent.filter(record => record.notify === "TriggerShot") ?? [];
    expect(triggerShotRecords.map(record => [record.role, record.pawnId, record.attackerId])).toEqual([
      ["critical", gremlin.id, "local-player"], ["damage", gremlin.id, "local-player"]]);
  });
});
