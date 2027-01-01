import { describe, expect, it, vi } from "vitest";
import type { SkillCastScheduleInspection, SkillCastStageNotice, SkillCastAnimationContext } from "../../src/animation/skillCastAnimationWiring";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { servedMFighterPackageId } from "./support/nativeAnimationFamiliesFixture";
import { servedAttackShot167Record, servedSpecialAttackClip } from "./support/servedSpecialAttackClipFixture";
import { scheduledSkillCastOrThrow } from "./support/scheduledSkillCast";
import { skillCastSpeedRateUnservedGap } from "../../src/animation/skillCastSchedule";
import { frameSecondsCap } from "../../src/runtime/frameSecondsCap";
import { fixedRateMagicType } from "./support/skillCastMagicTypes";
import { recordedCasterTurn } from "./support/skillCastCasterFixture";
import { float32ClipClockDriftCastSeconds } from "./support/castClipClock";
import { firstMagicProcessTickSource } from "./support/skillCastFirstMagicProcessTick";
import {
  casterListing, deferredToken, frameSeconds, localPlayerId, powerStrikeCast, servedTables, settle, untargetedPowerStrikeCast, wireWith,
} from "./support/skillCastAnimationWiringHarness";

const liveCapturePlayAnimRate = 1.0492424965;
const servedType14HitTimeMilliseconds = 10_000;

describe("skill cast animation wiring", () => {
  it(`plays SpAtk01_1HS_MFighter at MagicSpeed after the 0.2 s first-slice tween in the first MagicProcess tick (${firstMagicProcessTickSource})`, async () => {
    const { wiring, play, emit, stages, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    expect(play).not.toHaveBeenCalled();
    expect(stages().map(transition => transition.kind)).toEqual(["init"]);
    runFirstMagicProcessTick();
    expect(play).toHaveBeenCalledOnce();
    const [casterId, clip, request] = play.mock.calls[0]!;
    expect([casterId, clip]).toEqual([localPlayerId, "SpAtk01_1HS_MFighter"]);
    expect(Math.fround(request!.rate)).toBe(Math.fround(liveCapturePlayAnimRate));
    expect(request).toEqual({ rate: request!.rate, tweenSeconds: Math.fround(.2), loop: false });
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 1, skill: "3:1", token: "S",
      selection: { status: "selected", slices: [{ status: "bound", clip: "SpAtk01_1HS_MFighter" }] },
      schedule: { status: "scheduled", channel: 0, slices: [{ clip: "SpAtk01_1HS_MFighter", loop: false }],
        transitions: [{ kind: "init", atSeconds: 0 }, { kind: "slice", atSeconds: frameSeconds, slice: 0, clip: "SpAtk01_1HS_MFighter" }] } });
    expect(wiring.inspection().selection).not.toHaveProperty("playbackRateGap");
    expect(stages().map(transition => transition.kind)).toEqual(["init", "slice"]);
    expect(wiring.inspection().schedule).toMatchObject({ gaps: expect.arrayContaining([skillCastSpeedRateUnservedGap]) });
  });

  it("still selects SpAtk01_1HS_MFighter when a head armor is worn beside the handness 1 weapon", async () => {
    const { wiring, play, emit, runFirstMagicProcessTick } = wireWith({ "body-part:6": 26, "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    runFirstMagicProcessTick();
    expect(play.mock.calls[0]![1]).toBe("SpAtk01_1HS_MFighter");
    expect(wiring.inspection().selection).toMatchObject({ status: "selected", weaponTypeName: "WT_1HS" });
  });

  it("emits the shot stage on the update in which the caster clip crosses the AttackShot, then ends at AniDues and not on clip completion", async () => {
    const { wiring, emit, stages, showClip, passLastAniDues, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    runFirstMagicProcessTick();
    showClip(servedAttackShot167Record.timeSeconds - .01);
    expect(stages().map(transition => transition.kind)).toEqual(["init", "slice"]);
    showClip(servedAttackShot167Record.timeSeconds);
    expect(stages().map(transition => transition.kind)).toEqual(["init", "slice", "shot"]);
    expect(stages()[2]).toMatchObject({ pending: 2, clipSeconds: servedAttackShot167Record.timeSeconds });
    showClip(47 / 30);
    expect(stages().map(transition => transition.kind)).toEqual(["init", "slice", "shot"]);
    passLastAniDues();
    expect(stages().map(transition => transition.kind)).toEqual(["init", "slice", "shot", "ended"]);
    expect(wiring.inspection().schedule).toMatchObject({ transitions: [{ kind: "init" }, { kind: "slice" }, { kind: "shot" },
      { kind: "ended", reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" }] });
  });

  it("reports the running cast clock in the schedule, past the slice end, and finishes the cast only once", async () => {
    const { wiring, play, emit, showClip, passLastAniDues, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    runFirstMagicProcessTick();
    showClip(servedAttackShot167Record.timeSeconds);
    wiring.update(.5);
    expect(wiring.inspection().schedule).toMatchObject({ castSeconds: frameSeconds + .5 });
    passLastAniDues();
    const endedCastSeconds = (wiring.inspection().schedule as { castSeconds: number }).castSeconds, playsAtEnd = play.mock.calls.length;
    wiring.update(.25);
    expect((wiring.inspection().schedule as { castSeconds: number }).castSeconds).toBeCloseTo(endedCastSeconds + .25, 9);
    expect(play.mock.calls.length).toBe(playsAtEnd);
  });

  it("plays a MagicType 13 cast at PlayAnim rate 1.0 and keeps the MagicSpeed of its table hit offset 0.15 in the schedule", async () => {
    const { wiring, play, emit, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 }, "S", { tables: servedTables({ status: "resolved", magicType: fixedRateMagicType }) });
    emit(powerStrikeCast);
    await settle();
    runFirstMagicProcessTick();
    expect(play.mock.calls[0]![2]).toMatchObject({ rate: 1 });
    expect(wiring.inspection().schedule).toMatchObject({ status: "scheduled", playRate: 1 });
    const schedule = wiring.inspection().schedule;
    expect(schedule?.status === "scheduled" && schedule.magicSpeed).toBe(scheduledSkillCastOrThrow({ slices: [{ key: "SpAtk01AnimName[1]", status: "bound",
      clip: servedSpecialAttackClip() }], flexibleSlice: null }, powerStrikeCast.type === "skill-cast" ? powerStrikeCast.hitTimeMilliseconds / 1000 : 0, 1).magicSpeed);
  });

  it("starts an untargeted MagicType 11 cast, which InitSkillProcess admits without a target", async () => {
    const { wiring, play, emit, stages, showClip, passLastAniDues, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 }, "S",
      { tables: servedTables({ status: "resolved", magicType: 11 }) });
    emit(untargetedPowerStrikeCast);
    await settle();
    runFirstMagicProcessTick();
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(47 / 30);
    passLastAniDues();
    expect(play).toHaveBeenCalledOnce();
    expect(stages().map(transition => transition.kind)).toEqual(["init", "slice", "ended"]);
    expect(wiring.inspection()).toMatchObject({ played: 1, schedule: { status: "scheduled", lastShotName: "AnimNotify_AttackShot Fighter.AnimNotify_AttackShot167" } });
  });

  it("announces each stage transition once with the cast event to stage subscribers until release", async () => {
    const { wiring, emit, showClip, passLastAniDues, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 });
    const notices: string[] = [];
    wiring.subscribeStages(notice => {
      notices.push(`${notice.event.skillId}:${notice.event.level}:${"transition" in notice ? notice.transition.kind : notice.stagesUnavailable}`);
    });
    emit(powerStrikeCast);
    await settle();
    runFirstMagicProcessTick();
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(servedAttackShot167Record.timeSeconds + .1);
    showClip(47 / 30);
    passLastAniDues();
    passLastAniDues();
    expect(notices).toEqual(["3:1:init", "3:1:slice", "3:1:shot", "3:1:ended"]);
    wiring.release();
    emit(powerStrikeCast);
    await settle();
    expect(notices).toHaveLength(4);
  });

  it("starts the caster turn toward the target with the first clip, without waiting for facing, and ends it once at the normal cast end while the cast clock runs on", async () => {
    const { calls, casterTurn } = recordedCasterTurn();
    const { wiring, play, emit, showClip, passLastAniDues, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 }, "S", { casterTurn });
    emit(powerStrikeCast);
    await settle();
    runFirstMagicProcessTick();
    expect(play).toHaveBeenCalledOnce();
    expect(calls).toEqual(["start:native-musveren"]);
    showClip(47 / 30);
    passLastAniDues();
    expect(calls).toEqual(["start:native-musveren", "end"]);
    wiring.update(.25);
    wiring.release();
    expect(calls).toEqual(["start:native-musveren", "end"]);
  });

  it("turns an untargeted MagicType 11 cast toward no target and ends the turn of a superseded cast and on release", async () => {
    const { calls, casterTurn } = recordedCasterTurn();
    const { wiring, emit } = wireWith({ "body-part:7": 7826 }, "S", { casterTurn, tables: servedTables({ status: "resolved", magicType: 11 }) });
    emit(untargetedPowerStrikeCast);
    await settle();
    emit(powerStrikeCast);
    await settle();
    wiring.release();
    expect(calls).toEqual(["start:null", "end", "start:native-musveren", "end"]);
  });

  it.each([[12, 1080], [14, servedType14HitTimeMilliseconds]])("names the unsupplied +0x574 aim of MagicType %s and turns toward no target", async (magicType, hitTimeMilliseconds) => {
    const { calls, casterTurn } = recordedCasterTurn();
    const { wiring, emit } = wireWith({ "body-part:7": 7826 }, "S", { casterTurn, tables: servedTables({ status: "resolved", magicType }) });
    emit({ ...powerStrikeCast, hitTimeMilliseconds } as WorldEvent);
    await settle();
    expect(calls).toEqual(["start:null"]);
    const schedule = wiring.inspection().schedule;
    expect(schedule?.status === "scheduled" && schedule.gaps.at(-1)).toBe(`skill-cast-turn-aim-location-unsupplied:+0x574:magic-type-${magicType}`);
  });

  it("schedules the +0x694&4 lookup clip in place of the last selected clip only while the caster flag is set", async () => {
    const { wiring, emit } = wireWith({ "body-part:7": 7826 }, "S", { casterLastSliceOverride: { flag: "set", lookupClip: "Wait_1HS_MFighter" } });
    emit(powerStrikeCast);
    await settle();
    expect(wiring.inspection().schedule).toEqual({ status: "gap", reason: "skill-anim-attack-shot-missing:Wait_1HS_MFighter" });
  });

  const unannouncedCases: readonly (readonly [string, WorldEntity["equipment"], Partial<SkillCastAnimationContext>, string])[] = [
    ["the bare-handed selection gap", undefined, {}, "skill-anim-family-value-none:SpAtk01AnimName[0]"],
    ["an unlisted caster clip set", { "body-part:7": 7826 }, { clips: { play: () => null, actorClipListing: () => null, previewClock: () => null, releaseChannelZeroToMovementUpdate: () => undefined } },
      "skill-anim-caster-clips-unlisted"],
  ];
  it.each(unannouncedCases)("announces the stages of a cast as unavailable with %s instead of announcing nothing", async (_label, equipment, patch, reason) => {
    const { wiring, emit } = wireWith(equipment, "S", patch);
    const notices: SkillCastStageNotice[] = [];
    wiring.subscribeStages(notice => { notices.push(notice); });
    emit(powerStrikeCast);
    await settle();
    expect(notices).toEqual([{ event: powerStrikeCast, stagesUnavailable: reason }]);
  });

  it(`records a slice 0 play the caster refuses as a selection gap in the first MagicProcess tick after announcing its init, as for any slice (${firstMagicProcessTickSource})`, async () => {
    const { wiring, emit, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 }, "S",
      { clips: { play: () => "caster not spawned", actorClipListing: () => casterListing, previewClock: () => null, releaseChannelZeroToMovementUpdate: () => undefined } });
    const notices: SkillCastStageNotice[] = [];
    wiring.subscribeStages(notice => { notices.push(notice); });
    emit(powerStrikeCast);
    await settle();
    expect(wiring.inspection().selection).toMatchObject({ status: "selected" });
    runFirstMagicProcessTick();
    expect(notices.map(notice => "transition" in notice ? notice.transition.kind : notice.stagesUnavailable)).toEqual(["init", "slice"]);
    expect(wiring.inspection().selection).toEqual({ status: "gap", reason: "skill-anim-play-refused:caster not spawned" });
  });

  it("ends the running cast as superseded on a new cast so only the latest cast fires its shot once", async () => {
    const { wiring, emit, stages, showClip, playClipFrame, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 });
    const endedNotices: SkillCastStageNotice[] = [];
    wiring.subscribeStages(notice => { if ("transition" in notice && notice.transition.kind === "ended") endedNotices.push(notice); });
    emit(powerStrikeCast);
    await settle();
    runFirstMagicProcessTick();
    playClipFrame(.3, .5 - frameSeconds);
    const firstCastTransitions = stages();
    emit({ ...powerStrikeCast, level: 2 } as WorldEvent);
    await settle();
    runFirstMagicProcessTick();
    showClip(0);
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(servedAttackShot167Record.timeSeconds + .1);
    expect(firstCastTransitions.map(transition => transition.kind)).toEqual(["init", "slice", "ended"]);
    expect(endedNotices).toEqual([{ event: powerStrikeCast, transition: { kind: "ended", atSeconds: .5, reason: "native-action-stop",
      effectEntries: "destroyed-by-magic-stop" } }]);
    expect(wiring.inspection().skill).toBe("3:2");
    expect(stages().map(transition => transition.kind)).toEqual(["init", "slice", "shot"]);
  });

  it("records no shot for a new cast from the caster update that fired the shot of the cast before it, since the new cast reads only later updates", async () => {
    const { wiring, emit, stages, showClip, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    runFirstMagicProcessTick();
    showClip(servedAttackShot167Record.timeSeconds);
    expect(stages().map(transition => transition.kind)).toEqual(["init", "slice", "shot"]);
    emit({ ...powerStrikeCast, level: 2 } as WorldEvent);
    await settle();
    runFirstMagicProcessTick();
    expect(wiring.inspection().skill).toBe("3:2");
    expect(stages().map(transition => transition.kind)).toEqual(["init", "slice"]);
  });

  it("names a selected clip the caster listing does not hold as a schedule gap without playing", async () => {
    const play = vi.fn(() => null);
    const { wiring, emit } = wireWith({ "body-part:7": 7826 }, "S", { clips: { play, previewClock: () => null, releaseChannelZeroToMovementUpdate: () => undefined,
      actorClipListing: () => ({ clips: [{ name: "Wait_1HS_MFighter", durationSeconds: 1, events: [] }], eventsWithoutClip: [] }) } });
    emit(powerStrikeCast);
    await settle();
    expect(play).not.toHaveBeenCalled();
    expect(wiring.inspection()).toMatchObject({ played: 0, schedule: { status: "gap", reason: "skill-anim-clip-unlisted:SpAtk01_1HS_MFighter" } });
  });

  it("plays nothing bare-handed and records the WT_HAND gap", async () => {
    const { wiring, play, emit } = wireWith(undefined);
    emit(powerStrikeCast);
    await settle();
    expect(play).not.toHaveBeenCalled();
    expect(wiring.inspection().selection).toEqual({ status: "gap", reason: "skill-anim-family-value-none:SpAtk01AnimName[0]" });
  });

  it("plays nothing for an undecoded token and ignores casts by another caster", async () => {
    const { wiring, play, emit } = wireWith({ "body-part:7": 7826 }, "D");
    emit({ ...powerStrikeCast, casterId: "native-musveren" } as WorldEvent);
    emit(powerStrikeCast);
    await settle();
    expect(play).not.toHaveBeenCalled();
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 0, token: "D", selection: { status: "gap", reason: "skill-anim-token-undecoded:D" } });
  });

  it("names an unloaded caster, a play refusal and a caster package without animation families as gaps", async () => {
    const unloaded = wireWith({ "body-part:7": 7826 }, "S", { clips: { play: () => null, actorClipListing: () => null, previewClock: () => null, releaseChannelZeroToMovementUpdate: () => undefined } });
    unloaded.emit(powerStrikeCast);
    await settle();
    expect(unloaded.wiring.inspection()).toMatchObject({ played: 0, schedule: { status: "gap", reason: "skill-anim-caster-clips-unlisted" } });
    const refused = wireWith({ "body-part:7": 7826 }, "S", { clips: { play: () => "The native model was replaced.", actorClipListing: () => casterListing, previewClock: () => null, releaseChannelZeroToMovementUpdate: () => undefined } });
    refused.emit(powerStrikeCast);
    await settle();
    refused.runFirstMagicProcessTick();
    expect(refused.wiring.inspection().selection).toEqual({ status: "gap", reason: "skill-anim-play-refused:The native model was replaced." });
    expect(refused.stages().map(transition => transition.kind)).toEqual(["init", "slice"]);
    const packageWithoutFamilies: AssetPackage = { manifest: { id: servedMFighterPackageId } as AssetPackage["manifest"], files: new Map() };
    const unreadable = wireWith({ "body-part:7": 7826 }, "S", { casterPackage: packageWithoutFamilies });
    unreadable.emit(powerStrikeCast);
    await settle();
    expect(unreadable.play).not.toHaveBeenCalled();
    expect(unreadable.wiring.inspection().selection).toEqual({ status: "gap",
      reason: `skill-anim-families-unavailable:Native package ${servedMFighterPackageId} has no animation-families.json.` });
  });

  it("names a rejected table read as a read failure without playing", async () => {
    const { wiring, play, emit } = wireWith({ "body-part:7": 7826 }, "S", { tables: {
      ...servedTables(), animationTokenOfSkill: () => Promise.reject(new Error("skillgrp fetch failed")) } });
    emit(powerStrikeCast);
    await settle();
    expect(play).not.toHaveBeenCalled();
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 0, token: null, selection: { status: "gap", reason: "skill-anim-read-failed:skillgrp fetch failed" },
      schedule: null });
  });

  it("starts the casts in packet order when an earlier selection settles after a later one, so only the later cast's clip plays (RW12-1)", async () => {
    const tokens = [deferredToken(), deferredToken()];
    let tokenReads = 0;
    const { wiring, play, emit, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 }, "S", { tables: {
      ...servedTables(), animationTokenOfSkill: () => tokens[tokenReads++]!.promise } });
    emit(powerStrikeCast);
    emit({ ...powerStrikeCast, level: 2 } as WorldEvent);
    tokens[1]!.resolve({ status: "resolved", token: "S" });
    await settle();
    tokens[0]!.resolve({ status: "resolved", token: "S" });
    await settle();
    runFirstMagicProcessTick();
    expect(play).toHaveBeenCalledOnce();
    expect(wiring.inspection()).toMatchObject({ casts: 2, played: 2, skill: "3:2" });
  });

  it("plays nothing when released while a selection is pending", async () => {
    const token = deferredToken();
    const { play, emit, wiring } = wireWith({ "body-part:7": 7826 }, "S", { tables: { ...servedTables(), animationTokenOfSkill: () => token.promise } });
    emit(powerStrikeCast);
    wiring.release();
    token.resolve({ status: "resolved", token: "S" });
    await settle();
    expect(play).not.toHaveBeenCalled();
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 0, selection: null, schedule: null });
  });

  it("ignores skill casts after release and leaves the adapter subscription to the caller that followed the casts", async () => {
    const { wiring, play, emit, listeners, unfollowSkillCasts } = wireWith({ "body-part:7": 7826 });
    wiring.release();
    emit(powerStrikeCast);
    await settle();
    expect(play).not.toHaveBeenCalled();
    expect(wiring.inspection().casts).toBe(0);
    expect(listeners).toHaveLength(1);
    unfollowSkillCasts();
    expect(listeners).toHaveLength(0);
  });
});

describe("skill cast animation clock hold", () => {
  const castSecondsOf = (wiring: ReturnType<typeof wireWith>["wiring"]) => (wiring.inspection().schedule as { castSeconds: number }).castSeconds;
  const runFrames = (wiring: ReturnType<typeof wireWith>["wiring"], frames: number) => {
    for (let frame = 0; frame < frames; frame += 1) wiring.update(wiring.clockStep(frameSecondsCap));
  };

  it("passes every frame step through while no stop is armed, so normal play keeps its clock", async () => {
    const { wiring, emit, showClip, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 });
    expect(wiring.clockStep(frameSecondsCap)).toBe(frameSecondsCap);
    emit(powerStrikeCast);
    await settle();
    runFirstMagicProcessTick();
    showClip(.05);
    runFrames(wiring, 3);
    expect(castSecondsOf(wiring)).toBeCloseTo(frameSeconds + .3, 12);
    expect(wiring.clockStopReached()).toBe(false);
  });

  it("holds the next cast at castSeconds 0 when armed before the cast arrives", async () => {
    const { wiring, emit } = wireWith({ "body-part:7": 7826 });
    wiring.holdClock({ cast: 1, kind: "cast-seconds", castSeconds: 0 });
    expect(wiring.clockStep(frameSecondsCap)).toBe(frameSecondsCap);
    emit(powerStrikeCast);
    await settle();
    runFrames(wiring, 4);
    expect(castSecondsOf(wiring)).toBe(0);
    expect(wiring.clockStopReached()).toBe(true);
  });

  it("lands the cast clock on the stop, freezes it there, and resumes the frame step on release", async () => {
    const { wiring, emit, showClip, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    runFirstMagicProcessTick();
    showClip(.05);
    wiring.holdClock({ cast: 1, kind: "cast-seconds", castSeconds: .5 });
    runFrames(wiring, 9);
    expect(castSecondsOf(wiring)).toBe(.5);
    expect(wiring.clockStopReached()).toBe(true);
    expect(wiring.clockStep(frameSecondsCap)).toBe(0);
    wiring.releaseClock();
    expect(wiring.clockStopReached()).toBe(false);
    runFrames(wiring, 1);
    expect(castSecondsOf(wiring)).toBeCloseTo(.6, 12);
    expect(() => wiring.holdClock({ cast: 1, kind: "cast-seconds", castSeconds: .5 })).toThrow("Cast 1 is at 0.6 s, past the 0.5 s stop.");
  });

  it(`lands the caster clip on the AttackShot notify after a first MagicProcess tick that gives slice 0 no animation time, holds at the shot transition, admits the 1.2 s stop after it and stops holding once released (${firstMagicProcessTickSource})`, async () => {
    const { wiring, emit, stages, advanceClipFrame, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    const schedule = wiring.inspection().schedule as Extract<SkillCastScheduleInspection, { status: "scheduled" }>;
    const notifySeconds = servedAttackShot167Record.timeSeconds;
    wiring.holdClock({ cast: 1, kind: "shot" });
    const firstTickSeconds = wiring.clockStep(frameSecondsCap);
    expect(firstTickSeconds).toBe(frameSecondsCap);
    runFirstMagicProcessTick(firstTickSeconds);
    expect(stages().map(transition => transition.kind)).toEqual(["init", "slice"]);
    let tweenRemainingSeconds = schedule.slices[0]!.tweenSeconds, clipUpdates = 0;
    for (let frame = 0; frame < 40 && !wiring.clockStopReached(); frame += 1) {
      const castStepSeconds = wiring.clockStep(frameSecondsCap), tweenSpentSeconds = Math.min(tweenRemainingSeconds, castStepSeconds);
      tweenRemainingSeconds -= tweenSpentSeconds;
      if (castStepSeconds > tweenSpentSeconds) clipUpdates += 1;
      advanceClipFrame((castStepSeconds - tweenSpentSeconds) * schedule.playRate, castStepSeconds);
    }
    const shot = stages().find(transition => transition.kind === "shot");
    expect(shot).toMatchObject({ kind: "shot", pending: 2, notifyClipSeconds: notifySeconds });
    expect(shot!.kind === "shot" ? shot!.clipSeconds : Number.NaN).toBe(notifySeconds);
    expect(clipUpdates).toBe(Math.ceil((notifySeconds / schedule.playRate) / frameSecondsCap));
    expect(Math.abs(shot!.atSeconds - (firstTickSeconds + schedule.slices[0]!.tweenSeconds + notifySeconds / schedule.playRate)))
      .toBeLessThanOrEqual(float32ClipClockDriftCastSeconds(clipUpdates, servedSpecialAttackClip().durationSeconds, schedule.playRate));
    expect(wiring.clockStep(frameSecondsCap)).toBe(0);
    expect(castSecondsOf(wiring)).toBe(shot!.atSeconds);
    wiring.holdClock({ cast: 1, kind: "cast-seconds", castSeconds: 1.2 });
    runFrames(wiring, 3);
    expect(castSecondsOf(wiring)).toBe(1.2);
    wiring.release();
    expect(wiring.clockStep(frameSecondsCap)).toBe(frameSecondsCap);
  });
});
