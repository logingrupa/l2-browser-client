import { baseRuntimeSettings, runtimeBoundaryMocks, useNativeSliceRuntimeHarness } from "../support/nativeSliceRuntimeHarness";
import { describe, expect, it } from "vitest";
import { ACIS_HUMAN_FIGHTER_SPEED } from "../../src/world/nativeSliceSpeedProfile";

describe("native slice runtime attack records and served speed rates", () => {
  const { stops, startRuntime } = useNativeSliceRuntimeHarness();

  it("lists each adapter attack record on the diagnostics snapshot and none for a rejected attack", async () => {
    stops.push(await startRuntime(baseRuntimeSettings, new AbortController().signal));
    const diagnostics = window.__nativeSlice!;
    diagnostics.dispatch({ type: "spawn-npc", npcId: 20001 });
    const gremlin = runtimeBoundaryMocks.uis.at(-1)!.adapter.getInitialState().find(entity => entity.kind !== "local-player")!;
    expect(diagnostics.snapshot().attackRecords).toEqual([]);
    diagnostics.dispatch({ type: "attack", targetId: gremlin.id, flags: 0, soulshot: false });
    diagnostics.dispatch({ type: "attack", targetId: "no-such-entity", flags: 0, soulshot: false });
    diagnostics.dispatch({ type: "attack", targetId: gremlin.id, flags: 255, soulshot: true });
    expect(diagnostics.snapshot().attackRecords).toEqual([
      { type: "attack", attackerId: "local-player", targetId: gremlin.id, flags: 0, soulshot: false },
      { type: "attack", attackerId: "local-player", targetId: gremlin.id, flags: 255, soulshot: true }]);
  });

  it("hands the local player's served attackSpeedRate to its melee attack and keeps it while an item is equipped", async () => {
    stops.push(await startRuntime(baseRuntimeSettings, new AbortController().signal));
    const diagnostics = window.__nativeSlice!;
    const localPlayer = runtimeBoundaryMocks.uis.at(-1)!.adapter.getInitialState().find(entity => entity.kind === "local-player")!;
    expect(localPlayer.attackSpeedRate).toBe(Math.fround(1.21));
    expect(diagnostics.snapshot().meleeAttack?.attackSpeedRate).toBe(Math.fround(1.21));
    diagnostics.dispatch({ type: "equip-item", slot: "body-part:7", itemId: 7826 });
    expect(diagnostics.snapshot().meleeAttack?.attackSpeedRate).toBe(Math.fround(1.21));
  });

  it("hands the local player's served castSpeedRate to its skill cast animation and keeps it while an item is equipped", async () => {
    stops.push(await startRuntime(baseRuntimeSettings, new AbortController().signal));
    const diagnostics = window.__nativeSlice!;
    const localPlayer = runtimeBoundaryMocks.uis.at(-1)!.adapter.getInitialState().find(entity => entity.kind === "local-player")!;
    expect(localPlayer.castSpeedRate).toBe(ACIS_HUMAN_FIGHTER_SPEED.castSpeedRate);
    expect(diagnostics.snapshot().skillCast?.animation.castSpeedRate).toBe(ACIS_HUMAN_FIGHTER_SPEED.castSpeedRate);
    diagnostics.dispatch({ type: "equip-item", slot: "body-part:7", itemId: 7826 });
    expect(diagnostics.snapshot().skillCast?.animation.castSpeedRate).toBe(ACIS_HUMAN_FIGHTER_SPEED.castSpeedRate);
  });
});
