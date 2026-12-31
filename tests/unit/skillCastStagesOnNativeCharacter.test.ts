import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { wireSkillCastAnimation, type SkillCastAnimationWiring } from "../../src/animation/skillCastAnimationWiring";
import { skillCastFixedInnerSliceAnimEndBeforeDueUnverifiedGap } from "../../src/animation/skillCastSchedule";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import type { NativeClipTiming } from "../../src/assets/package/nativeClipPlayback";
import { createNativeClipPreviewHub } from "../../src/assets/native/nativeClipPreview";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualClipTiming, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { animationFamiliesDocument, packageWithAnimationFamilies } from "./support/nativeAnimationFamiliesFixture";
import { servedIceBoltMagicType } from "./support/servedIceBoltClipsFixture";
import { servedPowerStrikeMagicType } from "./support/servedSpecialAttackClipFixture";
import { sandboxCasterContext, servedSkillWithoutHitOffsetAgent } from "./support/skillCastCasterFixture";
import { bareHandedMeleeAttack, withNativeVisualHandFamilies } from "./support/nativeVisualPawnLocomotionFixture";
import { createPawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import { castSpeedRateOfCaseRow1177CastSpeed1 } from "./support/rw7CastTimingCases";

const initial: WorldEntity = { id: "fixture-player", kind: "local-player", displayName: "Fixture player", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle", equipment: { "body-part:7": 7826 } };
const fixtureAttackShotClipSeconds = 1;
const fixtureAttackShot = { animationSet: "Fixture.Fixture_anim", clip: nativeVisualClips.attack, function: "None", normalizedTime: .5,
  object: "Fixture.AnimNotify_AttackShotFixture", properties: {}, sound: null, sourceFrames: 60, sourceRate: 30, timeSeconds: fixtureAttackShotClipSeconds,
  timingBasis: "source normalized notification time * (NumFrames / Rate)", type: "AnimNotify_AttackShot" };
const lastKeyClipTiming = { durationSeconds: 28 / 15, frameCount: 28 };
const lastKeyNormalizedTime = Math.fround(27 / 28);
const lastKeyAttackShot = { ...fixtureAttackShot, normalizedTime: lastKeyNormalizedTime, sourceFrames: lastKeyClipTiming.frameCount, sourceRate: 15,
  timeSeconds: lastKeyNormalizedTime * lastKeyClipTiming.durationSeconds };
const untargetedFixtureCast = { type: "skill-cast", casterId: initial.id, skillId: 3, level: 1, hitTimeMilliseconds: 1200 } as const satisfies WorldEvent;
const fixtureCast = { ...untargetedFixtureCast, targetId: "fixture-target" } as const satisfies WorldEvent;
const fixtureFamilyReference = (key: string, clip: string) => ({ key, reference: clip, status: "exact", matchingExportedClips: [{ name: clip }] });
const fixtureFamilyReferences = [
  fixtureFamilyReference("SpAtk01AnimName[1]", nativeVisualClips.attack), fixtureFamilyReference("WaitAnimName[1]", nativeVisualClips.idle),
  fixtureFamilyReference("CastMidAnimName[1]", nativeVisualClips.run), fixtureFamilyReference("CastEndAnimName[1]", nativeVisualClips.death),
  fixtureFamilyReference("MagicThrowAnimName[1]", nativeVisualClips.attack), fixtureFamilyReference("RunAnimName[1]", nativeVisualClips.run),
];
const fixtureSlicedCast = { ...fixtureCast, skillId: 1184, hitTimeMilliseconds: 4000 } as const satisfies WorldEvent;
const frameSeconds = 1 / 30;

async function settle() {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
}

describe("skill cast stages driven by a native character", () => {
  let engine: NullEngine, scene: Scene, visualToDispose: CharacterVisual | null, wiringToRelease: SkillCastAnimationWiring | null, magicType = servedPowerStrikeMagicType, token = "S";
  const listeners: ((event: WorldEvent) => void)[] = [];
  beforeEach(() => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); visualToDispose = null; wiringToRelease = null;
  });
  afterEach(() => {
    wiringToRelease?.release(); listeners.length = 0; magicType = servedPowerStrikeMagicType; token = "S"; visualToDispose?.dispose(); scene.dispose(); engine.dispose();
  });

  async function wireCasterCharacter(attackShot = fixtureAttackShot, clipTiming: NativeClipTiming = nativeVisualClipTiming) {
    const hub = createNativeClipPreviewHub(), asset = await nativeVisualFixture({ clipTiming });
    const assetWithAttackShot = withNativeVisualHandFamilies({ ...asset, manifest: { ...asset.manifest, animationEvents: [attackShot] } },
      fixtureFamilyReferences);
    const swordLocomotion = createPawnLocomotionAnimation({ families: memoizedAnimationFamilyClipsOrFailure(assetWithAttackShot),
      weaponType: () => ({ status: "resolved", weaponType: 1 }), runStart: () => npcRunsFromFirstTick, animationRates: undefined });
    const casterVisual = nativeCharacterFactory(new Map([["fixture", { asset: assetWithAttackShot, localPlayerAnimationOwners: { locomotion: swordLocomotion,
      meleeAttack: bareHandedMeleeAttack(memoizedAnimationFamilyClipsOrFailure(assetWithAttackShot)) } }]]),
      itemlessEquippedItemSource, unlistedActorMaterialPrograms, undefined, undefined, hub)(scene, initial);
    visualToDispose = casterVisual;
    await casterVisual.ready;
    const casterWiring = wireSkillCastAnimation({ casterId: initial.id,
      casterPackage: packageWithAnimationFamilies(animationFamiliesDocument(fixtureFamilyReferences)), casterEquipment: () => initial.equipment,
      tables: { animationTokenOfSkill: () => Promise.resolve({ status: "resolved", token }), magicTypeOfSkill: () => Promise.resolve({ status: "resolved", magicType }),
        hitOffsetAgentOfSkill: servedSkillWithoutHitOffsetAgent, handnessOfItem: () => Promise.resolve({ status: "listed", record: { tag: 0, handness: 1, addBone: 0 } }) }, clips: hub, ...sandboxCasterContext() });
    wiringToRelease = casterWiring;
    casterWiring.setServedCastSpeedRate(castSpeedRateOfCaseRow1177CastSpeed1);
    casterWiring.followSkillCasts({ subscribe: listener => { listeners.push(listener); return () => undefined; } });
    return { visual: casterVisual, wiring: casterWiring };
  }

  async function castAndRunFrames(cast: WorldEvent, frames = 120, shownClips: string[] = [], attackShot = fixtureAttackShot, clipTiming: NativeClipTiming = nativeVisualClipTiming) {
    const caster = await wireCasterCharacter(attackShot, clipTiming);
    for (const listener of listeners) listener(cast);
    await settle();
    for (let frame = 0; frame < frames; frame += 1) {
      caster.visual.animation.update(frameSeconds); caster.wiring.update(frameSeconds);
      const shownClip = caster.visual.animation.playback?.activeClip ?? "";
      if (shownClips.at(-1) !== shownClip) shownClips.push(shownClip);
    }
    const schedule = caster.wiring.inspection().schedule;
    if (schedule?.status !== "scheduled") throw new Error(`Fixture cast was not scheduled: ${JSON.stringify(schedule)}`);
    return { ...caster, transitions: schedule.transitions };
  }

  it("records init, the AttackShot Finalize and the slice end before the pawn owner's served wait replaces the skill clip", async () => {
    const { transitions, visual } = await castAndRunFrames(fixtureCast);
    expect(transitions.map(transition => transition.kind === "ended" ? transition.reason : transition.kind)).toEqual(["init", "shot", "slice-end"]);
    expect(transitions[1]).toMatchObject({ kind: "shot", pending: 2 });
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
  });

  it("records the shot with stage 2 and the slice end when the AttackShot sits on the last key, above the float32 pose end of 28 frames at rate 15 (RW-7 q6)", async () => {
    const poseEndSeconds = Math.fround(lastKeyClipTiming.durationSeconds * (lastKeyClipTiming.frameCount - 1) / lastKeyClipTiming.frameCount);
    expect(poseEndSeconds).toBeLessThan(lastKeyAttackShot.timeSeconds);
    const { transitions } = await castAndRunFrames(fixtureCast, 120, [], lastKeyAttackShot, lastKeyClipTiming);
    expect(transitions.map(transition => transition.kind === "ended" ? transition.reason : transition.kind)).toEqual(["init", "shot", "slice-end"]);
    expect(transitions[1]).toMatchObject({ kind: "shot", pending: 2, notifyClipSeconds: lastKeyAttackShot.timeSeconds });
  });

  it("runs init and the slice end without a shot for an untargeted MagicType 11 cast, whose AttackShot set LastShotName", async () => {
    magicType = 11;
    const { transitions } = await castAndRunFrames(untargetedFixtureCast);
    expect(transitions.map(transition => transition.kind === "ended" ? transition.reason : transition.kind)).toEqual(["init", "slice-end"]);
  });

  it("plays the f token slices in order on the native actor, loops the flexible slice, returns to the wait clip after the last slice and names the unverified wait between a fixed slice's AnimEnd and its due time", async () => {
    token = "f"; magicType = servedIceBoltMagicType;
    const shownClips: string[] = [], { transitions, visual, wiring } = await castAndRunFrames(fixtureSlicedCast, 180, shownClips);
    const sliceClips = [nativeVisualClips.run, nativeVisualClips.death, nativeVisualClips.attack] as const;
    expect(shownClips.filter(clip => sliceClips.includes(clip as typeof sliceClips[number]))).toEqual([...sliceClips]);
    expect(shownClips.at(-1)).toBe(nativeVisualClips.idle);
    const schedule = wiring.inspection().schedule;
    expect(schedule?.status === "scheduled" ? schedule.gaps : []).toContain(skillCastFixedInnerSliceAnimEndBeforeDueUnverifiedGap);
    expect(transitions.map(transition => transition.kind === "ended" ? transition.reason : transition.kind)).toEqual(["init", "slice", "slice", "shot", "slice-end"]);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
  });

  it("keeps the cast running to its slice end without the lost AttackShot when another state cuts the skill clip short (RW-7 q6)", async () => {
    const caster = await wireCasterCharacter();
    for (const listener of listeners) listener(fixtureCast);
    await settle();
    caster.visual.animation.update(frameSeconds); caster.wiring.update(frameSeconds);
    caster.visual.animation.setState("run");
    const schedule = caster.wiring.inspection().schedule;
    if (schedule?.status !== "scheduled") throw new Error("Fixture cast was not scheduled.");
    for (let castSeconds = frameSeconds; castSeconds <= schedule.aniDuesSeconds.at(-1)! + frameSeconds; castSeconds += frameSeconds) {
      caster.visual.animation.update(frameSeconds); caster.wiring.update(frameSeconds);
    }
    expect(schedule.transitions.map(transition => transition.kind === "ended" ? transition.reason : transition.kind)).toEqual(["init", "slice-end"]);
  });
});
