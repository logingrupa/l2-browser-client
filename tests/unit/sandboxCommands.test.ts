import { describe, expect, it } from "vitest";
import type { GameWorldAdapter } from "../../src/world/GameWorldAdapter";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import type { SkillHitTimeOfCast, SkillHitTimeRead } from "../../src/world/sandboxSkillHitTime";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import type { WorldPosition } from "../../src/world/sourceFrame";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";

const createAdapter = (): GameWorldAdapter => new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation);
const servedHitTimes: SkillHitTimeOfCast = (skillId, level) => Promise.resolve(skillId === 3 && level === 1
  ? { status: "resolved", milliseconds: 1080 } : { status: "unresolved", reason: `skill-hit-time-unresolved:${skillId}:${level}` });
const createCastingAdapter = (): GameWorldAdapter => new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation, { walkSupported: false, skillHitTime: servedHitTimes });
const settleCasts = () => new Promise<void>(resolve => setTimeout(resolve, 0));

const planStartNpcPositions: readonly WorldPosition[] = [{ x: 1.4, y: 0, z: 0 }, { x: 2.8, y: 0, z: 0 }, { x: 1.4 * 3, y: 0, z: 0 }];

function recordEvents(adapter: GameWorldAdapter): WorldEvent[] {
  const receivedEvents: WorldEvent[] = [];
  adapter.subscribe(event => receivedEvents.push(event));
  return receivedEvents;
}

function spawnedEntities(events: readonly WorldEvent[]) {
  return events.flatMap(event => event.type === "spawn" ? [event.entity] : []);
}

describe("sandbox by-ID commands on NativeSliceAdapter", () => {
  it("spawns an NPC entity carrying its L2 NPC ID", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    expect(receivedEvents).toHaveLength(1);
    expect(receivedEvents[0]).toMatchObject({ type: "spawn", entity: { npcId: 12345, displayName: "npc:12345", kind: "monster", health: 100, maximumHealth: 100, animation: "idle" } });
    expect(adapter.getInitialState().some(entity => entity.npcId === 12345)).toBe(true);
    adapter.dispose();
  });

  it("names a spawned NPC by its served profile name and keeps the npc id label when the profile is unserved", () => {
    const servedNpcName = (npcId: number) => npcId === 21622 ? "Greater Musveren" : null;
    const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation, { walkSupported: false, servedNpcName });
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 21622 });
    adapter.dispatch({ type: "spawn-npc", npcId: 777 });
    expect(spawnedEntities(receivedEvents).map(entity => entity.displayName)).toEqual(["Greater Musveren", "npc:777"]);
    adapter.dispose();
  });

  it("carries each spawned and initial pawn's collision cylinder from the local cylinder and the spawn collision resolver", () => {
    const localCylinder = { radius: 9, height: 23 }, npcCylinder = { radius: 8, height: 21 };
    const spawnCollision = (entity: WorldEntity) => entity.npcId === 12345 ? npcCylinder : null;
    const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation, { walkSupported: false, collision: localCylinder, spawnCollision });
    expect(adapter.initialSpawnEvents().map(event => [event.entity.id, event.collision])).toEqual([["local-player", localCylinder]]);
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    adapter.dispatch({ type: "spawn-npc", npcId: 777 });
    expect(receivedEvents.map(event => event.type === "spawn" ? event.collision : "other")).toEqual([npcCylinder, null]);
    adapter.dispose();
  });

  it("gives each spawn of one NPC ID a new entity id", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const entities = spawnedEntities(receivedEvents);
    expect(entities.map(entity => entity.id)).toEqual(["npc-12345-1", "npc-12345-2"]);
    adapter.dispose();
  });

  it("ignores NPC IDs that are not safe non-negative integers", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    for (const npcId of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) adapter.dispatch({ type: "spawn-npc", npcId });
    expect(receivedEvents).toEqual([]);
    adapter.dispose();
  });

  it("handles commands in dispatch order", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 7 });
    adapter.dispatch({ type: "spawn-npc", npcId: 0 });
    adapter.dispatch({ type: "spawn-npc", npcId: 9 });
    expect(spawnedEntities(receivedEvents).map(entity => entity.npcId)).toEqual([7, 0, 9]);
    adapter.dispose();
  });

  it("equips an item by ID into the chest slot body-part:10, clears it with null, and confirms a request the slot already holds", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    const chestItemOfEvent = (event: WorldEvent | undefined) => event?.type === "update" ? event.entity.equipment?.["body-part:10"] : "not an update";
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: 22 });
    expect(receivedEvents).toHaveLength(1);
    expect(receivedEvents[0]).toMatchObject({ type: "update", entity: { id: "local-player", equipment: { "body-part:10": 22 } } });
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: 22 });
    expect(receivedEvents).toHaveLength(2);
    expect(receivedEvents[1]).toMatchObject({ type: "update", entity: { id: "local-player", equipment: { "body-part:10": 22 } } });
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: null });
    expect(receivedEvents).toHaveLength(3);
    expect(chestItemOfEvent(receivedEvents[2])).toBeUndefined();
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: null });
    expect(receivedEvents).toHaveLength(4);
    expect(chestItemOfEvent(receivedEvents[3])).toBeUndefined();
    expect(adapter.getInitialState().find(entity => entity.id === "local-player")?.equipment?.["body-part:10"]).toBeUndefined();
    adapter.dispose();
  });

  it("equips a named non-local entity and ignores unknown entities and invalid item IDs", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const npc = spawnedEntities(receivedEvents)[0]!;
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: 22, entityId: npc.id });
    expect(receivedEvents.at(-1)).toMatchObject({ type: "update", entity: { id: npc.id, npcId: 12345, equipment: { "body-part:10": 22 } } });
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: 22, entityId: "no-such-entity" });
    for (const itemId of [-1, .5, Number.NaN]) adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId });
    expect(receivedEvents).toHaveLength(2);
    adapter.dispose();
  });

  it("emits a skill-cast record with the L2 skill ID, level and served hit time and changes no health", async () => {
    const adapter = createCastingAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const target = spawnedEntities(receivedEvents)[0]!;
    const healthBefore = adapter.getInitialState().map(entity => [entity.id, entity.health]);
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId: target.id });
    await settleCasts();
    expect(receivedEvents.slice(1)).toEqual([{ type: "skill-cast", casterId: "local-player", skillId: 3, level: 1, hitTimeMilliseconds: 1080, targetId: target.id }]);
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    await settleCasts();
    expect(receivedEvents.at(-1)).toEqual({ type: "skill-cast", casterId: "local-player", skillId: 3, level: 1, hitTimeMilliseconds: 1080 });
    expect(adapter.getInitialState().map(entity => [entity.id, entity.health])).toEqual(healthBefore);
    adapter.dispose();
  });

  it("ignores casts with invalid IDs, a missing or dead target, or a dead caster, judged by bDead", async () => {
    const adapter = createCastingAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const target = spawnedEntities(receivedEvents)[0]!;
    adapter.dispatch({ type: "cast-skill", skillId: -1, level: 1, targetId: target.id });
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 0, targetId: target.id });
    adapter.dispatch({ type: "cast-skill", skillId: 3.5, level: 1 });
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId: "no-such-entity" });
    await settleCasts();
    expect(receivedEvents).toHaveLength(1);
    adapter.dispatch({ type: "die", entityId: target.id });
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId: target.id });
    adapter.dispatch({ type: "die", entityId: "local-player" });
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    await settleCasts();
    expect(receivedEvents.filter(event => event.type === "skill-cast")).toEqual([]);
    adapter.dispose();
  });

  it("casts at 0 HP with no die and again after revive", async () => {
    const adapter = createCastingAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const target = spawnedEntities(receivedEvents)[0]!;
    adapter.dispatch({ type: "set-health", entityId: target.id, health: 0 });
    adapter.dispatch({ type: "set-health", entityId: "local-player", health: 0 });
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId: target.id });
    await settleCasts();
    adapter.dispatch({ type: "die", entityId: target.id });
    adapter.dispatch({ type: "revive", entityId: target.id });
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1, targetId: target.id });
    await settleCasts();
    expect(receivedEvents.filter(event => event.type === "skill-cast").map(event => event.type === "skill-cast" ? event.targetId : null))
      .toEqual([target.id, target.id]);
    adapter.dispose();
  });

  it("rejects a cast whose hit time the source does not resolve, a cast with no source, and a cast whose source fails, by name", async () => {
    const castingAdapter = createCastingAdapter();
    const castingEvents = recordEvents(castingAdapter);
    castingAdapter.dispatch({ type: "cast-skill", skillId: 999999, level: 1 });
    const sourcelessAdapter = createAdapter();
    const sourcelessEvents = recordEvents(sourcelessAdapter);
    sourcelessAdapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    const failingAdapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation,
      { walkSupported: false, skillHitTime: () => Promise.reject(new Error("unreadable table")) });
    const failingEvents = recordEvents(failingAdapter);
    failingAdapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    await settleCasts();
    expect(castingEvents).toEqual([{ type: "command-rejected", commandType: "cast-skill", reason: "skill-hit-time-unresolved:999999:1" }]);
    expect(sourcelessEvents).toEqual([{ type: "command-rejected", commandType: "cast-skill", reason: "skill-hit-time-source-absent" }]);
    expect(failingEvents).toEqual([{ type: "command-rejected", commandType: "cast-skill", reason: "skill-hit-time-read-failed" }]);
    for (const adapter of [castingAdapter, sourcelessAdapter, failingAdapter]) adapter.dispose();
  });

  it("emits nothing for a cast whose hit time arrives after the adapter is disposed", async () => {
    let resolveHitTime: (read: SkillHitTimeRead) => void = () => undefined;
    const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation,
      { walkSupported: false, skillHitTime: () => new Promise(resolve => { resolveHitTime = resolve; }) });
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    adapter.dispose();
    resolveHitTime({ status: "resolved", milliseconds: 1080 });
    await settleCasts();
    expect(receivedEvents).toEqual([]);
  });
});

describe("spawn-character on NativeSliceAdapter", () => {
  it("spawns a remote-player entity that carries only its chargrp template index and the sandbox defaults", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 7 });
    expect(receivedEvents).toHaveLength(1);
    const character = spawnedEntities(receivedEvents)[0]!;
    expect(character).toMatchObject({ id: "character-7-1", kind: "remote-player", displayName: "character:7", characterTemplateIndex: 7,
      health: 100, maximumHealth: 100, animation: "idle" });
    for (const derivedField of ["appearanceId", "npcId", "equipment", "locomotion", "requestedClip"]) expect(character).not.toHaveProperty(derivedField);
    expect(adapter.getInitialState().find(entity => entity.id === "character-7-1")).toMatchObject({ characterTemplateIndex: 7 });
    adapter.dispose();
  });

  it("gives two spawns of one index two separate entities", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 7 });
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 7 });
    expect(spawnedEntities(receivedEvents).map(entity => entity.id)).toEqual(["character-7-1", "character-7-2"]);
    expect(adapter.getInitialState().filter(entity => entity.characterTemplateIndex === 7)).toHaveLength(2);
    adapter.dispose();
  });

  it("accepts index 0 and Number.MAX_SAFE_INTEGER and writes them as plain decimal integers", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 0 });
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: Number.MAX_SAFE_INTEGER });
    expect(spawnedEntities(receivedEvents).map(entity => [entity.id, entity.displayName, entity.characterTemplateIndex])).toEqual([
      ["character-0-1", "character:0", 0],
      ["character-9007199254740991-2", "character:9007199254740991", Number.MAX_SAFE_INTEGER],
    ]);
    adapter.dispose();
  });

  it("refuses indexes that are not safe non-negative integers without rounding or advancing any counter", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    for (const characterTemplateIndex of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      adapter.dispatch({ type: "spawn-character", characterTemplateIndex });
    }
    expect(receivedEvents).toEqual([]);
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 3 });
    adapter.dispatch({ type: "spawn-npc", npcId: 5 });
    expect(spawnedEntities(receivedEvents).map(entity => entity.id)).toEqual(["character-3-1", "npc-5-1"]);
    expect(spawnedEntities(receivedEvents).map(entity => entity.position)).toEqual(planStartNpcPositions.slice(0, 2));
    adapter.dispose();
  });

  it("keeps the plan-start positions when only NPCs are spawned", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    for (const npcId of [1, 2, 3]) adapter.dispatch({ type: "spawn-npc", npcId });
    expect(spawnedEntities(receivedEvents).map(entity => entity.position)).toEqual(planStartNpcPositions);
    adapter.dispose();
  });

  it("places an NPC and a character spawned back to back at different positions", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 7 });
    const [npc, character] = spawnedEntities(receivedEvents);
    expect(character!.position).not.toEqual(npc!.position);
    adapter.dispose();
  });

  it("emits mixed spawns in dispatch order with a sequence per kind starting at 1", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 7 });
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 3 });
    adapter.dispatch({ type: "spawn-npc", npcId: 0 });
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 3 });
    expect(spawnedEntities(receivedEvents).map(entity => entity.id)).toEqual(["npc-7-1", "character-3-1", "npc-0-2", "character-3-2"]);
    adapter.dispose();
  });

  it("emits nothing after dispose", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispose();
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 7 });
    expect(receivedEvents).toEqual([]);
  });
});

describe("play-clip on NativeSliceAdapter", () => {
  function updatedEntities(events: readonly WorldEvent[]) {
    return events.flatMap(event => event.type === "update" ? [event.entity] : []);
  }

  function localPlayer(adapter: GameWorldAdapter): WorldEntity {
    return adapter.getInitialState().find(entity => entity.id === "local-player")!;
  }

  it("emits one update carrying the exact clip name and request sequence and changes no gameplay state", () => {
    const adapter = createAdapter();
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: 22 });
    const playerBefore = localPlayer(adapter);
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "play-clip", entityId: "local-player", clipName: "Wait" });
    expect(receivedEvents).toHaveLength(1);
    const [updated] = updatedEntities(receivedEvents);
    expect(updated!.requestedClip).toEqual({ clipName: "Wait", requestSequence: 1 });
    const { requestedClip: _requestedClip, ...gameplayState } = updated!;
    expect(gameplayState).toEqual(playerBefore);
    adapter.dispose();
  });

  it("keeps two identical requests as two sequenced requests and sequences each entity on its own", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    const npc = spawnedEntities(receivedEvents)[0]!;
    adapter.dispatch({ type: "play-clip", entityId: "local-player", clipName: "Wait" });
    adapter.dispatch({ type: "play-clip", entityId: "local-player", clipName: "Wait" });
    adapter.dispatch({ type: "play-clip", entityId: npc.id, clipName: "Wait" });
    expect(updatedEntities(receivedEvents).map(entity => [entity.id, entity.requestedClip])).toEqual([
      ["local-player", { clipName: "Wait", requestSequence: 1 }],
      ["local-player", { clipName: "Wait", requestSequence: 2 }],
      [npc.id, { clipName: "Wait", requestSequence: 1 }],
    ]);
    adapter.dispose();
  });

  it("keeps clip names as exact UTF-16 strings with no trimming, case folding or normalisation", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    const clipNames = ["Wait", "wait", " Wait ", "Café", "Café"];
    for (const clipName of clipNames) adapter.dispatch({ type: "play-clip", entityId: "local-player", clipName });
    expect(updatedEntities(receivedEvents).map(entity => entity.requestedClip?.clipName)).toEqual(clipNames);
    adapter.dispose();
  });

  it("accepts a 128-code-unit name and refuses an empty name, a 129-code-unit name and an unknown entity", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "play-clip", entityId: "local-player", clipName: "" });
    adapter.dispatch({ type: "play-clip", entityId: "local-player", clipName: "a".repeat(129) });
    adapter.dispatch({ type: "play-clip", entityId: "no-such-entity", clipName: "Wait" });
    expect(receivedEvents).toEqual([]);
    adapter.dispatch({ type: "play-clip", entityId: "local-player", clipName: "a".repeat(128) });
    expect(updatedEntities(receivedEvents).map(entity => entity.requestedClip)).toEqual([{ clipName: "a".repeat(128), requestSequence: 1 }]);
    adapter.dispose();
  });

  it("emits nothing after dispose", () => {
    const adapter = createAdapter();
    const receivedEvents = recordEvents(adapter);
    adapter.dispose();
    adapter.dispatch({ type: "play-clip", entityId: "local-player", clipName: "Wait" });
    expect(receivedEvents).toEqual([]);
  });

  it("keeps a moving local player moving: play-clip sends no stop", () => {
    const adapter = createAdapter();
    adapter.dispatch({ type: "move-local", position: { x: 0, y: 0, z: 20 } });
    const receivedEvents = recordEvents(adapter);
    adapter.dispatch({ type: "play-clip", entityId: "local-player", clipName: "Wait" });
    expect(receivedEvents.map(event => event.type)).toEqual(["update"]);
    adapter.dispose();
  });

  it("leaves requestedClip absent on every entity that never received play-clip", () => {
    const adapter = createAdapter();
    adapter.dispatch({ type: "spawn-npc", npcId: 12345 });
    adapter.dispatch({ type: "spawn-character", characterTemplateIndex: 7 });
    adapter.dispatch({ type: "play-clip", entityId: "local-player", clipName: "Wait" });
    for (const entity of adapter.getInitialState().filter(entity => entity.id !== "local-player")) expect(entity).not.toHaveProperty("requestedClip");
    adapter.dispose();
  });
});
