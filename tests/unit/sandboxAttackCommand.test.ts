import { describe, expect, it } from "vitest";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import { attackAttackerDeadReason, attackFlagsNotByteReason, attackSoulshotNotBooleanReason, attackTargetDeadReason, attackTargetIsAttackerReason,
  attackTargetUnknownReason } from "../../src/world/sandboxCommands";
import type { WorldCommand, WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";

function createAdapterWithSpawnedGremlin() {
  const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation);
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
});
