import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { nativeCharacterFactory, type PawnMeleeAttack, type SpawnedPawnAnimationInputs } from "../../src/assets/native/NativeCharacterVisual";
import type { NativeActorClock } from "../../src/assets/native/nativeActorChannelZero";
import { createNativeClipPreviewHub, type NativeClipPreviewHub } from "../../src/assets/native/nativeClipPreview";
import type { MeleeAttackChannelZeroStep, MeleeAttackNativeTick } from "../../src/animation/meleeAttackAnimation";
import { idleMeleeAttackAction, type PawnNativeActionState } from "../../src/animation/meleeAttackAction";
import type { AttackPlayAnimPacing } from "../../src/animation/meleeAttackPlayRate";
import type { NativeActionCuePlayer } from "../../src/audio/nativeActionCuePreview";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { WorldEntity } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualFixture, nativeVisualFixtureFramesPerSecond, nativeVisualTweenZeroOneShotSecondsAfterOneUpdate, nativeVisualTweenZeroOneShotStartFrame,
  nativeVisualTweenZeroOneShotStartSeconds } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { createPawnEquipmentApplyQueue } from "../../src/assets/native/pawnEquipmentApplyQueue";
import { ordinaryGroundWaitTweenSeconds } from "../../src/animation/pawnMovementAnimationRates";
import type { PawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { bareHandedLocalPlayerLocomotion, bareHandedSpawnedPawns, withNativeVisualHandFamilies } from "./support/nativeVisualPawnLocomotionFixture";

const localPlayer: WorldEntity = { id: "fixture-player", kind: "local-player", displayName: "Fixture player", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const untracedAction: PawnNativeActionState = { process: "untraced", reason: "fixture-action" };
const untracedStep: MeleeAttackChannelZeroStep = { action: untracedAction, clipToPlay: null };
const unservedPacing: AttackPlayAnimPacing = { status: "unserved", missingInputs: ["attack-anim-rate-unserved"] };
const swordStateThreeStep = (clip: string, pacing: AttackPlayAnimPacing = unservedPacing): MeleeAttackChannelZeroStep =>
  ({ action: { process: "SwordAttackProcess", action: 1, attackState: 3, clip, attackShotCount: 1, targetHeld: true }, clipToPlay: { clip, pacing } });
const actionStoppedStep: MeleeAttackChannelZeroStep = { action: { process: "none", action: 0, targetHeld: false }, clipToPlay: null };

describe("local player melee attack on the native character", () => {
  let engine: NullEngine, scene: Scene, visual: CharacterVisual, locomotion: PawnLocomotionAnimation;
  const tickSteps: MeleeAttackChannelZeroStep[] = [];
  const runOnAttack = vi.fn();
  const tickNativeActionProcess = vi.fn((_tick: MeleeAttackNativeTick) => tickSteps.shift() ?? untracedStep);
  const cueStarts = vi.fn((_clock: NativeActorClock) => undefined);
  const cueAdvances = vi.fn((_previous: NativeActorClock, _current: NativeActorClock) => undefined);
  const cuePlayer: NativeActionCuePlayer = { start: cueStarts, advance: cueAdvances, dispose() {} };
  const noteChannelZeroClipStarted = vi.fn((_clip: string) => undefined);
  const meleeAttack: PawnMeleeAttack = { runOnAttack, action: () => idleMeleeAttackAction, tickNativeActionProcess, runMagicCancel: vi.fn(), noteChannelZeroClipStarted };
  const create = async (entity: WorldEntity, clipPreview?: NativeClipPreviewHub) => {
    const asset = withNativeVisualHandFamilies(await nativeVisualFixture());
    const bareHanded = bareHandedSpawnedPawns().inputs;
    locomotion = bareHandedLocalPlayerLocomotion(asset);
    const spawnedPawns: SpawnedPawnAnimationInputs = { locomotionOfPawn: (entityId, families, animationRates) =>
      ({ ...bareHanded.locomotionOfPawn(entityId, families, animationRates), meleeAttack }) };
    visual = nativeCharacterFactory(new Map([["fixture", { asset, localPlayerAnimationOwners: { locomotion, meleeAttack,
      equipmentApply: createPawnEquipmentApplyQueue("user-pawn") } }]]),
      itemlessEquippedItemSource, unlistedActorMaterialPrograms, undefined, { bindActor: () => cuePlayer }, clipPreview, spawnedPawns)(scene, entity);
    await visual.ready;
    visual.animation.update(0); visual.animation.update(ordinaryGroundWaitTweenSeconds);
    for (const spy of [runOnAttack, tickNativeActionProcess, cueStarts, cueAdvances, noteChannelZeroClipStarted]) spy.mockClear();
  };
  const ticksSeen = () => tickNativeActionProcess.mock.calls.map(([tick]) => ({ clip: tick.clip, replacedSinceAttackEvent: tick.replacedSinceAttackEvent }));
  beforeEach(() => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    tickSteps.length = 0;
    for (const spy of [runOnAttack, tickNativeActionProcess, cueStarts, cueAdvances, noteChannelZeroClipStarted]) spy.mockClear();
  });
  afterEach(() => { visual.dispose(); scene.dispose(); engine.dispose(); });

  it("keeps channel 0 at the attack event and starts the drawn clip on the first update after its advance, at the clip's start frame, then returns to the served wait on the next pawn tick", async () => {
    await create(localPlayer);
    visual.animation.update(.5);
    tickSteps.push(swordStateThreeStep(nativeVisualClips.run));
    visual.animation.setState("attack");
    expect(tickNativeActionProcess).toHaveBeenCalledTimes(1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, frame: 30, looping: true });
    visual.animation.update(.1);
    expect(ticksSeen().at(-1)).toEqual({ clip: nativeVisualClips.idle, replacedSinceAttackEvent: false });
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, frame: nativeVisualTweenZeroOneShotStartFrame, looping: false });
    expect(noteChannelZeroClipStarted.mock.calls).toEqual([[nativeVisualClips.run]]);
    visual.animation.update(10); visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    expect(noteChannelZeroClipStarted.mock.calls).toEqual([[nativeVisualClips.run], [nativeVisualClips.idle]]);
    visual.animation.setState("attack", true);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    expect(runOnAttack).toHaveBeenCalledTimes(2);
  });

  it("restarts the drawn clip on the first update of a repeated attack even when the earlier attack clip completes in that update", async () => {
    await create(localPlayer);
    tickSteps.push(swordStateThreeStep(nativeVisualClips.run));
    visual.animation.setState("attack");
    visual.animation.update(.1);
    visual.animation.update(.5);
    visual.animation.setState("attack", true);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, frame: nativeVisualTweenZeroOneShotSecondsAfterOneUpdate(.5) * nativeVisualFixtureFramesPerSecond,
      looping: false });
    tickSteps.push(swordStateThreeStep(nativeVisualClips.run));
    visual.animation.update(.6);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, frame: nativeVisualTweenZeroOneShotStartFrame, looping: false, playing: true });
  });

  it("plays the drawn clip at the served PlayAnim rate after its tween, and at the source rate with no tween while the rate is unserved", async () => {
    await create(localPlayer);
    tickSteps.push(swordStateThreeStep(nativeVisualClips.run, { status: "served", attackRate: 2, rate: 2, tweenSeconds: .1 }));
    visual.animation.setState("attack");
    visual.animation.update(.1);
    visual.animation.update(.05);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, frame: 0 });
    visual.animation.update(.1);
    expect(visual.animation.playback?.frame).toBeCloseTo(.05 * 2 * 60, 6);
    tickSteps.push(swordStateThreeStep(nativeVisualClips.run));
    visual.animation.setState("attack", true);
    visual.animation.update(.1);
    visual.animation.update(.1);
    expect(visual.animation.playback?.frame).toBe(nativeVisualTweenZeroOneShotSecondsAfterOneUpdate(.1) * nativeVisualFixtureFramesPerSecond);
  });

  it("reads GetAtkShotNum from the loaded model's served clip listing: 0 for a listed clip without AttackShot notifies and -1 for a clip it lacks", async () => {
    await create(localPlayer);
    visual.animation.setState("attack");
    visual.animation.update(.1);
    const tick = tickNativeActionProcess.mock.calls.at(-1)![0];
    expect(tick.attackShotCountOfClip(nativeVisualClips.run)).toBe(0);
    expect(tick.attackShotCountOfClip("Atk01_Dual_MFighter")).toBe(-1);
  });

  it("starts the attack clip's cues on the first update and advances them from the next one, one update later than an event start", async () => {
    await create(localPlayer);
    tickSteps.push(swordStateThreeStep(nativeVisualClips.run));
    cueStarts.mockClear();
    visual.animation.setState("attack");
    expect(cueStarts).not.toHaveBeenCalled();
    visual.animation.update(.1);
    expect(cueAdvances.mock.calls.at(-1)?.map(clock => clock.clip)).toEqual([nativeVisualClips.idle, nativeVisualClips.idle]);
    expect(cueStarts.mock.calls.map(([clock]) => ({ clip: clock.clip, elapsedSeconds: clock.elapsedSeconds }))).toEqual([{ clip: nativeVisualClips.run, elapsedSeconds: nativeVisualTweenZeroOneShotStartSeconds }]);
    visual.animation.update(.1);
    const [previous, current] = cueAdvances.mock.calls.at(-1)!;
    expect([previous.clip, previous.elapsedSeconds, current.clip]).toEqual([nativeVisualClips.run, nativeVisualTweenZeroOneShotStartSeconds, nativeVisualClips.run]);
    expect(current.elapsedSeconds).toBe(nativeVisualTweenZeroOneShotSecondsAfterOneUpdate(.1));
  });

  it("tells the action process when a skill clip took channel 0 between the attack event and the first update, so state 1 plays nothing", async () => {
    const clipPreview = createNativeClipPreviewHub();
    await create(localPlayer, clipPreview);
    tickSteps.push(actionStoppedStep, untracedStep, swordStateThreeStep(nativeVisualClips.run));
    visual.animation.setState("attack");
    expect(clipPreview.play(localPlayer.id, nativeVisualClips.attack, { rate: 1, tweenSeconds: 0, loop: false })).toBeNull();
    visual.animation.update(.1);
    expect(ticksSeen()).toEqual([{ clip: nativeVisualClips.attack, replacedSinceAttackEvent: true }]);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.attack, looping: false });
    visual.animation.update(.5);
    visual.animation.setState("attack", true);
    visual.animation.update(.1);
    expect(ticksSeen().at(-1)).toEqual({ clip: nativeVisualClips.attack, replacedSinceAttackEvent: false });
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, frame: nativeVisualTweenZeroOneShotStartFrame });
  });

  it("keeps the attack action when an ExPlayAnimation clip takes channel 0 before the first update, as OnPlayAnimation runs no NActionStop, so state 1 draws over it (RW16-4 q4.json de0d3bf2)", async () => {
    await create(localPlayer);
    tickSteps.push(swordStateThreeStep(nativeVisualClips.run));
    visual.animation.setState("attack");
    locomotion.playAnimation(0, nativeVisualClips.attack);
    visual.animation.update(.1);
    expect(ticksSeen()).toEqual([{ clip: nativeVisualClips.attack, replacedSinceAttackEvent: false }]);
    expect(noteChannelZeroClipStarted.mock.calls).toEqual([[nativeVisualClips.attack], [nativeVisualClips.run]]);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, frame: nativeVisualTweenZeroOneShotStartFrame, looping: false });
  });

  it("hands channel 0 from a playing attack clip or a skill clip back to the next movement update, which plays the served wait (RW12-1 case f)", async () => {
    const clipPreview = createNativeClipPreviewHub();
    await create(localPlayer, clipPreview);
    tickSteps.push(swordStateThreeStep(nativeVisualClips.run));
    visual.animation.setState("attack");
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, looping: false });
    clipPreview.releaseChannelZeroToMovementUpdate(localPlayer.id);
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    expect(clipPreview.play(localPlayer.id, nativeVisualClips.attack, { rate: 1, tweenSeconds: 0, loop: true })).toBeNull();
    clipPreview.releaseChannelZeroToMovementUpdate(localPlayer.id);
    expect(clipPreview.previewing(localPlayer.id)).toBeNull();
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
  });

  it("keeps the current sequence at the attack event and while the attack plays nothing", async () => {
    await create(localPlayer);
    visual.animation.update(.5);
    visual.animation.setState("attack");
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, frame: 30, looping: true });
  });

  it("runs a spawned pawn's attack through the melee owner its pawn inputs give, with no profile attack clip", async () => {
    await create({ ...localPlayer, id: "fixture-npc", kind: "npc" });
    tickSteps.push(swordStateThreeStep(nativeVisualClips.run));
    visual.animation.setState("attack");
    expect(runOnAttack).toHaveBeenCalledTimes(1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, frame: nativeVisualTweenZeroOneShotStartFrame, looping: false });
  });
});
