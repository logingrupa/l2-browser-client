import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { startSkillCastStages } from "../../src/animation/skillCastStageRunner";
import type { SkillCastSchedule } from "../../src/animation/skillCastSchedule";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { nativeClipStartOf } from "../../src/assets/package/nativeClipPlayback";
import { createNativeClipPreviewHub } from "../../src/assets/native/nativeClipPreview";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { WorldEntity } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualFixture, nativeVisualFixtureFramesPerSecond } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { bareHandedLocalPlayerAnimationOwners, withNativeVisualHandFamilies } from "./support/nativeVisualPawnLocomotionFixture";
import { scheduledSkillCastOrThrow } from "./support/scheduledSkillCast";
import { castGaps, castSlicePlans, clipSecondsOfSequence, exactTicksOfCase, type CastGapRow, type CastSlicePlan } from "./support/rw17CastSliceFixture";
import { rw17AddendumSource } from "./support/rw17AddendumFixture";

const initial: WorldEntity = { id: "fixture-caster", kind: "local-player", displayName: "Fixture caster", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle", equipment: {} };

function notifyRecordsOfPlan(plan: CastSlicePlan) {
  return plan.sequences.flatMap(sequence => sequence.notifies.map(([normalizedTime, notify]) => {
    const [type, object] = notify.split(" ");
    return { animationSet: "Fixture.Fixture_anim", clip: sequence.name, function: "None", normalizedTime, object, properties: {}, sound: null,
      sourceFrames: sequence.frames, sourceRate: sequence.rate, timeSeconds: normalizedTime * clipSecondsOfSequence(sequence),
      timingBasis: "source normalized notification time * (NumFrames / Rate)", type };
  }));
}

interface CastTickRecord {
  readonly clientMs: number; readonly castSecondsAtTickStart: number; readonly castSeconds: number; readonly deltaSeconds: number; readonly clip: string; readonly clipFrame: number; readonly clipSeconds: number | null;
  readonly clipCompleted: boolean; readonly slice: number;
}

describe(`a fixed cast slice hands channel 0 to the wait clip from its AnimEnd to the next slice (${rw17AddendumSource} q3 35f23d46 claim RW17-3)`, () => {
  let engine: NullEngine, scene: Scene, visual: CharacterVisual | null;
  beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); visual = null; });
  afterEach(() => { visual?.dispose(); scene.dispose(); engine.dispose(); });

  async function castOnNativeCharacter(gap: CastGapRow) {
    const plan = castSlicePlans[gap.case]!, hub = createNativeClipPreviewHub();
    const additionalClipTimings = Object.fromEntries(plan.sequences.map(sequence => [sequence.name, { durationSeconds: clipSecondsOfSequence(sequence), frameCount: sequence.frames }]));
    const fixture = await nativeVisualFixture({ additionalClipTimings });
    const asset = withNativeVisualHandFamilies({ ...fixture, manifest: { ...fixture.manifest, animationEvents: notifyRecordsOfPlan(plan) } });
    const caster = nativeCharacterFactory(new Map([["fixture", { asset, localPlayerAnimationOwners: bareHandedLocalPlayerAnimationOwners(asset) }]]),
      itemlessEquippedItemSource, unlistedActorMaterialPrograms, undefined, undefined, hub)(scene, initial);
    visual = caster;
    await caster.ready;
    const listing = hub.actorClipListing(initial.id)!;
    const schedule = scheduledSkillCastOrThrow({ flexibleSlice: plan.loopSlice504 < 0 ? null : plan.loopSlice504,
      slices: plan.names.map((name, index) => ({ key: `slice[${index}]`, status: "bound" as const, clip: listing.clips.find(clip => clip.name === name)! })) },
      plan.hitTime510, plan.magicType52c, plan.castSpeed6b8);
    const runner = startSkillCastStages(schedule, true, plan.magicType52c);
    const playSlice = (slice: number) => {
      const { clip, tweenSeconds, loop } = schedule.slices[slice]!;
      expect(hub.play(initial.id, clip!, { rate: schedule.playRate, tweenSeconds, loop })).toBeNull();
    };
    const caseTicks = exactTicksOfCase(gap.case);
    const castEnd = caseTicks.findIndex((tick, index) => index > 0 && tick.draw.activeTime51c <= caseTicks[index - 1]!.draw.activeTime51c);
    const ticks = caseTicks.slice(0, castEnd), records: CastTickRecord[] = [];
    let slice = 0;
    for (let index = 0; index < ticks.length && !runner.ended; index += 1) {
      const castSecondsAtTickStart = runner.castSeconds, deltaSeconds = ticks[index]!.draw.activeTime51c - castSecondsAtTickStart;
      caster.animation.update(deltaSeconds);
      if (index === 0) playSlice(0);
      for (const transition of runner.observe(hub.previewClock(initial.id), deltaSeconds)) if (transition.kind === "slice") { slice = transition.slice; playSlice(slice); }
      const playback = caster.animation.playback;
      if (playback === undefined) throw new Error("The native caster shows no playback.");
      records.push({ clientMs: ticks[index]!.tick.ms, castSecondsAtTickStart, castSeconds: runner.castSeconds, deltaSeconds, clip: playback.activeClip, clipFrame: playback.frame,
        clipSeconds: hub.previewing(initial.id) === null ? null : hub.previewClock(initial.id)!.elapsedSeconds,
        clipCompleted: hub.previewClock(initial.id)?.completed ?? false, slice });
      expect(runner.castSeconds).toBe(ticks[index]!.draw.activeTime51c);
    }
    return { plan, schedule, records };
  }

  function expectWaitFillsTheGap(gap: CastGapRow, plan: CastSlicePlan, schedule: SkillCastSchedule, records: readonly CastTickRecord[]) {
    const sliceRecords = records.filter(record => record.slice === gap.slice), nextRecords = records.filter(record => record.slice === gap.nextSlice);
    const waitStart = sliceRecords.findIndex(record => record.clip === nativeVisualClips.idle);
    expect(waitStart).toBeGreaterThan(0);
    expect(sliceRecords.slice(0, waitStart).every(record => record.clip === gap.clip)).toBe(true);
    expect(sliceRecords.slice(waitStart).every(record => record.clip === nativeVisualClips.idle)).toBe(true);
    expect(sliceRecords[waitStart]!.castSeconds).toBeLessThanOrEqual(gap.due);
    expect(nextRecords[0]).toMatchObject({ clientMs: gap.nextSliceMs, castSecondsAtTickStart: gap.activeTimeAtSliceTest, clip: gap.nextClip });
    expect(nextRecords[0]!.castSecondsAtTickStart).toBeGreaterThan(gap.due);
    expect(sliceRecords.at(-1)!.castSecondsAtTickStart).toBeLessThanOrEqual(gap.due);
    expect(schedule.slices[gap.nextSlice]!.tweenSeconds).toBe(0);
    expect(nextRecords[1]!.clipFrame).toBeGreaterThan(nextRecords[0]!.clipFrame);
    const nextSequence = plan.sequences.find(sequence => sequence.name === gap.nextClip)!, nextSlice = schedule.slices[gap.nextSlice]!;
    const nextSliceStart = nativeClipStartOf(nextSlice.loop ? "loop" : "once", nextSequence.frames, nextSlice.tweenSeconds);
    expect(nextRecords[0]!.clipFrame).toBe(nextSliceStart.position * clipSecondsOfSequence(nextSequence) * nativeVisualFixtureFramesPerSecond);
    const animEnd = sliceRecords[waitStart]!;
    expect(animEnd.clipCompleted).toBe(true);
    expect(sliceRecords[waitStart - 1]!.clipCompleted).toBe(false);
    expect(sliceRecords.slice(waitStart)).toHaveLength(gap.ticksWithWaitClip);
    expect(Math.abs(animEnd.castSeconds - gap.activeTimeAtAnimEnd)).toBeLessThanOrEqual(animEnd.deltaSeconds);
  }

  it.each([["row 6", 1], ["row 3169, type 3", 0]] as const)("plays the wait clip on channel 0 between the AnimEnd and the next slice of case %s slice %i, which then starts at tween 0", async (caseName, sliceIndex) => {
    const gap = castGaps.gaps.find(row => row.case === caseName && row.slice === sliceIndex)!;
    expect(gap.waitPlay).toMatchObject({ rate: 1, tween: .2 });
    expect(gap.activeTimeAtAnimEnd).toBeLessThan(gap.due);
    const { plan, schedule, records } = await castOnNativeCharacter(gap);
    expect(schedule.aniDuesSeconds).toEqual(plan.due58c);
    expectWaitFillsTheGap(gap, plan, schedule, records);
  });

  it("stops the SpAtk11 slice clip of case row 6 on its notify while the cast clock keeps the whole tick", async () => {
    const gap = castGaps.gaps.find(row => row.case === "row 6" && row.slice === 1)!, plan = castSlicePlans[gap.case]!;
    const sequence = plan.sequences.find(candidate => candidate.name === gap.clip)!, notifySeconds = sequence.notifies[0]![0] * clipSecondsOfSequence(sequence);
    const { schedule, records } = await castOnNativeCharacter(gap);
    const notifyTick = records.findIndex(record => record.slice === gap.slice && record.clip === gap.clip && record.clipSeconds === notifySeconds);
    expect(notifyTick).toBeGreaterThan(0);
    const before = records[notifyTick - 1]!, notify = records[notifyTick]!;
    expect(before.clipSeconds! + notify.deltaSeconds * schedule.playRate).toBeGreaterThan(notifySeconds);
    expect(notify.castSeconds).toBe(before.castSeconds + notify.deltaSeconds);
  });
});
