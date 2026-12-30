import { describe, expect, it } from "vitest";
import { ACIS_HUMAN_FIGHTER_SPEED, itemStatSpeedUnmodelledGap, NativeSliceAdapter, nativeSliceSpeedProfile } from "../../src/world/NativeSliceAdapter";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { committedMoveTypes } from "../fixtures/movement/pawnWorldFixtures";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";

const origin = { x: 0, y: 0, z: 0 };
const servedSpeedRates = { attackSpeedRate: Math.fround(1.21), moveMultiplier: Math.fround(1.1) };

function sandboxAdapter(playerClass = "LineageWarrior.MFighter"): NativeSliceAdapter {
  return new NativeSliceAdapter(origin, servedCharacterZeroPresentation, { walkSupported: true, speed: nativeSliceSpeedProfile(playerClass, 100),
    collision: { radius: 9, height: 23 }, moveTypes: committedMoveTypes });
}

function localPlayerOf(adapter: NativeSliceAdapter): WorldEntity {
  return adapter.getInitialState().find(entity => entity.id === "local-player")!;
}

function recordedEvents(adapter: NativeSliceAdapter): WorldEvent[] {
  const events: WorldEvent[] = [];
  adapter.subscribe(event => events.push(event));
  return events;
}

function updatedEntities(events: readonly WorldEvent[]): WorldEntity[] {
  return events.flatMap(event => event.type === "update" ? [event.entity] : []);
}

describe("served attack speed rate and move multiplier (AR-1 q2, q5)", () => {
  it("records the aCis human fighter pair as float32 values with the formulas and file hashes they come from", () => {
    expect(ACIS_HUMAN_FIGHTER_SPEED).toMatchObject(servedSpeedRates);
    expect(ACIS_HUMAN_FIGHTER_SPEED.source).toContain("getMovementSpeedMultiplier and getAttackSpeedMultiplier");
    expect(ACIS_HUMAN_FIGHTER_SPEED.source).toContain("DEX_BONUS[dex]");
    expect(ACIS_HUMAN_FIGHTER_SPEED.source).toContain("CreatureStatus.java lines 784-801, sha256 0dd90961f1822528");
    expect(nativeSliceSpeedProfile("LineageWarrior.FFighter", 100)).toMatchObject(servedSpeedRates);
  });

  it("serves the pair on the unequipped local player in the initial state and its spawn event", () => {
    const adapter = sandboxAdapter();
    expect(localPlayerOf(adapter)).toMatchObject(servedSpeedRates);
    expect(adapter.initialSpawnEvents()[0]!.entity).toMatchObject(servedSpeedRates);
  });

  it("carries the current pair on every later local player update, as each UserInfo rewrites both", () => {
    const adapter = sandboxAdapter(), events = recordedEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 20001 });
    const gremlin = adapter.getInitialState().find(entity => entity.npcId === 20001)!;
    adapter.dispatch({ type: "set-locomotion", mode: "walk" });
    adapter.dispatch({ type: "attack", targetId: gremlin.id, flags: 0, soulshot: false });
    adapter.dispatch({ type: "set-health", entityId: "local-player", health: 50 });
    const updates = updatedEntities(events);
    expect(updates).toHaveLength(3);
    for (const update of updates) expect(update).toMatchObject(servedSpeedRates);
  });

  it("keeps both while an item is equipped and names item-stat-speed-unmodelled until the last item is removed", () => {
    const adapter = sandboxAdapter(), events = recordedEvents(adapter);
    expect(adapter.localPlayerSpeedRateGaps).toEqual([]);
    adapter.dispatch({ type: "equip-item", slot: "body-part:7", itemId: 7826 });
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: 1101 });
    expect(adapter.localPlayerSpeedRateGaps).toEqual([itemStatSpeedUnmodelledGap]);
    adapter.dispatch({ type: "equip-item", slot: "body-part:7", itemId: null });
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: null });
    const updates = updatedEntities(events);
    for (const update of updates) expect(update).toMatchObject(servedSpeedRates);
    expect(updates[3]).toMatchObject({ equipment: {} });
    expect(adapter.localPlayerSpeedRateGaps).toEqual([]);
    expect(sandboxAdapter("LineageWarrior.MMagic").localPlayerSpeedRateGaps).toEqual([]);
  });

  it("sends the served move multiplier as nonAttackSpeedRate in every move record, equipped or not", () => {
    const adapter = sandboxAdapter(), events = recordedEvents(adapter);
    adapter.dispatch({ type: "move-local", position: { x: 0, y: 0, z: 10 } });
    adapter.dispatch({ type: "equip-item", slot: "body-part:7", itemId: 7826 });
    adapter.dispatch({ type: "move-local", position: { x: 0, y: 0, z: 10 } });
    const moveSpeeds = events.flatMap(event => event.type === "move" ? [event.speeds] : []);
    expect(moveSpeeds).toEqual([{ walk: 80, run: 115, swimWalk: 50, swimRun: 50, nonAttackSpeedRate: servedSpeedRates.moveMultiplier },
      { walk: 80, run: 115, swimWalk: 50, swimRun: 50, nonAttackSpeedRate: servedSpeedRates.moveMultiplier }]);
  });

  it("serves neither for a class without a sourced server speed, for a spawned character or for a spawned NPC", () => {
    expect(localPlayerOf(sandboxAdapter("LineageWarrior.MMagic"))).not.toHaveProperty("attackSpeedRate");
    expect(localPlayerOf(sandboxAdapter("LineageWarrior.MMagic"))).not.toHaveProperty("moveMultiplier");
    const adapter = sandboxAdapter(), events = recordedEvents(adapter);
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 0 });
    adapter.dispatch({ type: "spawn-npc", npcId: 20432 });
    const spawned = events.flatMap(event => event.type === "spawn" ? [event.entity] : []);
    expect(spawned).toHaveLength(2);
    for (const entity of spawned) {
      expect(entity).not.toHaveProperty("attackSpeedRate");
      expect(entity).not.toHaveProperty("moveMultiplier");
    }
  });
});
