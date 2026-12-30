import { describe, expect, it, vi } from "vitest";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import { reportedHeadingNotIntegerReason, reportedPositionNotFiniteReason } from "../../src/world/sandboxCommands";
import type { WorldEvent } from "../../src/world/worldTypes";
import { committedMoveTypes, sourcedHumanFighterSpeed as speed } from "../fixtures/movement/pawnWorldFixtures";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";

const origin = { x: 2, y: 3, z: 4 };
const collision = { radius: 9, height: 23 };
const moveTypes = committedMoveTypes;
function player(adapter: NativeSliceAdapter) { return adapter.getInitialState().find(entity => entity.id === "local-player")!; }
function movingAdapter() { return new NativeSliceAdapter(origin, servedCharacterZeroPresentation, { walkSupported: true, speed, collision, moveTypes }); }
function recorded(adapter: NativeSliceAdapter) { const events: WorldEvent[] = []; adapter.subscribe(event => events.push(event)); return events; }
function spawnedTarget(adapter: NativeSliceAdapter) {
  adapter.dispatch({ type: "spawn-npc", npcId: 21622 });
  return adapter.getInitialState().find(entity => entity.npcId === 21622)!;
}

describe("native slice adapter boundary", () => {
  it("starts with only the local player and places a spawned target one actor spacing along world +x", () => {
    const adapter = movingAdapter();
    expect(adapter.getInitialState().map(entity => entity.id)).toEqual(["local-player"]);
    expect(adapter.initialSpawnEvents().map(event => event.entity.id)).toEqual(["local-player"]);
    expect(spawnedTarget(adapter)).toMatchObject({ id: "npc-21622-1", kind: "monster", position: { x: origin.x + 1.4, y: origin.y, z: origin.z } });
    adapter.dispose();
  });

  it("answers move-local with one move record in source units and moves no entity itself", () => {
    const vector = new Vector3(2, 3, 4), adapter = new NativeSliceAdapter(vector, servedCharacterZeroPresentation, { walkSupported: false, speed, collision, moveTypes });
    expect(player(adapter)).toMatchObject({ position: origin, ...servedCharacterZeroPresentation });
    expect(player(adapter)).not.toHaveProperty("equipment");
    vector.x = 999;
    const snapshot = player(adapter); Reflect.set(snapshot.position, "x", 123);
    expect(player(adapter).position).toEqual(origin);
    const events = recorded(adapter);
    adapter.dispatch({ type: "move-local", position: new Vector3(2.7, 900, 4) });
    expect(events).toEqual([{ type: "move", entityId: "local-player", origin: { x: 200, y: 400, z: 300 }, destination: { x: 270, y: 400, z: 90000 },
      moveType: moveTypes.run, speeds: { walk: 80, run: 115, swimWalk: 50, swimRun: 50, nonAttackSpeedRate: Math.fround(1.1) }, collision }]);
    expect(player(adapter)).toMatchObject({ position: origin, animation: "idle" });
    adapter.dispose();
  });

  it("increments action sequences for repeated local attacks and stops the local move facing the target on each", () => {
    const adapter = movingAdapter(), monster = spawnedTarget(adapter), events = recorded(adapter);
    adapter.dispatch({ type: "move-local", position: { x: 5, y: 0, z: 4 } });
    adapter.dispatch({ type: "attack", targetId: monster.id, flags: 0, soulshot: false });
    adapter.dispatch({ type: "attack", targetId: monster.id, flags: 0, soulshot: false });
    const stopFacingMonster = { type: "stop", entityId: "local-player", position: { x: 200, y: 400, z: 300 }, heading: 0 };
    expect(events.filter(event => event.type === "stop")).toEqual([stopFacingMonster, stopFacingMonster]);
    expect(player(adapter)).toMatchObject({ position: origin, animation: "attack", animationSequence: 2, actionTargetId: monster.id });
    adapter.dispose();
  });

  it("plays repeated monster attacks on the player without interrupting local movement and ignores unknown animation targets", () => {
    const adapter = movingAdapter();
    const monster = spawnedTarget(adapter);
    adapter.dispatch({ type: "move-local", position: { x: 5, y: 3, z: 4 } });
    const movingPlayer = player(adapter), events = recorded(adapter);
    adapter.dispatch({ type: "attack", attackerId: monster.id, targetId: "local-player", flags: 0, soulshot: false });
    adapter.dispatch({ type: "attack", attackerId: monster.id, targetId: "local-player", flags: 0, soulshot: false });
    const attackingMonster = { ...monster, animation: "attack", orientationRadians: -Math.PI / 2, actionTargetId: "local-player" } as const;
    const attackRecord = { type: "attack", attackerId: monster.id, targetId: "local-player", flags: 0, soulshot: false } as const;
    expect(events).toEqual([{ type: "update", entity: { ...attackingMonster, animationSequence: 1 } }, attackRecord,
      { type: "update", entity: { ...attackingMonster, animationSequence: 2 } }, attackRecord]);
    expect(player(adapter)).toEqual(movingPlayer);
    const beforeUnknown = adapter.getInitialState();
    adapter.dispatch({ type: "set-animation", entityId: "unknown", animation: "idle" });
    expect(adapter.getInitialState()).toEqual(beforeUnknown);
    expect(events).toHaveLength(4);
    adapter.dispose();
  });

  it("clamps health, sends a move for a 0 HP player with no die, and permits explicit equipment actions while paused", () => {
    const adapter = movingAdapter(), events = recorded(adapter);
    adapter.dispatch({ type: "set-health", entityId: "local-player", health: -5 });
    adapter.dispatch({ type: "move-local", position: { x: 5, y: 3, z: 4 } });
    expect(player(adapter)).toMatchObject({ health: 0, position: origin });
    expect(events.filter(event => event.type === "move")).toHaveLength(1);
    adapter.dispatch({ type: "set-health", entityId: "local-player", health: Number.NaN });
    expect(player(adapter).health).toBe(0);
    adapter.dispatch({ type: "set-health", entityId: "local-player", health: 999 });
    adapter.dispatch({ type: "set-paused", isPaused: true });
    expect(adapter.isPaused).toBe(true);
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: 22 });
    expect(player(adapter)).toMatchObject({ health: 100, position: origin, equipment: { "body-part:10": 22 } });
    for (const itemId of [-1, .5, Number.NaN]) adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId });
    expect(player(adapter).equipment).toEqual({ "body-part:10": 22 });
    adapter.dispatch({ type: "equip-item", slot: "body-part:10", itemId: null });
    expect(player(adapter).equipment?.["body-part:10"]).toBeUndefined();
    adapter.dispose();
  });

  it("refuses move-local with a named reason when the local player has no collision cylinder, and refuses a bad cylinder", () => {
    const adapter = new NativeSliceAdapter(origin, servedCharacterZeroPresentation), events = recorded(adapter);
    adapter.dispatch({ type: "move-local", position: { x: 5, y: 3, z: 4 } });
    expect(events).toEqual([{ type: "command-rejected", commandType: "move-local", reason: "local-collision-cylinder-absent" }]);
    expect(() => new NativeSliceAdapter(origin, servedCharacterZeroPresentation, { walkSupported: false, collision: { radius: 0, height: 23 } })).toThrow("collision cylinder");
    adapter.dispose();
  });

  it("refuses move-local with a named reason when the movement rules gave it no walk and run move types", () => {
    const adapter = new NativeSliceAdapter(origin, servedCharacterZeroPresentation, { walkSupported: true, collision }), events = recorded(adapter);
    adapter.dispatch({ type: "move-local", position: { x: 5, y: 3, z: 4 } });
    expect(events).toEqual([{ type: "command-rejected", commandType: "move-local", reason: "local-move-types-absent" }]);
    adapter.dispose();
  });

  it("mirrors an accepted reported source position and heading into the local player's metre position and yaw", () => {
    const adapter = new NativeSliceAdapter(origin, servedCharacterZeroPresentation), events = recorded(adapter);
    adapter.dispatch({ type: "report-position", position: { x: 500, y: 600, z: 300 }, heading: 16384 });
    expect(player(adapter)).toMatchObject({ position: { x: 5, y: 3, z: 6 }, orientationRadians: 0 });
    expect(events).toEqual([{ type: "update", entity: player(adapter) }]);
    adapter.dispose();
  });

  it("stops a local move at the last reported heading when an animation interrupts it", () => {
    const adapter = movingAdapter();
    adapter.dispatch({ type: "move-local", position: { x: 9, y: 3, z: 4 } });
    adapter.dispatch({ type: "report-position", position: { x: 500, y: 600, z: 300 }, heading: 16384 });
    const events = recorded(adapter);
    adapter.dispatch({ type: "set-animation", animation: "idle" });
    expect(events.filter(event => event.type === "stop")).toEqual([{ type: "stop", entityId: "local-player", position: { x: 500, y: 600, z: 300 }, heading: 16384 }]);
    adapter.dispose();
  });

  it("stops after a special-attack preview toward the monster on world +x with the source heading along source +X", () => {
    const adapter = new NativeSliceAdapter(origin, servedCharacterZeroPresentation, { walkSupported: true, specialAttackPreviewSupported: true, speed, collision, moveTypes });
    const target = spawnedTarget(adapter);
    adapter.dispatch({ type: "move-local", position: { x: 9, y: 3, z: 4 } });
    adapter.dispatch({ type: "preview-action", action: "special-attack", targetId: target.id });
    adapter.dispatch({ type: "move-local", position: { x: 9, y: 3, z: 4 } });
    const events = recorded(adapter);
    adapter.dispatch({ type: "set-animation", animation: "idle" });
    expect(events.filter(event => event.type === "stop")).toEqual([{ type: "stop", entityId: "local-player", position: { x: 200, y: 400, z: 300 }, heading: 0 }]);
    adapter.dispose();
  });

  it("refuses move-local and the special-attack preview by its sandbox bDead set from die and revive, not by HP", () => {
    const adapter = new NativeSliceAdapter(origin, servedCharacterZeroPresentation, { walkSupported: true, specialAttackPreviewSupported: true, speed, collision, moveTypes });
    const target = spawnedTarget(adapter), events = recorded(adapter);
    const previewCount = () => player(adapter).animationSequence ?? 0;
    adapter.dispatch({ type: "die", entityId: "local-player" });
    adapter.dispatch({ type: "move-local", position: { x: 5, y: 3, z: 4 } });
    adapter.dispatch({ type: "preview-action", action: "special-attack", targetId: target.id });
    expect(events.filter(event => event.type === "move")).toHaveLength(0); expect(previewCount()).toBe(0);
    adapter.dispatch({ type: "revive", entityId: "local-player" });
    adapter.dispatch({ type: "die", entityId: target.id });
    adapter.dispatch({ type: "preview-action", action: "special-attack", targetId: target.id });
    expect(previewCount()).toBe(0);
    adapter.dispatch({ type: "revive", entityId: target.id });
    for (const entityId of ["local-player", target.id]) adapter.dispatch({ type: "set-health", entityId, health: 0 });
    adapter.dispatch({ type: "preview-action", action: "special-attack", targetId: target.id });
    adapter.dispatch({ type: "move-local", position: { x: 5, y: 3, z: 4 } });
    expect(previewCount()).toBe(1); expect(events.filter(event => event.type === "move")).toHaveLength(1);
    expect(events.filter(event => event.type === "die" || event.type === "revive").map(event => event.type)).toEqual(["die", "revive", "die", "revive"]);
    adapter.dispose();
  });

  it("turns a standing pawn toward the special-attack target with a stop record at the target heading", () => {
    const adapter = new NativeSliceAdapter(origin, servedCharacterZeroPresentation, { walkSupported: true, specialAttackPreviewSupported: true, speed, collision, moveTypes });
    const target = spawnedTarget(adapter), events = recorded(adapter);
    adapter.dispatch({ type: "preview-action", action: "special-attack", targetId: target.id });
    expect(events.filter(event => event.type === "stop")).toEqual([{ type: "stop", entityId: "local-player", position: { x: 200, y: 400, z: 300 }, heading: 0 }]);
    adapter.dispatch({ type: "set-animation", animation: "idle" });
    expect(events.filter(event => event.type === "stop")).toHaveLength(1);
    adapter.dispose();
  });

  it("answers cannot-move with one stop at the reported source position and heading and ends the sandbox move", () => {
    const adapter = movingAdapter();
    adapter.dispatch({ type: "move-local", position: { x: 9, y: 3, z: 4 } });
    const events = recorded(adapter);
    adapter.dispatch({ type: "cannot-move", position: { x: 500, y: 600, z: 300 }, heading: 16384 });
    expect(events).toEqual([{ type: "update", entity: player(adapter) },
      { type: "stop", entityId: "local-player", position: { x: 500, y: 600, z: 300 }, heading: 16384 }]);
    adapter.dispatch({ type: "set-animation", animation: "idle" });
    expect(events.filter(event => event.type === "stop")).toHaveLength(1);
    expect(player(adapter)).toMatchObject({ position: { x: 5, y: 3, z: 6 } });
    adapter.dispose();
  });

  it("places the local player with a server teleport record and turns it with a stop record at the requested heading", () => {
    const adapter = movingAdapter();
    adapter.dispatch({ type: "move-local", position: { x: 9, y: 3, z: 4 } });
    const events = recorded(adapter);
    adapter.dispatch({ type: "teleport-local", position: { x: 500, y: 600, z: 300 }, heading: 16384 });
    expect(player(adapter)).toMatchObject({ position: { x: 5, y: 3, z: 6 }, orientationRadians: 0 });
    expect(events).toEqual([{ type: "update", entity: player(adapter), shouldSnap: true },
      { type: "teleport", entityId: "local-player", position: { x: 500, y: 600, z: 300 } },
      { type: "stop", entityId: "local-player", position: { x: 500, y: 600, z: 300 }, heading: 16384 }]);
    adapter.dispatch({ type: "set-animation", animation: "idle" });
    expect(events.filter(event => event.type === "stop")).toHaveLength(1);
    adapter.dispose();
  });

  it("rejects a local teleport without a finite position, an integer heading or a local collision cylinder", () => {
    const withoutCollision = new NativeSliceAdapter(origin, servedCharacterZeroPresentation), withoutCollisionEvents = recorded(withoutCollision);
    withoutCollision.dispatch({ type: "teleport-local", position: { x: 1, y: 2, z: 3 }, heading: 0 });
    expect(withoutCollisionEvents).toEqual([{ type: "command-rejected", commandType: "teleport-local", reason: "local-collision-cylinder-absent" }]);
    const adapter = movingAdapter(), events = recorded(adapter);
    adapter.dispatch({ type: "teleport-local", position: { x: Number.NaN, y: 2, z: 3 }, heading: 0 });
    adapter.dispatch({ type: "teleport-local", position: { x: 1, y: 2, z: 3 }, heading: .5 });
    expect(events).toEqual([
      { type: "command-rejected", commandType: "teleport-local", reason: reportedPositionNotFiniteReason },
      { type: "command-rejected", commandType: "teleport-local", reason: reportedHeadingNotIntegerReason },
    ]);
    expect(player(adapter).position).toEqual(origin);
    withoutCollision.dispose(); adapter.dispose();
  });

  it("rejects a reported position it cannot apply with a named reason instead of throwing", () => {
    const adapter = new NativeSliceAdapter(origin, servedCharacterZeroPresentation), events = recorded(adapter);
    expect(() => adapter.dispatch({ type: "report-position", position: { x: Number.NaN, y: 0, z: 0 }, heading: 0 })).not.toThrow();
    adapter.dispatch({ type: "cannot-move", position: { x: 0, y: 0, z: 0 }, heading: .5 });
    expect(events).toEqual([
      { type: "command-rejected", commandType: "report-position", reason: reportedPositionNotFiniteReason },
      { type: "command-rejected", commandType: "cannot-move", reason: reportedHeadingNotIntegerReason },
    ]);
    expect(player(adapter).position).toEqual(origin);
    adapter.dispose();
  });

  it("emits removal once, preserves the local player and stops notifications after unsubscribe/dispose", () => {
    const adapter = new NativeSliceAdapter(origin, servedCharacterZeroPresentation), events: WorldEvent[] = [], listener = vi.fn((event: WorldEvent) => events.push(event));
    const target = spawnedTarget(adapter), unsubscribe = adapter.subscribe(listener);
    adapter.dispatch({ type: "despawn", entityId: "local-player" });
    adapter.dispatch({ type: "despawn", entityId: target.id });
    adapter.dispatch({ type: "despawn", entityId: target.id });
    expect(events).toEqual([{ type: "despawn", entityId: target.id }]);
    expect(adapter.getInitialState().map(entity => entity.id)).toEqual(["local-player"]);
    unsubscribe(); adapter.dispatch({ type: "set-animation", animation: "run" });
    adapter.dispose(); adapter.dispose(); adapter.dispatch({ type: "set-animation", animation: "run" });
    expect(listener).toHaveBeenCalledTimes(1); expect(adapter.getInitialState()).toEqual([]);
  });
});
