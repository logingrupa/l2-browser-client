import { describe, expect, it } from "vitest";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import { attackAttackerDeadReason, attackAttackerUnknownReason, attackFlagsNotByteReason, attackSoulshotNotBooleanReason, attackTargetDeadReason,
  attackTargetIsAttackerReason, attackTargetUnknownReason, setAnimationNotIdleOrRunReason } from "../../src/world/sandboxCommands";
import type { WorldCommand, WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { committedMoveTypes, sourcedHumanFighterSpeed } from "../fixtures/movement/pawnWorldFixtures";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";

const movingLocalPlayer = { walkSupported: true, speed: sourcedHumanFighterSpeed, collision: { radius: 9, height: 23 }, moveTypes: committedMoveTypes };

function createAdapterWithSpawnedGremlin(locomotion?: typeof movingLocalPlayer) {
  const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation, locomotion);
  const events: WorldEvent[] = [];
  adapter.subscribe(event => events.push(event));
  adapter.dispatch({ type: "spawn-npc", npcId: 20001 });
  const spawn = events.find(event => event.type === "spawn");
  if (spawn?.type !== "spawn") throw new Error("The Gremlin spawn record is missing.");
  events.length = 0;
  return { adapter, events, gremlin: spawn.entity };
}

function entityById(adapter: NativeSliceAdapter, entityId: string): WorldEntity | undefined {
  return adapter.getInitialState().find(entity => entity.id === entityId);
}

describe("attack on NativeSliceAdapter", () => {
  it("emits the attack record with the local player as attacker and the developer's flags and soulshot", () => {
    const { adapter, events, gremlin } = createAdapterWithSpawnedGremlin();
    adapter.dispatch({ type: "attack", targetId: gremlin.id, flags: 0, soulshot: false });
    adapter.dispatch({ type: "attack", targetId: gremlin.id, flags: 255, soulshot: true });
    expect(events.filter(event => event.type === "attack")).toEqual([
      { type: "attack", attackerId: "local-player", targetId: gremlin.id, flags: 0, soulshot: false },
      { type: "attack", attackerId: "local-player", targetId: gremlin.id, flags: 255, soulshot: true }]);
    adapter.dispose();
  });

  it("updates the attacker to the attack animation with a new sequence, facing the target, before the attack record", () => {
    const { adapter, events, gremlin } = createAdapterWithSpawnedGremlin();
    adapter.dispatch({ type: "attack", targetId: gremlin.id, flags: 0, soulshot: false });
    expect(events.map(event => event.type)).toEqual(["update", "attack"]);
    const firstAttacker = entityById(adapter, "local-player");
    expect(firstAttacker).toMatchObject({ animation: "attack", animationSequence: 1, actionTargetId: gremlin.id,
      orientationRadians: Math.atan2(gremlin.position.x, gremlin.position.z) });
    expect(firstAttacker?.actionPreview).toBeUndefined();
    adapter.dispatch({ type: "attack", targetId: gremlin.id, flags: 0, soulshot: false });
    expect(entityById(adapter, "local-player")?.animationSequence).toBe(2);
    adapter.dispose();
  });

  it("computes no outcome: health changes only through set-health", () => {
    const { adapter, gremlin } = createAdapterWithSpawnedGremlin();
    const healthBefore = adapter.getInitialState().map(entity => [entity.id, entity.health]);
    adapter.dispatch({ type: "attack", targetId: gremlin.id, flags: 0, soulshot: true });
    expect(adapter.getInitialState().map(entity => [entity.id, entity.health])).toEqual(healthBefore);
    adapter.dispatch({ type: "set-health", entityId: gremlin.id, health: 37 });
    expect(entityById(adapter, gremlin.id)?.health).toBe(37);
    adapter.dispatch({ type: "set-health", entityId: gremlin.id, health: 0 });
    expect(entityById(adapter, gremlin.id)?.health).toBe(0);
    adapter.dispose();
  });

  it("rejects an unknown target, the attacker itself, flags outside one byte and a non-boolean soulshot", () => {
    const { adapter, events, gremlin } = createAdapterWithSpawnedGremlin();
    const rejectedCommands: readonly WorldCommand[] = [
      { type: "attack", targetId: "no-such-entity", flags: 0, soulshot: false },
      { type: "attack", targetId: "local-player", flags: 0, soulshot: false },
      { type: "attack", targetId: gremlin.id, flags: 256, soulshot: false },
      { type: "attack", targetId: gremlin.id, flags: -1, soulshot: false },
      { type: "attack", targetId: gremlin.id, flags: 1.5, soulshot: false },
      { type: "attack", targetId: gremlin.id, flags: 0, soulshot: 1 } as unknown as WorldCommand];
    for (const command of rejectedCommands) adapter.dispatch(command);
    expect(events).toEqual([attackTargetUnknownReason, attackTargetIsAttackerReason, attackFlagsNotByteReason, attackFlagsNotByteReason,
      attackFlagsNotByteReason, attackSoulshotNotBooleanReason].map(reason => ({ type: "command-rejected", commandType: "attack", reason })));
    expect(entityById(adapter, "local-player")).toMatchObject({ animation: "idle" });
    adapter.dispose();
  });

  it("rejects an attack on a dead target and an attack by a dead attacker by bDead, without replaying the attack animation", () => {
    const { adapter, events, gremlin } = createAdapterWithSpawnedGremlin();
    const attackOnGremlin: WorldCommand = { type: "attack", targetId: gremlin.id, flags: 0, soulshot: false };
    const rejectionReasons = () => events.flatMap(event => event.type === "command-rejected" ? [event.reason] : []);
    adapter.dispatch({ type: "die", entityId: gremlin.id });
    adapter.dispatch(attackOnGremlin);
    adapter.dispatch({ type: "revive", entityId: gremlin.id });
    adapter.dispatch({ type: "die", entityId: "local-player" });
    adapter.dispatch(attackOnGremlin);
    expect(rejectionReasons()).toEqual([attackTargetDeadReason, attackAttackerDeadReason]);
    expect(events.some(event => event.type === "attack")).toBe(false);
    expect(entityById(adapter, "local-player")).toMatchObject({ animation: "idle" });
    expect(entityById(adapter, "local-player")?.animationSequence).toBeUndefined();
    adapter.dispose();
  });

  it("accepts an attack at 0 HP with no die and again after revive", () => {
    const { adapter, events, gremlin } = createAdapterWithSpawnedGremlin();
    const attackOnGremlin: WorldCommand = { type: "attack", targetId: gremlin.id, flags: 0, soulshot: false };
    adapter.dispatch({ type: "set-health", entityId: gremlin.id, health: 0 });
    adapter.dispatch({ type: "set-health", entityId: "local-player", health: 0 });
    adapter.dispatch(attackOnGremlin);
    adapter.dispatch({ type: "die", entityId: "local-player" });
    adapter.dispatch({ type: "revive", entityId: "local-player" });
    adapter.dispatch(attackOnGremlin);
    expect(events.filter(event => event.type === "attack")).toHaveLength(2);
    expect(events.some(event => event.type === "command-rejected")).toBe(false);
    adapter.dispose();
  });
  it("emits the attack record for an NPC attacker facing its target, with no stop record and the local move left running", () => {
    const { adapter, events, gremlin } = createAdapterWithSpawnedGremlin(movingLocalPlayer);
    adapter.dispatch({ type: "move-local", position: { x: 0, y: 0, z: 5 } });
    const movingPlayer = entityById(adapter, "local-player");
    events.length = 0;
    adapter.dispatch({ type: "attack", attackerId: gremlin.id, targetId: "local-player", flags: 32, soulshot: true });
    expect(events).toEqual([
      { type: "update", entity: { ...gremlin, animation: "attack", orientationRadians: Math.atan2(-gremlin.position.x, -gremlin.position.z),
        actionTargetId: "local-player", animationSequence: 1 } },
      { type: "attack", attackerId: gremlin.id, targetId: "local-player", flags: 32, soulshot: true }]);
    expect(entityById(adapter, "local-player")).toEqual(movingPlayer);
    adapter.dispatch({ type: "set-animation", animation: "idle" });
    expect(events.filter(event => event.type === "stop")).toEqual([{ type: "stop", entityId: "local-player", position: { x: 0, y: 0, z: 0 }, heading: 16384 }]);
    adapter.dispose();
  });

  it("treats an explicit local-player attacker as the local attack: it stops the local move facing the target", () => {
    const { adapter, events, gremlin } = createAdapterWithSpawnedGremlin(movingLocalPlayer);
    adapter.dispatch({ type: "move-local", position: { x: 0, y: 0, z: 5 } });
    events.length = 0;
    adapter.dispatch({ type: "attack", attackerId: "local-player", targetId: gremlin.id, flags: 0, soulshot: false });
    expect(events.map(event => event.type)).toEqual(["stop", "update", "attack"]);
    expect(events[0]).toMatchObject({ type: "stop", entityId: "local-player" });
    adapter.dispatch({ type: "set-animation", animation: "idle" });
    expect(events.filter(event => event.type === "stop")).toHaveLength(1);
    adapter.dispose();
  });

  it("refuses an unknown attacker, an NPC attacking itself, a dead NPC attacker and an NPC attack on a dead target by bDead", () => {
    const { adapter, events, gremlin } = createAdapterWithSpawnedGremlin();
    const rejectionReasons = () => events.flatMap(event => event.type === "command-rejected" ? [event.reason] : []);
    adapter.dispatch({ type: "attack", attackerId: "no-such-entity", targetId: gremlin.id, flags: 0, soulshot: false });
    adapter.dispatch({ type: "attack", attackerId: gremlin.id, targetId: gremlin.id, flags: 0, soulshot: false });
    adapter.dispatch({ type: "die", entityId: gremlin.id });
    adapter.dispatch({ type: "attack", attackerId: gremlin.id, targetId: "local-player", flags: 0, soulshot: false });
    adapter.dispatch({ type: "revive", entityId: gremlin.id });
    adapter.dispatch({ type: "die", entityId: "local-player" });
    adapter.dispatch({ type: "attack", attackerId: gremlin.id, targetId: "local-player", flags: 0, soulshot: false });
    expect(rejectionReasons()).toEqual([attackAttackerUnknownReason, attackTargetIsAttackerReason, attackAttackerDeadReason, attackTargetDeadReason]);
    expect(events.some(event => event.type === "attack" || event.type === "update")).toBe(false);
    expect(entityById(adapter, gremlin.id)?.animationSequence).toBeUndefined();
    adapter.dispose();
  });

  it("runs no OnAttack from set-animation attack: it refuses the animation by name and emits no update and no attack record", () => {
    const { adapter, events, gremlin } = createAdapterWithSpawnedGremlin();
    for (const entityId of [undefined, gremlin.id]) {
      adapter.dispatch({ type: "set-animation", animation: "attack", ...(entityId === undefined ? {} : { entityId }) } as unknown as WorldCommand);
    }
    expect(events).toEqual([setAnimationNotIdleOrRunReason, setAnimationNotIdleOrRunReason]
      .map(reason => ({ type: "command-rejected", commandType: "set-animation", reason })));
    expect([entityById(adapter, "local-player"), entityById(adapter, gremlin.id)].map(entity => entity?.animation)).toEqual(["idle", "idle"]);
    adapter.dispose();
  });
});
