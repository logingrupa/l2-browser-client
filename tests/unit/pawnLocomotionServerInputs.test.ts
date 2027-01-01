import { describe, expect, it, vi } from "vitest";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { createPawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { idleMeleeAttackAction, type PawnNativeActionState } from "../../src/animation/meleeAttackAction";
import { runPrivateStoreReader } from "../../src/animation/privateStoreAction";
import { followPawnLocomotionServerInputs } from "../../src/runtime/pawnLocomotionServerInputs";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import type { PawnWaitType, PrivateStoreType, WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterHandWaitPoseReferences,
  servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";

const localPlayer: WorldEntity = { id: "local-player", kind: "local-player", displayName: "Fixture player", health: 100, maximumHealth: 100,
  position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const monster: WorldEntity = { ...localPlayer, id: "monster-1", kind: "monster" };

const servedWaitPosePackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
  ...servedMFighterHandCombatWaitWalkAndTurnReferences, ...servedMFighterHandWaitPoseReferences]));
const sourcePosition = { x: 0, y: 0, z: 0 };

function fakeLocomotion(acceptsWaitTypeChange = true) {
  return { setCombatStance: vi.fn(), setServedMoveMultiplier: vi.fn(), acceptsWaitTypeChange: () => acceptsWaitTypeChange,
    changeWaitType: vi.fn((_change: PawnWaitType) => undefined), die: vi.fn(),
    revive: vi.fn(), acceptMove: vi.fn(), playAnimation: vi.fn((_kind: number, _clip: string) => undefined) };
}

function recordedHandlerStops(calls: string[]) {
  return { stopMove: () => { calls.push("stopMove"); }, stopNativeAction: () => { calls.push("stopNativeAction"); } };
}

const noHandlerStops = { stopMove() {}, stopNativeAction() {} };

function fakeAdapter() {
  const listeners = new Set<(event: WorldEvent) => void>();
  return {
    subscribe(listener: (event: WorldEvent) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    emit(event: WorldEvent) { for (const listener of listeners) listener(event); },
  };
}

describe("pawn locomotion server inputs of the local player", () => {
  it("sets combat stance on AutoAttackStart and an accepted attack by the local player, clears it on AutoAttackStop, and ignores other pawns", () => {
    const adapter = fakeAdapter(), locomotion = fakeLocomotion();
    const stop = followPawnLocomotionServerInputs(adapter, [], localPlayer.id, locomotion, noHandlerStops, { readPrivateStoreType() {} });
    adapter.emit({ type: "attack", attackerId: monster.id, targetId: localPlayer.id, flags: 0, soulshot: false });
    adapter.emit({ type: "auto-attack-start", entityId: monster.id });
    expect(locomotion.setCombatStance).not.toHaveBeenCalled();
    adapter.emit({ type: "attack", attackerId: localPlayer.id, targetId: monster.id, flags: 0, soulshot: false });
    adapter.emit({ type: "auto-attack-stop", entityId: localPlayer.id });
    adapter.emit({ type: "auto-attack-start", entityId: localPlayer.id });
    expect(locomotion.setCombatStance.mock.calls).toEqual([[true], [false], [true]]);
    stop();
    adapter.emit({ type: "auto-attack-stop", entityId: localPlayer.id });
    expect(locomotion.setCombatStance).toHaveBeenCalledTimes(3);
  });

  it("passes the local player's served moveMultiplier from the initial spawn and each update, and nothing from another pawn", () => {
    const adapter = fakeAdapter(), locomotion = fakeLocomotion();
    followPawnLocomotionServerInputs(adapter, [{ type: "spawn", entity: localPlayer, collision: null }], localPlayer.id, locomotion, noHandlerStops, { readPrivateStoreType() {} });
    adapter.emit({ type: "update", entity: { ...monster, moveMultiplier: 2 } });
    adapter.emit({ type: "update", entity: { ...localPlayer, moveMultiplier: 1.25 } });
    expect(locomotion.setServedMoveMultiplier.mock.calls).toEqual([[undefined], [1.25]]);
  });

  it("forwards its own change-wait-type, die, revive and accepted move to the wait type owner, and nothing from another pawn", () => {
    const adapter = fakeAdapter(), locomotion = fakeLocomotion();
    followPawnLocomotionServerInputs(adapter, [], localPlayer.id, locomotion, noHandlerStops, { readPrivateStoreType() {} });
    for (const entityId of [monster.id, localPlayer.id]) {
      adapter.emit({ type: "change-wait-type", entityId, waitType: "sit", position: sourcePosition });
      adapter.emit({ type: "move", entityId, origin: sourcePosition, destination: { x: 10, y: 0, z: 0 }, moveType: 1,
        speeds: { walk: 80, run: 115 }, collision: { radius: 9, height: 23 } });
      adapter.emit({ type: "die", entityId });
      adapter.emit({ type: "revive", entityId });
    }
    expect(locomotion.changeWaitType.mock.calls).toEqual([["sit"]]);
    expect([locomotion.acceptMove, locomotion.die, locomotion.revive].map(call => call.mock.calls.length)).toEqual([1, 1, 1]);
  });

  it("stops movement and the native action after bDead on die and before the change on a wait type change past the same wait type check, as OnDie and OnChangeWaitType do", () => {
    for (const [acceptsWaitTypeChange, expectedStops] of [[true, ["stopMove", "stopNativeAction"]], [false, []]] as const) {
      const adapter = fakeAdapter(), calls: string[] = [];
      followPawnLocomotionServerInputs(adapter, [], localPlayer.id, fakeLocomotion(acceptsWaitTypeChange), recordedHandlerStops(calls), { readPrivateStoreType() {} });
      adapter.emit({ type: "change-wait-type", entityId: localPlayer.id, waitType: "stand", position: sourcePosition });
      expect(calls).toEqual(expectedStops);
    }
    const adapter = fakeAdapter(), calls: string[] = [], locomotion = fakeLocomotion();
    locomotion.die.mockImplementation(() => { calls.push("die"); });
    followPawnLocomotionServerInputs(adapter, [], localPlayer.id, locomotion, recordedHandlerStops(calls), { readPrivateStoreType() {} });
    adapter.emit({ type: "die", entityId: localPlayer.id });
    adapter.emit({ type: "die", entityId: localPlayer.id });
    adapter.emit({ type: "revive", entityId: localPlayer.id });
    expect(calls).toEqual(["die", "stopMove", "stopNativeAction", "die", "stopMove", "stopNativeAction"]);
  });

  it("RW13-8 a teleport runs StopMove and NActionStop once and keeps the combat stance, WaitType and bDead (rw13 q8.json b4864ea8, events.json 4110 ms caller 0x1049b84f)", () => {
    const adapter = fakeAdapter(), calls: string[] = [], locomotion = fakeLocomotion();
    followPawnLocomotionServerInputs(adapter, [], monster.id, locomotion, recordedHandlerStops(calls), { readPrivateStoreType() {} });
    adapter.emit({ type: "teleport", entityId: localPlayer.id, position: sourcePosition });
    expect(calls).toEqual([]);
    adapter.emit({ type: "teleport", entityId: monster.id, position: sourcePosition });
    expect(calls).toEqual(["stopMove", "stopNativeAction"]);
    expect([locomotion.setCombatStance, locomotion.changeWaitType, locomotion.die, locomotion.revive, locomotion.acceptMove]
      .map(call => call.mock.calls.length)).toEqual([0, 0, 0, 0, 0]);
  });

  it("sets the combat stance off on die through the wait type owner, and judges a repeated stand by WaitType", () => {
    const adapter = fakeAdapter(), calls: string[] = [];
    const locomotion = createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(servedWaitPosePackage),
      weaponType: () => ({ status: "resolved", weaponType: 0 }), runStart: () => npcRunsFromFirstTick });
    followPawnLocomotionServerInputs(adapter, [], localPlayer.id, locomotion, recordedHandlerStops(calls), { readPrivateStoreType() {} });
    adapter.emit({ type: "auto-attack-start", entityId: localPlayer.id });
    expect(locomotion.inspection().combatStance).toBe(true);
    adapter.emit({ type: "die", entityId: localPlayer.id });
    expect(locomotion.inspection()).toMatchObject({ combatStance: false, waitPose: { dead: true, waitType: 1 } });
    calls.length = 0;
    adapter.emit({ type: "change-wait-type", entityId: localPlayer.id, waitType: "stand", position: sourcePosition });
    expect(calls).toEqual([]);
    adapter.emit({ type: "change-wait-type", entityId: localPlayer.id, waitType: "sit", position: sourcePosition });
    adapter.emit({ type: "change-wait-type", entityId: localPlayer.id, waitType: "sit", position: sourcePosition });
    expect(calls).toEqual(["stopMove", "stopNativeAction"]);
    adapter.emit({ type: "revive", entityId: localPlayer.id });
    expect(locomotion.inspection().waitPose).toMatchObject({ dead: false, waitType: 0 });
  });

  it("RW16-4 passes its own play-animation kind and clip to the locomotion owner with no handler stop, and nothing from another pawn (OnPlayAnimation 0x1048db00 calls no NActionStop)", () => {
    const adapter = fakeAdapter(), calls: string[] = [], locomotion = fakeLocomotion();
    followPawnLocomotionServerInputs(adapter, [], localPlayer.id, locomotion, recordedHandlerStops(calls), { readPrivateStoreType() {} });
    adapter.emit({ type: "play-animation", entityId: monster.id, kind: 0, clip: "Social_bow_MFighter" });
    adapter.emit({ type: "play-animation", entityId: localPlayer.id, kind: 0, clip: "Social_bow_MFighter" });
    adapter.emit({ type: "play-animation", entityId: localPlayer.id, kind: 1, clip: "" });
    expect(locomotion.playAnimation.mock.calls).toEqual([[0, "Social_bow_MFighter"], [1, ""]]);
    expect(calls).toEqual([]);
  });
});

describe("private store reader of the served privateStoreType (RW16-1 q1.json 21044deb)", () => {
  it("runs the reader on a spawn with a served type and on a change of the served value, not on an update that re-sends the same type", () => {
    const adapter = fakeAdapter(), readTypes: PrivateStoreType[] = [];
    const storeReader = { readPrivateStoreType: (storeType: PrivateStoreType) => { readTypes.push(storeType); } };
    followPawnLocomotionServerInputs(adapter, [{ type: "spawn", entity: { ...localPlayer, privateStoreType: 0 }, collision: null }], localPlayer.id,
      fakeLocomotion(), noHandlerStops, storeReader);
    for (const privateStoreType of [0, 1, 1, 7, 7, 0] as const) adapter.emit({ type: "update", entity: { ...localPlayer, privateStoreType } });
    adapter.emit({ type: "update", entity: localPlayer });
    adapter.emit({ type: "update", entity: { ...monster, privateStoreType: 3 } });
    adapter.emit({ type: "spawn", entity: { ...localPlayer, privateStoreType: 7 }, collision: null });
    adapter.emit({ type: "update", entity: { ...localPlayer, privateStoreType: 7 } });
    expect(readTypes).toEqual([0, 1, 7, 0, 7]);
  });

  it("sets action 9 and 10 after the reader's NActionStop, keeps 10 through type 0, 2, 4 and 6, and the stand, die and teleport NActionStops end it", () => {
    for (const endingEvent of ["stand", "die", "teleport"] as const) {
      const adapter = fakeAdapter(), calls: string[] = [];
      let action: PawnNativeActionState = idleMeleeAttackAction;
      const stopNativeAction = () => { calls.push("stopNativeAction"); action = idleMeleeAttackAction; };
      const owner = { action: () => action, holdPrivateStoreAction: (held: 9 | 10) => { action = { process: "private-store", action: held, targetHeld: true }; } };
      followPawnLocomotionServerInputs(adapter, [], localPlayer.id, fakeLocomotion(), { stopMove: () => { calls.push("stopMove"); }, stopNativeAction },
        { readPrivateStoreType: storeType => runPrivateStoreReader(storeType, owner, stopNativeAction) });
      const actionsAfterTypes = ([1, 5, 7, 0, 2, 4, 6] as const).map(privateStoreType => {
        adapter.emit({ type: "update", entity: { ...localPlayer, privateStoreType } });
        return action.process === "untraced" ? null : action.action;
      });
      expect(actionsAfterTypes).toEqual([9, 9, 10, 10, 10, 10, 10]);
      expect(calls).toEqual(["stopNativeAction", "stopNativeAction", "stopNativeAction"]);
      calls.length = 0;
      if (endingEvent === "stand") adapter.emit({ type: "change-wait-type", entityId: localPlayer.id, waitType: "stand", position: sourcePosition });
      else if (endingEvent === "die") adapter.emit({ type: "die", entityId: localPlayer.id });
      else adapter.emit({ type: "teleport", entityId: localPlayer.id, position: sourcePosition });
      expect(calls, endingEvent).toEqual(["stopMove", "stopNativeAction"]);
      expect(action, endingEvent).toEqual(idleMeleeAttackAction);
    }
  });
});
