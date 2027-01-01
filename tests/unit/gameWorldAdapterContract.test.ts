import { describe, expect, expectTypeOf, it } from "vitest";
import type { GameWorldAdapter } from "../../src/world/GameWorldAdapter";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import type { LocomotionMode, PawnWaitType, PrivateStoreType, SourceCollisionCylinder, WorldCommand, WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import type { SourcePosition } from "../../src/world/sourceFrame";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";

const createNativeSliceAdapter = (): GameWorldAdapter => new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation);

describe("GameWorldAdapter contract", () => {
  it("keeps exactly the four frozen methods with their signatures", () => {
    expectTypeOf<keyof GameWorldAdapter>().toEqualTypeOf<"getInitialState" | "subscribe" | "dispatch" | "dispose">();
    expectTypeOf<GameWorldAdapter["getInitialState"]>().toEqualTypeOf<() => readonly WorldEntity[]>();
    expectTypeOf<GameWorldAdapter["subscribe"]>().toEqualTypeOf<(listener: (event: WorldEvent) => void) => () => void>();
    expectTypeOf<GameWorldAdapter["dispatch"]>().toEqualTypeOf<(command: WorldCommand) => void>();
    expectTypeOf<GameWorldAdapter["dispose"]>().toEqualTypeOf<() => void>();
  });

  it("enumerates the full sandbox command set and the spawn-character and play-clip shapes", () => {
    expectTypeOf<WorldCommand["type"]>().toEqualTypeOf<
      | "set-animation" | "preview-action" | "set-locomotion" | "move-local" | "spawn-npc" | "set-abnormal-visual-effect"
      | "despawn" | "set-paused" | "equip-item" | "cast-skill" | "cancel-skill-cast" | "set-health" | "attack" | "set-auto-attack" | "spawn-character" | "play-clip"
      | "report-position" | "cannot-move" | "teleport-local" | "set-server-time" | "set-environment-ssq-info" | "set-environment-red-sky"
      | "set-wait-type" | "die" | "revive" | "set-move-type" | "set-private-store-type" | "play-animation"
    >();
    expectTypeOf<Extract<WorldCommand, { readonly type: "play-animation" }>>()
      .toEqualTypeOf<{ readonly type: "play-animation"; readonly entityId: string; readonly wireKind: number; readonly clip: string }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "teleport-local" }>>()
      .toEqualTypeOf<{ readonly type: "teleport-local"; readonly position: SourcePosition; readonly heading: number }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "set-server-time" }>>()
      .toEqualTypeOf<{ readonly type: "set-server-time"; readonly gameMinutes: number }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "set-environment-ssq-info" }>>()
      .toEqualTypeOf<{ readonly type: "set-environment-ssq-info"; readonly first: number; readonly second: number }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "set-environment-red-sky" }>>()
      .toEqualTypeOf<{ readonly type: "set-environment-red-sky"; readonly timeoutSeconds: number }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "spawn-character" }>>()
      .toEqualTypeOf<{ readonly type: "spawn-character"; readonly characterTemplateIndex: number; readonly locomotion?: LocomotionMode }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "spawn-npc" }>>().toEqualTypeOf<{ readonly type: "spawn-npc"; readonly npcId: number;
      readonly rightHandItemId?: number; readonly leftHandItemId?: number; readonly locomotion?: LocomotionMode }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "set-move-type" }>>()
      .toEqualTypeOf<{ readonly type: "set-move-type"; readonly entityId: string; readonly mode: LocomotionMode }>();
    expectTypeOf<Extract<WorldEvent, { readonly type: "change-move-type" }>>()
      .toEqualTypeOf<{ readonly type: "change-move-type"; readonly entityId: string; readonly mode: LocomotionMode }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "attack" }>>()
      .toEqualTypeOf<{ readonly type: "attack"; readonly attackerId?: string; readonly targetId: string; readonly flags: number; readonly soulshot: boolean }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "set-animation" }>>()
      .toEqualTypeOf<{ readonly type: "set-animation"; readonly animation: "idle" | "run"; readonly entityId?: string }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "set-auto-attack" }>>().toEqualTypeOf<{ readonly type: "set-auto-attack"; readonly active: boolean }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "play-clip" }>>()
      .toEqualTypeOf<{ readonly type: "play-clip"; readonly entityId: string; readonly clipName: string }>();
  });

  it("enumerates the full event set", () => {
    expectTypeOf<WorldEvent["type"]>().toEqualTypeOf<
      | "spawn" | "update" | "despawn" | "skill-cast" | "skill-cast-canceled" | "attack" | "auto-attack-start" | "auto-attack-stop"
      | "command-rejected" | "server-time" | "environment-ssq-info" | "environment-red-sky" | "move" | "stop" | "correct" | "teleport"
      | "change-wait-type" | "die" | "revive" | "change-move-type" | "play-animation"
    >();
  });

  it("RW16-4: carries ExPlayAnimation with the entity, the kind's low byte and the clip name, an empty clip being None", () => {
    expectTypeOf<Extract<WorldEvent, { readonly type: "play-animation" }>>()
      .toEqualTypeOf<{ readonly type: "play-animation"; readonly entityId: string; readonly kind: number; readonly clip: string }>();
    const adapter = createNativeSliceAdapter(), receivedEvents: WorldEvent[] = [];
    adapter.subscribe(event => receivedEvents.push(event));
    adapter.dispatch({ type: "play-animation", entityId: "local-player", wireKind: 0x1ff, clip: "" });
    expect(receivedEvents).toEqual([{ type: "play-animation", entityId: "local-player", kind: 0xff, clip: "" }]);
    adapter.dispose();
  });

  it("carries ChangeWaitType with the four wait types and the location, and Die and Revive with the entity only", () => {
    expectTypeOf<PawnWaitType>().toEqualTypeOf<"sit" | "stand" | "fake-death" | "fake-death-end">();
    expectTypeOf<Extract<WorldEvent, { readonly type: "change-wait-type" }>>()
      .toEqualTypeOf<{ readonly type: "change-wait-type"; readonly entityId: string; readonly waitType: PawnWaitType; readonly position: SourcePosition }>();
    expectTypeOf<Extract<WorldEvent, { readonly type: "die" }>>().toEqualTypeOf<{ readonly type: "die"; readonly entityId: string }>();
    expectTypeOf<Extract<WorldEvent, { readonly type: "revive" }>>().toEqualTypeOf<{ readonly type: "revive"; readonly entityId: string }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "set-wait-type" }>>()
      .toEqualTypeOf<{ readonly type: "set-wait-type"; readonly entityId: string; readonly waitType: PawnWaitType }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "die" }>>().toEqualTypeOf<{ readonly type: "die"; readonly entityId: string }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "revive" }>>().toEqualTypeOf<{ readonly type: "revive"; readonly entityId: string }>();
  });

  it("carries the served private store type 0 to 8 on the entity and its sandbox command with the entity and the type", () => {
    expectTypeOf<PrivateStoreType>().toEqualTypeOf<0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8>();
    expectTypeOf<WorldEntity["privateStoreType"]>().toEqualTypeOf<PrivateStoreType | undefined>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "set-private-store-type" }>>()
      .toEqualTypeOf<{ readonly type: "set-private-store-type"; readonly entityId: string; readonly privateStoreType: PrivateStoreType }>();
  });

  it("carries MagicSkillCanceld with the caster only and its sandbox command with an optional caster", () => {
    expectTypeOf<Extract<WorldEvent, { readonly type: "skill-cast-canceled" }>>()
      .toEqualTypeOf<{ readonly type: "skill-cast-canceled"; readonly casterId: string }>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "cancel-skill-cast" }>>().toEqualTypeOf<{ readonly type: "cancel-skill-cast"; readonly casterId?: string }>();
  });

  it("carries the served abnormal visual effect type as the whole int on the entity and its sandbox command with the entity and the mask", () => {
    expectTypeOf<WorldEntity["abnormalVisualEffectType"]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<Extract<WorldCommand, { readonly type: "set-abnormal-visual-effect" }>>()
      .toEqualTypeOf<{ readonly type: "set-abnormal-visual-effect"; readonly entityId: string; readonly mask: number }>();
  });

  it("carries the attack record with attacker, target, flags byte and soulshot only", () => {
    expectTypeOf<Extract<WorldEvent, { readonly type: "attack" }>>()
      .toEqualTypeOf<{ readonly type: "attack"; readonly attackerId: string; readonly targetId: string; readonly flags: number; readonly soulshot: boolean }>();
  });

  it("carries AutoAttackStart and AutoAttackStop with the attacker only, and the served attackSpeedRate, moveMultiplier and castSpeedRate on the entity", () => {
    expectTypeOf<Extract<WorldEvent, { readonly type: "auto-attack-start" }>>().toEqualTypeOf<{ readonly type: "auto-attack-start"; readonly entityId: string }>();
    expectTypeOf<Extract<WorldEvent, { readonly type: "auto-attack-stop" }>>().toEqualTypeOf<{ readonly type: "auto-attack-stop"; readonly entityId: string }>();
    expectTypeOf<WorldEntity["attackSpeedRate"]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<WorldEntity["moveMultiplier"]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<WorldEntity["castSpeedRate"]>().toEqualTypeOf<number | undefined>();
  });

  it("NativeSliceAdapter emits AutoAttackStart and AutoAttackStop for the local player from set-auto-attack and ignores a non-boolean request", () => {
    const adapter = createNativeSliceAdapter(), receivedEvents: WorldEvent[] = [];
    adapter.subscribe(event => receivedEvents.push(event));
    adapter.dispatch({ type: "set-auto-attack", active: true });
    adapter.dispatch({ type: "set-auto-attack", active: "yes" } as unknown as WorldCommand);
    adapter.dispatch({ type: "set-auto-attack", active: false });
    expect(receivedEvents).toEqual([{ type: "auto-attack-start", entityId: "local-player" }, { type: "auto-attack-stop", entityId: "local-player" }]);
    expect(adapter.getInitialState().find(entity => entity.id === "local-player")).not.toHaveProperty("moveMultiplier");
    expect(adapter.getInitialState().find(entity => entity.id === "local-player")).not.toHaveProperty("attackSpeedRate");
    expect(adapter.getInitialState().find(entity => entity.id === "local-player")).not.toHaveProperty("castSpeedRate");
    adapter.dispose();
  });

  it("carries the source collision cylinder, or null when unresolved, on every spawn", () => {
    expectTypeOf<Extract<WorldEvent, { readonly type: "spawn" }>>()
      .toEqualTypeOf<{ readonly type: "spawn"; readonly entity: WorldEntity; readonly collision: SourceCollisionCylinder | null }>();
    expectTypeOf<Extract<WorldEvent, { readonly type: "move" }>["collision"]>().toEqualTypeOf<SourceCollisionCylinder>();
  });

  it("NativeSliceAdapter serves the first set-locomotion run as a local player update and does not republish a repeated run", () => {
    const adapter = createNativeSliceAdapter(), receivedEvents: WorldEvent[] = [];
    adapter.subscribe(event => receivedEvents.push(event));
    expect(adapter.getInitialState().find(entity => entity.id === "local-player")?.locomotion).toBeUndefined();
    adapter.dispatch({ type: "set-locomotion", mode: "run" });
    adapter.dispatch({ type: "set-locomotion", mode: "run" });
    expect(receivedEvents.map(event => event.type === "update" ? [event.entity.id, event.entity.locomotion] : event.type)).toEqual([["local-player", "run"]]);
    adapter.dispose();
  });

  it("NativeSliceAdapter carries the presented chargrp index on the local player of the initial state and its initial spawn", () => {
    const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, { ...servedCharacterZeroPresentation, characterTemplateIndex: 0 });
    expect(adapter.getInitialState().find(entity => entity.id === "local-player")?.characterTemplateIndex).toBe(0);
    expect(adapter.initialSpawnEvents().map(event => [event.entity.id, event.entity.characterTemplateIndex])).toEqual([["local-player", 0]]);
    const withoutIndex = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation);
    expect(withoutIndex.getInitialState()[0]).not.toHaveProperty("characterTemplateIndex");
    adapter.dispose(); withoutIndex.dispose();
  });

  it("NativeSliceAdapter emits the attacker update with its next animation sequence before the attack record, which combat sounds link to that sequence", () => {
    const adapter = createNativeSliceAdapter(), receivedEvents: WorldEvent[] = [];
    adapter.subscribe(event => receivedEvents.push(event));
    adapter.dispatch({ type: "spawn-npc", npcId: 20001 });
    const spawned = receivedEvents.find(event => event.type === "spawn");
    if (spawned?.type !== "spawn") throw new Error("The spawn-npc command emitted no spawn.");
    receivedEvents.length = 0;
    adapter.dispatch({ type: "attack", targetId: spawned.entity.id, flags: 0, soulshot: false });
    const attackIndex = receivedEvents.findIndex(event => event.type === "attack");
    const attackerUpdateIndex = receivedEvents.findIndex(event => event.type === "update" && event.entity.id === "local-player");
    expect(attackIndex).toBeGreaterThan(-1);
    expect(attackerUpdateIndex).toBeGreaterThan(-1);
    expect(attackerUpdateIndex).toBeLessThan(attackIndex);
    const attackerUpdate = receivedEvents[attackerUpdateIndex];
    expect(attackerUpdate?.type === "update" ? attackerUpdate.entity.animationSequence : null).toBe(1);
    adapter.dispose();
  });

  it("NativeSliceAdapter refuses a command type it does not know with a RangeError naming the type", () => {
    const adapter = createNativeSliceAdapter();
    const unknownCommand = { type: "no-such-command" } as unknown as WorldCommand;
    expect(() => adapter.dispatch(unknownCommand)).toThrow(RangeError);
    expect(() => adapter.dispatch(unknownCommand)).toThrow(/no-such-command/);
    adapter.dispose();
  });

  it("NativeSliceAdapter answers all four methods at runtime", () => {
    const adapter = createNativeSliceAdapter();
    const initialState = adapter.getInitialState();
    expect(initialState.some(entity => entity.id === "local-player")).toBe(true);
    const receivedEvents: WorldEvent[] = [];
    const unsubscribe = adapter.subscribe(event => receivedEvents.push(event));
    expect(typeof unsubscribe).toBe("function");
    adapter.dispatch({ type: "spawn-npc", npcId: 1 });
    expect(receivedEvents).toHaveLength(1);
    unsubscribe();
    adapter.dispatch({ type: "spawn-npc", npcId: 2 });
    expect(receivedEvents).toHaveLength(1);
    const eventsAfterDispose: WorldEvent[] = [];
    adapter.subscribe(event => eventsAfterDispose.push(event));
    adapter.dispose();
    adapter.dispatch({ type: "spawn-npc", npcId: 3 });
    expect(eventsAfterDispose).toEqual([]);
  });
});
