import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { turnRunAndWalkTweenSeconds } from "../../src/animation/pawnMovementAnimationRates";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { NativeActor } from "../../src/assets/native/NativeActor";
import { createNativeClipPreviewHub, type NativeClipPreviewHub } from "../../src/assets/native/nativeClipPreview";
import { createPawnLocomotionAnimation, type PawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { createMeleeAttackAnimation, type MeleeAttackAnimation } from "../../src/animation/meleeAttackAnimation";
import type { WeaponAnimTypeRead } from "../../src/assets/native/skillAnimationSelection";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { followPawnLocomotionServerInputs } from "../../src/runtime/pawnLocomotionServerInputs";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterMeleeAttackReferences,
  servedMFighterRunAndWaitReferences, servedMFighterWeaponTypes,
} from "./support/nativeAnimationFamiliesFixture";
import { createSpawnedActorCombatSounds } from "../../src/audio/spawnedActorCombatSounds";
import { nativePawnSoundLedger } from "../../src/audio/nativePawnSounds";
import { fighterAttackEvents } from "./support/spawnedActorCombatScene";
import { throwEndTa1, type ThrowEndNativeTickRow } from "../fixtures/throwEndTa1Fixture";

const servedLocomotionClips = ["Run_Hand_MFighter", "Wait_Hand_MFighter", "Run_1HS_MFighter", "Wait_1HS_MFighter", "AtkWait_Hand_MFighter", "Walk_Hand_MFighter",
  "Atk01_Hand_MFighter"];
const servedLocomotionReferences = [...servedMFighterRunAndWaitReferences, ...servedMFighterHandCombatWaitWalkAndTurnReferences];
const servedFamiliesPackage = packageWithAnimationFamilies(animationFamiliesDocument(servedLocomotionReferences));
const servedFamiliesWithMeleeAttacksPackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedLocomotionReferences,
  ...servedMFighterMeleeAttackReferences]));
const servedFamiliesWithoutAtk01HandPackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedLocomotionReferences,
  ...servedMFighterMeleeAttackReferences.filter(reference => reference.key !== "Atk01AnimName[0]")]));
const nativeActionFields = (meleeAttack: MeleeAttackAnimation) => {
  const action = meleeAttack.inspection().action;
  if (action.process === "untraced") throw new Error(`untraced action ${action.reason}`);
  return { action: action.action, attackState: "attackState" in action ? action.attackState : 0, targetHeld: action.targetHeld };
};
const nativeTickFields = ({ action, attackState, targetHeld }: ThrowEndNativeTickRow) => ({ action, attackState, targetHeld });
const waitTweenSeconds = 0.20000000298023224;
const fixtureClipFramesPerSecond = 60;
const runFrameAfterHalfSecondTweenedInAtTenthOfSecond = fixtureClipFramesPerSecond * (0.5 - turnRunAndWalkTweenSeconds);
const framesPerSecond = 60;
const localPlayer: WorldEntity = { id: "fixture-player", kind: "local-player", displayName: "Fixture player", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const resolved = (weaponType: number): WeaponAnimTypeRead => ({ status: "resolved", weaponType });

describe("local player UpdateMovementAnimation ticks on the native character", () => {
  let engine: NullEngine, scene: Scene, visual: CharacterVisual, locomotion: PawnLocomotionAnimation, weaponTypeRead: WeaponAnimTypeRead | null;
  const create = async (entity: WorldEntity, clipPreview?: NativeClipPreviewHub, localPlayerMeleeAttack?: MeleeAttackAnimation) => {
    visual = nativeCharacterFactory(new Map([["fixture", { asset: await nativeVisualFixture({ additionalClipNames: servedLocomotionClips }), clips: nativeVisualClips,
      localPlayerLocomotion: locomotion, ...(localPlayerMeleeAttack ? { localPlayerMeleeAttack } : {}) }]]), itemlessEquippedItemSource,
    unlistedActorMaterialPrograms, undefined, undefined, clipPreview)(scene, entity);
    await visual.ready;
  };
  const meleeAttackOnCurrentWeaponType = (pawnPackage = servedFamiliesPackage) => createMeleeAttackAnimation({ animationRates: undefined, pawnPackage, weaponType: () => weaponTypeRead, appRand: () => 0 });
  const frameAfterWaitTween = (seconds: number, rate = 1) => (seconds - waitTweenSeconds) * rate * framesPerSecond;
  beforeEach(() => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); weaponTypeRead = null;
    locomotion = createPawnLocomotionAnimation({ animationRates: undefined, pawnPackage: servedFamiliesPackage, weaponType: () => weaponTypeRead,
      runStart: () => npcRunsFromFirstTick });
  });
  afterEach(() => { vi.restoreAllMocks(); visual.dispose(); scene.dispose(); engine.dispose(); });

  it("keeps the construction clip and names pawn-weapon-type-unread until CurWeaponType is read, then Wait_Hand behind the float 0.2 tween, and Run_Hand once moving", async () => {
    await create(localPlayer);
    const channelZeroPlays = vi.spyOn(NativeActor.prototype, "play");
    visual.animation.update(0);
    visual.animation.setState("run");
    visual.animation.update(.1);
    expect(channelZeroPlays).not.toHaveBeenCalled();
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    expect(locomotion.inspection()).toMatchObject({ standingWait: { status: "gap", reason: "wait-anim-weapon-type-unread" },
      run: { status: "gap", reason: "run-anim-weapon-type-unread" } });
    expect(locomotion.inspection().namedGaps.map(gap => gap.name).slice(0, 2))
      .toEqual(["pawn-weapon-type-unread", "pawn-construction-clip-profile-wait-index-zero"]);
    visual.animation.setState("idle");
    weaponTypeRead = resolved(0);
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter", frame: 0, looping: true });
    visual.animation.update(.25);
    expect(visual.animation.playback?.frame).toBeCloseTo(frameAfterWaitTween(.25), 4);
    visual.animation.setState("run");
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_Hand_MFighter", frame: 0, looping: true });
  });

  it("retires the construction clip gap when the first stationary tick selects the Wait_Hand the profile idle alias already plays", async () => {
    visual = nativeCharacterFactory(new Map([["fixture", { asset: await nativeVisualFixture({ additionalClipNames: servedLocomotionClips }),
      clips: { ...nativeVisualClips, idle: "Wait_Hand_MFighter" }, localPlayerLocomotion: locomotion }]]), itemlessEquippedItemSource,
    unlistedActorMaterialPrograms)(scene, localPlayer);
    await visual.ready;
    weaponTypeRead = resolved(0);
    const channelZeroPlays = vi.spyOn(NativeActor.prototype, "play");
    visual.animation.update(0);
    expect(channelZeroPlays).not.toHaveBeenCalled();
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter", looping: true });
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).not.toContain("pawn-construction-clip-profile-wait-index-zero");
  });

  it("retires the construction clip gap when the death clip takes channel 0 before the weapon type is read", async () => {
    await create(localPlayer);
    visual.animation.update(0);
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).toContain("pawn-construction-clip-profile-wait-index-zero");
    visual.setEntity({ ...localPlayer, health: 0 });
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.death, looping: false });
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).not.toContain("pawn-construction-clip-profile-wait-index-zero");
  });

  it("retires the construction clip gap when a previewed clip takes channel 0", async () => {
    const clipPreview = createNativeClipPreviewHub();
    await create(localPlayer, clipPreview);
    expect(clipPreview.play(localPlayer.id, nativeVisualClips.attack, { rate: 1, tweenSeconds: 0, loop: false, followedBy: null })).toBeNull();
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).not.toContain("pawn-construction-clip-profile-wait-index-zero");
  });

  it("switches Run[w] mid-run without restarting the same Run[w], and forces Wait[w] on the first stationary tick", async () => {
    await create(localPlayer);
    weaponTypeRead = resolved(0);
    visual.animation.setState("run");
    visual.animation.update(0);
    visual.animation.update(.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_Hand_MFighter", frame: runFrameAfterHalfSecondTweenedInAtTenthOfSecond });
    weaponTypeRead = resolved(1);
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_1HS_MFighter", frame: 0, looping: true });
    visual.animation.update(.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_1HS_MFighter", frame: runFrameAfterHalfSecondTweenedInAtTenthOfSecond });
    visual.animation.setState("idle");
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_1HS_MFighter", frame: 0, looping: true });
  });

  it("waits on AtkWait_Hand after an accepted attack by the local player until AutoAttackStop, then on Wait_Hand", async () => {
    const listeners = new Set<(event: WorldEvent) => void>();
    const emit = (event: WorldEvent) => { for (const listener of listeners) listener(event); };
    const stopFollowing = followPawnLocomotionServerInputs({ subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } },
      [], localPlayer.id, locomotion);
    await create(localPlayer);
    weaponTypeRead = resolved(0);
    visual.animation.update(0);
    emit({ type: "attack", attackerId: localPlayer.id, targetId: "monster-1", flags: 0, soulshot: false });
    visual.animation.setState("attack");
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.attack, looping: false });
    visual.animation.update(2.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.attack, looping: false });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "AtkWait_Hand_MFighter", frame: 0, looping: true });
    visual.animation.update(.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: "AtkWait_Hand_MFighter" });
    emit({ type: "auto-attack-stop", entityId: localPlayer.id });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter", frame: 0 });
    stopFollowing();
  });

  it("saves the yaw while the attack clip holds channel 0, so the attack's facing change ends on AtkWait_Hand and not on Turn[w]", async () => {
    await create(localPlayer);
    weaponTypeRead = resolved(0);
    visual.animation.update(0);
    locomotion.setCombatStance(true);
    visual.animation.setState("attack");
    visual.root.rotation.y += Math.PI / 2;
    visual.animation.update(.1);
    visual.animation.update(2);
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "AtkWait_Hand_MFighter", frame: 0, looping: true });
    expect(locomotion.inspection().turn).toBeNull();
  });

  it("runs UpdateMovementAnimation before the action completes, so the completion frame of a turning cast fires no TurnAnimName[w]", async () => {
    const clipPreview = createNativeClipPreviewHub();
    await create(localPlayer, clipPreview);
    weaponTypeRead = resolved(0);
    visual.animation.update(0);
    expect(clipPreview.play(localPlayer.id, nativeVisualClips.attack, { rate: 1, tweenSeconds: 0, loop: false, followedBy: null })).toBeNull();
    visual.animation.update(.5);
    const channelZeroPlays = vi.spyOn(NativeActor.prototype, "play");
    visual.root.rotation.y += Math.PI / 2;
    visual.animation.update(2);
    expect(clipPreview.previewClock(localPlayer.id)).toMatchObject({ clip: nativeVisualClips.attack, completed: true });
    expect(channelZeroPlays).not.toHaveBeenCalled();
    expect(locomotion.inspection().turn).toBeNull();
    visual.animation.update(0);
    expect(channelZeroPlays.mock.calls.map(([clip]) => clip)).toEqual(["Wait_Hand_MFighter"]);
    expect(locomotion.inspection().turn).toBeNull();
  });

  it("holds the attack action gate for a WT_BOW attack that plays no clip on every tick, so a stationary facing change fires no TurnAnimName[w]", async () => {
    const meleeAttack = meleeAttackOnCurrentWeaponType();
    await create(localPlayer, undefined, meleeAttack);
    weaponTypeRead = resolved(0);
    visual.animation.update(0);
    visual.animation.update(.1);
    weaponTypeRead = resolved(servedMFighterWeaponTypes.WT_BOW);
    const channelZeroPlays = vi.spyOn(NativeActor.prototype, "play");
    visual.animation.setState("attack");
    expect(meleeAttack.inspection().last).toMatchObject({ status: "gap" });
    visual.root.rotation.y += Math.PI / 2;
    for (let tick = 0; tick < 4; tick += 1) visual.animation.update(.1);
    expect(channelZeroPlays).not.toHaveBeenCalled();
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter", looping: true });
    expect(locomotion.inspection()).toMatchObject({ turn: null, elapsedMoveSeconds: 0 });
    expect(meleeAttack.inspection().action).toEqual({ process: "untraced", reason: "melee-attack-bow-action-unported" });
  });

  it("holds the attack action gate for an unresolved weapon type on every tick until the next requested state, with the action untraced", async () => {
    const meleeAttack = meleeAttackOnCurrentWeaponType();
    await create(localPlayer, undefined, meleeAttack);
    weaponTypeRead = resolved(0);
    visual.animation.setState("run");
    visual.animation.update(0);
    weaponTypeRead = { status: "unresolved", reason: "skill-anim-hand-slot-undecoded:8" };
    const channelZeroPlays = vi.spyOn(NativeActor.prototype, "play");
    visual.animation.setState("attack");
    for (let tick = 0; tick < 4; tick += 1) visual.animation.update(.1);
    expect(meleeAttack.inspection().action).toEqual({ process: "untraced", reason: "skill-anim-hand-slot-undecoded:8" });
    expect(locomotion.inspection()).toMatchObject({ standingWait: null, elapsedMoveSeconds: 0 });
    expect(channelZeroPlays).not.toHaveBeenCalled();
    weaponTypeRead = resolved(0);
    visual.animation.setState("idle");
    visual.animation.update(0);
    expect(channelZeroPlays.mock.calls.map(([clip]) => clip)).toEqual(["Wait_Hand_MFighter"]);
  });

  it("holds the WT_THROW gate through the updates that run attack states 1, 4 and 6 with no attack clip on channel 0, so the fourth update's UpdateMovementAnimation owns channel 0 and the target clears in it", async () => {
    const meleeAttack = meleeAttackOnCurrentWeaponType();
    await create(localPlayer, undefined, meleeAttack);
    weaponTypeRead = resolved(0);
    visual.animation.setState("run");
    visual.animation.update(0);
    visual.animation.update(.5);
    weaponTypeRead = resolved(servedMFighterWeaponTypes.WT_THROW);
    const channelZeroPlays = vi.spyOn(NativeActor.prototype, "play");
    visual.animation.setState("attack");
    const [stateFourTick, stateSixTick, actionClearedTick, targetClearedTick] = throwEndTa1.throwRunsAfterEachNativeTick["throw-1"];
    expect(nativeActionFields(meleeAttack)).toEqual(throwEndTa1.throwOnAttackReturn);
    visual.root.rotation.y += Math.PI / 2;
    for (const heldTick of [stateFourTick, stateSixTick, actionClearedTick]) {
      visual.animation.update(.1);
      expect(nativeActionFields(meleeAttack)).toEqual(nativeTickFields(heldTick!));
      expect(locomotion.inspection()).toMatchObject({ standingWait: null, turn: null, elapsedMoveSeconds: 0 });
    }
    visual.animation.update(.1);
    expect(nativeActionFields(meleeAttack)).toEqual(nativeTickFields(targetClearedTick!));
    expect(locomotion.inspection()).toMatchObject({ standingWait: { status: "keep-current", key: "WaitAnimName[6]", cause: "none-name" }, turn: null });
    expect(channelZeroPlays).not.toHaveBeenCalled();
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_Hand_MFighter", looping: true });
  });

  it("starts the drawn sword clip in the first update's state 1 after that update's UpdateMovementAnimation, as tick 1261 does, and clears action and target together on the tick UpdateMovementAnimation replaces the finished clip", async () => {
    const meleeAttack = meleeAttackOnCurrentWeaponType(servedFamiliesWithMeleeAttacksPackage);
    await create(localPlayer, undefined, meleeAttack);
    weaponTypeRead = resolved(0);
    visual.animation.update(0);
    visual.animation.update(.3);
    const channelZeroPlays = vi.spyOn(NativeActor.prototype, "play");
    visual.animation.setState("attack");
    expect(nativeActionFields(meleeAttack)).toEqual(throwEndTa1.swordOnAttackReturn);
    expect(channelZeroPlays).not.toHaveBeenCalled();
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter", looping: true });
    visual.animation.update(.1);
    const { nActionProcessLeave } = throwEndTa1.swordFirstNativeTick;
    expect(nativeActionFields(meleeAttack)).toEqual({ action: nActionProcessLeave.action, attackState: nActionProcessLeave.attackState,
      targetHeld: nActionProcessLeave.targetHeld });
    expect(meleeAttack.inspection().action).toEqual({ process: "SwordAttackProcess", action: 1, attackState: 3, clip: "Atk01_Hand_MFighter", attackShotCount: 0,
      targetHeld: true });
    expect(channelZeroPlays.mock.calls.map(([clip]) => clip)).toEqual(["Atk01_Hand_MFighter"]);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Atk01_Hand_MFighter", frame: 0, looping: false });
    visual.animation.update(2.1);
    expect(meleeAttack.inspection().action).toMatchObject({ action: 1, targetHeld: true });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter", looping: true });
    expect(nativeActionFields(meleeAttack)).toEqual(throwEndTa1.swordActionStop.after);
  });

  it("holds the gate through the first update when a None sword name stops the action there, so the second update's UpdateMovementAnimation owns channel 0", async () => {
    const meleeAttack = meleeAttackOnCurrentWeaponType(servedFamiliesWithoutAtk01HandPackage);
    await create(localPlayer, undefined, meleeAttack);
    weaponTypeRead = resolved(0);
    visual.animation.setState("run");
    visual.animation.update(0);
    const channelZeroPlays = vi.spyOn(NativeActor.prototype, "play");
    visual.animation.setState("attack");
    expect(meleeAttack.inspection().last).toBeNull();
    expect(nativeActionFields(meleeAttack)).toEqual(throwEndTa1.swordOnAttackReturn);
    visual.animation.update(0);
    expect(meleeAttack.inspection().last).toMatchObject({ status: "keep-current", nextState: "action-stopped" });
    expect(meleeAttack.inspection().action).toEqual({ process: "none", action: 0, targetHeld: false });
    expect(channelZeroPlays).not.toHaveBeenCalled();
    visual.animation.update(0);
    expect(channelZeroPlays.mock.calls.map(([clip]) => clip)).toEqual(["Wait_Hand_MFighter"]);
  });

  it("fires the sword AttackShot and none for the WT_THROW action 7, whose channel 0 keeps the run clip", async () => {
    const meleeAttack = meleeAttackOnCurrentWeaponType(servedFamiliesWithMeleeAttacksPackage);
    await create(localPlayer, undefined, meleeAttack);
    const attacker: WorldEntity = { ...localPlayer, animation: "attack", animationSequence: 1 };
    const combat = createSpawnedActorCombatSounds({ mixer: { startVoice: () => null, stopOwner() {} }, pawnSounds: nativePawnSoundLedger({ stopOwner() {} }),
      appRand: () => 0, actor: entityId => entityId === attacker.id ? { entity: attacker, sounds: null, attackVoice: null, weaponType: weaponTypeRead } : null,
      clipEvents: () => fighterAttackEvents, clipClock: () => visual.sourceClock(), location: () => null, listener: () => null });
    const attackShotsAfterAttack = () => {
      combat.recordAttack({ type: "attack", attackerId: attacker.id, targetId: "monster-1", flags: 0, soulshot: false });
      visual.animation.setState("attack", true);
      for (let tick = 0; tick < 10; tick += 1) { combat.update(); visual.animation.update(.1); }
      combat.update();
      return combat.inspection().recent.filter(record => record.notify.includes("AttackShot")).length;
    };
    weaponTypeRead = resolved(servedMFighterWeaponTypes.WT_HAND);
    visual.animation.setState("run");
    visual.animation.update(0);
    expect(attackShotsAfterAttack()).toBe(1);
    visual.animation.setState("run");
    visual.animation.update(0);
    weaponTypeRead = resolved(servedMFighterWeaponTypes.WT_THROW);
    const attackShotsBeforeThrow = combat.inspection().recent.filter(record => record.notify.includes("AttackShot")).length;
    expect(attackShotsAfterAttack() - attackShotsBeforeThrow).toBe(throwEndTa1.attackShotOrHitDuringThrow);
    expect(meleeAttack.inspection().last).toMatchObject({ status: "keep-current", process: "ThrowAttackProcess" });
    combat.dispose();
  });

  it("ends a skill cast into the next UpdateMovementAnimation tick, so combat stance plays AtkWait_Hand once and not the post-wait follower", async () => {
    const clipPreview = createNativeClipPreviewHub();
    await create(localPlayer, clipPreview);
    weaponTypeRead = resolved(0);
    visual.animation.setState("run");
    visual.animation.update(.5);
    visual.animation.setState("idle");
    expect(clipPreview.play(localPlayer.id, nativeVisualClips.attack, { rate: 1, tweenSeconds: 0, loop: false,
      followedBy: { clip: "Wait_Hand_MFighter", rate: 1, tweenSeconds: 0 } })).toBeNull();
    locomotion.setCombatStance(true);
    const channelZeroPlays = vi.spyOn(NativeActor.prototype, "play");
    visual.animation.update(1);
    expect(channelZeroPlays).not.toHaveBeenCalled();
    expect(locomotion.inspection().elapsedMoveSeconds).toBe(0);
    visual.animation.update(1.1);
    expect(channelZeroPlays).not.toHaveBeenCalled();
    visual.animation.update(0);
    expect(channelZeroPlays.mock.calls.map(([clip]) => clip)).toEqual(["AtkWait_Hand_MFighter"]);
    expect(visual.animation.playback).toMatchObject({ activeClip: "AtkWait_Hand_MFighter", frame: 0, looping: true });
    expect(clipPreview.previewClock(localPlayer.id)).toMatchObject({ clip: nativeVisualClips.attack, completed: true });
  });

  it("turns on TurnAnimName[w] while the pawn yaw changes by more than 1 heading unit per millisecond, then waits again", async () => {
    await create(localPlayer);
    weaponTypeRead = resolved(0);
    visual.animation.update(.1);
    visual.root.rotation.y += .05;
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Walk_Hand_MFighter", frame: 0, looping: true });
    expect(locomotion.inspection().turn).toEqual({ status: "play", key: "TurnAnimName[0]", clip: "Walk_Hand_MFighter" });
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter", frame: 0 });
  });

  it("plays the wait at a served moveMultiplier and changes only the rate when the multiplier changes", async () => {
    await create(localPlayer);
    weaponTypeRead = resolved(0);
    locomotion.setServedMoveMultiplier(1.5);
    visual.animation.update(0);
    visual.animation.update(.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter" });
    expect(visual.animation.playback?.frame).toBeCloseTo(frameAfterWaitTween(.5, 1.5), 4);
    locomotion.setServedMoveMultiplier(1);
    visual.animation.update(0);
    visual.animation.update(.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter" });
    expect(visual.animation.playback?.frame).toBeCloseTo(frameAfterWaitTween(.5, 1.5) + .5 * framesPerSecond, 4);
  });

  it("keeps the current sequence for the WT_THROW None names and while the weapon type is a gap", async () => {
    await create(localPlayer);
    weaponTypeRead = resolved(0);
    visual.animation.setState("run");
    visual.animation.update(0);
    visual.animation.update(.5);
    weaponTypeRead = resolved(6);
    visual.animation.setState("idle");
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_Hand_MFighter", frame: runFrameAfterHalfSecondTweenedInAtTenthOfSecond });
    weaponTypeRead = { status: "unresolved", reason: "skill-anim-hand-slot-undecoded:8" };
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_Hand_MFighter", frame: runFrameAfterHalfSecondTweenedInAtTenthOfSecond });
    visual.animation.setState("run");
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_Hand_MFighter", frame: runFrameAfterHalfSecondTweenedInAtTenthOfSecond });
    expect(locomotion.inspection().run).toEqual({ status: "gap", reason: "skill-anim-hand-slot-undecoded:8" });
  });

  it("leaves another pawn on its profile clips", async () => {
    await create({ ...localPlayer, id: "fixture-npc", kind: "npc" });
    weaponTypeRead = resolved(1);
    visual.animation.setState("run");
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run });
    expect(locomotion.inspection().run).toBeNull();
  });
});
