import { describe, expect, it, vi } from "vitest";
import type { ActorClipClock, ActorClipListing, ActorClipPlayRequest } from "../../src/animation/actorClipPlayback";
import {
  wireSkillCastAnimation, type SkillCastAnimationContext, type SkillCastScheduleInspection, type SkillCastStageNotice,
} from "../../src/animation/skillCastAnimationWiring";
import type { SkillAnimationTokenRead, SkillMagicTypeRead } from "../../src/assets/native/skillgrpCastColumns";
import type { WeaponHandnessRead } from "../../src/assets/native/weapongrpHandness";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterPackageId } from "./support/nativeAnimationFamiliesFixture";
import { servedAttackShot167Record, servedPowerStrikeMagicType, servedSpecialAttackClip } from "./support/servedSpecialAttackClipFixture";
import { frameSecondsCap } from "../../src/runtime/frameSecondsCap";
import { fixedRateMagicType } from "./support/skillCastMagicTypes";
import { recordedCasterTurn, sandboxCasterContext } from "./support/skillCastCasterFixture";

const localPlayerId = "local-player";
const servedItem7826Handness: WeaponHandnessRead = { status: "listed", record: { tag: 0, handness: 1, addBone: 0 } };
const untargetedPowerStrikeCast: WorldEvent = { type: "skill-cast", casterId: localPlayerId, skillId: 3, level: 1, hitTimeMilliseconds: 1080 };
const powerStrikeCast: WorldEvent = { ...untargetedPowerStrikeCast, targetId: "native-musveren" };
const casterListing: ActorClipListing = { clips: [servedSpecialAttackClip(), { name: "Wait_1HS_MFighter", durationSeconds: 1, events: [] }], eventsWithoutClip: [] };
const liveCapturePlayAnimRate = 1.0492424965;
const frameSeconds = 1 / 60;

async function settle() {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
}

function deferredToken() {
  let resolve: (read: SkillAnimationTokenRead) => void = () => undefined;
  const promise = new Promise<SkillAnimationTokenRead>(settleToken => { resolve = settleToken; });
  return { promise, resolve };
}

function servedTables(magicType: SkillMagicTypeRead = { status: "resolved", magicType: servedPowerStrikeMagicType }): SkillCastAnimationContext["tables"] {
  return { animationTokenOfSkill: () => Promise.resolve({ status: "resolved", token: "S" }), magicTypeOfSkill: () => Promise.resolve(magicType),
    handnessOfItem: () => Promise.resolve(servedItem7826Handness) };
}

function wireWith(equipment: WorldEntity["equipment"], token = "S", patch: Partial<SkillCastAnimationContext> = {}) {
  const listeners: ((event: WorldEvent) => void)[] = [];
  const play = vi.fn((_entityId: string, _clip: string, _request?: ActorClipPlayRequest): string | null => null);
  let clock: ActorClipClock | null = null;
  const wiring = wireSkillCastAnimation({
    adapter: { subscribe: listener => { listeners.push(listener); return () => { listeners.splice(listeners.indexOf(listener), 1); }; } },
    casterId: localPlayerId,
    casterPackage: packageWithAnimationFamilies(animationFamiliesDocument()),
    casterEquipment: () => equipment,
    tables: { ...servedTables(), animationTokenOfSkill: () => Promise.resolve({ status: "resolved", token }) },
    clips: { play, actorClipListing: () => casterListing, previewClock: () => clock },
    ...sandboxCasterContext(),
    ...patch,
  });
  const stages = () => {
    const schedule = wiring.inspection().schedule;
    return schedule?.status === "scheduled" ? schedule.transitions : [];
  };
  const emit = (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); };
  const playClipFrame = (elapsedSeconds: number, castStepSeconds: number) => {
    clock = { clip: "SpAtk01_1HS_MFighter", elapsedSeconds, completed: false }; wiring.update(castStepSeconds);
  };
  const showClip = (elapsedSeconds: number, completed = false) => { clock = { clip: "SpAtk01_1HS_MFighter", elapsedSeconds, completed }; wiring.update(0); };
  const passLastAniDues = () => {
    const schedule = wiring.inspection().schedule;
    if (schedule?.status !== "scheduled") throw new Error("no scheduled cast");
    wiring.update(schedule.aniDuesSeconds.at(-1)! + frameSeconds);
  };
  return { wiring, play, emit, listeners, stages, showClip, playClipFrame, passLastAniDues };
}

describe("skill cast animation wiring", () => {
  it("plays SpAtk01_1HS_MFighter at MagicSpeed after the 0.2 s first-slice tween, followed by the looped wait_1HS_MFighter at tween 0.2", async () => {
    const { wiring, play, emit, stages } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    expect(play).toHaveBeenCalledOnce();
    const [casterId, clip, request] = play.mock.calls[0]!;
    expect([casterId, clip]).toEqual([localPlayerId, "SpAtk01_1HS_MFighter"]);
    expect(Math.fround(request!.rate)).toBe(Math.fround(liveCapturePlayAnimRate));
    expect(request).toMatchObject({ tweenSeconds: Math.fround(.2), loop: false, followedBy: { clip: "Wait_1HS_MFighter", rate: 1, tweenSeconds: Math.fround(.2) } });
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 1, skill: "3:1", token: "S",
      selection: { status: "selected", slices: [{ status: "bound", clip: "SpAtk01_1HS_MFighter" }], postWait: { status: "selected", clip: "Wait_1HS_MFighter" } },
      schedule: { status: "scheduled", channel: 0, slices: [{ clip: "SpAtk01_1HS_MFighter", loop: false }], transitions: [{ kind: "init", atSeconds: 0 }] } });
    expect(wiring.inspection().selection).not.toHaveProperty("playbackRateGap");
    expect(stages().map(transition => transition.kind)).toEqual(["init"]);
    expect(wiring.inspection().schedule).toMatchObject({ gaps: expect.arrayContaining(["skill-cast-magic-timer-assumed-nonzero:Q8-live-capture"]) });
  });

  it("still selects SpAtk01_1HS_MFighter and Wait_1HS_MFighter when a head armor is worn beside the handness 1 weapon", async () => {
    const { wiring, play, emit } = wireWith({ "body-part:6": 26, "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    expect(play.mock.calls[0]![1]).toBe("SpAtk01_1HS_MFighter");
    expect(wiring.inspection().selection).toMatchObject({ status: "selected", weaponTypeName: "WT_1HS", postWait: { status: "selected", clip: "Wait_1HS_MFighter" } });
  });

  it("emits the shot stage on the update in which the caster clip crosses the AttackShot, then ends at AniDues and not on clip completion", async () => {
    const { wiring, emit, stages, showClip, passLastAniDues } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    showClip(servedAttackShot167Record.timeSeconds - .01);
    expect(stages().map(transition => transition.kind)).toEqual(["init"]);
    showClip(servedAttackShot167Record.timeSeconds);
    expect(stages().map(transition => transition.kind)).toEqual(["init", "shot"]);
    expect(stages()[1]).toMatchObject({ pending: 2, clipSeconds: servedAttackShot167Record.timeSeconds });
    showClip(47 / 30, true);
    expect(stages().map(transition => transition.kind)).toEqual(["init", "shot"]);
    passLastAniDues();
    expect(stages().map(transition => transition.kind)).toEqual(["init", "shot", "ended"]);
    expect(wiring.inspection().schedule).toMatchObject({ transitions: [{ kind: "init" }, { kind: "shot" },
      { kind: "ended", reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" }] });
  });

  it("reports the running cast clock in the schedule, past the slice end, and finishes the cast only once", async () => {
    const { wiring, play, emit, showClip, passLastAniDues } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    showClip(servedAttackShot167Record.timeSeconds);
    wiring.update(.5);
    expect(wiring.inspection().schedule).toMatchObject({ castSeconds: .5 });
    passLastAniDues();
    const endedCastSeconds = (wiring.inspection().schedule as { castSeconds: number }).castSeconds, playsAtEnd = play.mock.calls.length;
    wiring.update(.25);
    expect((wiring.inspection().schedule as { castSeconds: number }).castSeconds).toBeCloseTo(endedCastSeconds + .25, 9);
    expect(play.mock.calls.length).toBe(playsAtEnd);
  });

  const initRefusalCases: readonly (readonly [string, WorldEvent, SkillMagicTypeRead, string])[] = [
    ["an untargeted Power Strike", untargetedPowerStrikeCast, { status: "resolved", magicType: servedPowerStrikeMagicType }, "skill-cast-init-refused:target-null"],
    ["a targeted cast_style 0 cast, whose row+0x44 receive route is not ported", powerStrikeCast, { status: "resolved", magicType: 0 },
      "skill-cast-init-refused:cast-style-0:skill-cast-cast-style-0-route-unported:row+0x44"],
    ["a cast whose MagicSkillUse hit time is negative", { ...powerStrikeCast, hitTimeMilliseconds: -1 } as WorldEvent,
      { status: "resolved", magicType: servedPowerStrikeMagicType }, "skill-cast-packet-refused:MagicSkillUse-hit-time-negative"],
    ["a skill whose MagicType is unresolved", powerStrikeCast, { status: "unresolved", reason: "skill-magic-type-unresolved:3:1" }, "skill-magic-type-unresolved:3:1"],
  ];
  it.each(initRefusalCases)("starts no clip and no stage for %s and records the refusal", async (_label, cast, magicType, reason) => {
    const { wiring, play, emit, showClip } = wireWith({ "body-part:7": 7826 }, "S", { tables: servedTables(magicType) });
    const notices: SkillCastStageNotice[] = [];
    wiring.subscribeStages(notice => { notices.push(notice); });
    emit(cast);
    await settle();
    showClip(servedAttackShot167Record.timeSeconds);
    expect(play).not.toHaveBeenCalled();
    expect(notices).toEqual([{ event: cast, stagesUnavailable: reason }]);
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 0, schedule: { status: "gap", reason } });
  });

  it("plays a MagicType 13 cast at PlayAnim rate 1.0 and keeps MagicSpeed in the schedule", async () => {
    const { wiring, play, emit } = wireWith({ "body-part:7": 7826 }, "S", { tables: servedTables({ status: "resolved", magicType: fixedRateMagicType }) });
    emit(powerStrikeCast);
    await settle();
    expect(play.mock.calls[0]![2]).toMatchObject({ rate: 1 });
    expect(wiring.inspection().schedule).toMatchObject({ status: "scheduled", playRate: 1 });
    const schedule = wiring.inspection().schedule;
    expect(schedule?.status === "scheduled" && Math.fround(schedule.magicSpeed)).toBe(Math.fround(liveCapturePlayAnimRate));
  });

  it("starts an untargeted MagicType 11 cast, which InitSkillProcess admits without a target", async () => {
    const { wiring, play, emit, stages, showClip, passLastAniDues } = wireWith({ "body-part:7": 7826 }, "S",
      { tables: servedTables({ status: "resolved", magicType: 11 }) });
    emit(untargetedPowerStrikeCast);
    await settle();
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(47 / 30, true);
    passLastAniDues();
    expect(play).toHaveBeenCalledOnce();
    expect(stages().map(transition => transition.kind)).toEqual(["init", "ended"]);
    expect(wiring.inspection()).toMatchObject({ played: 1, schedule: { status: "scheduled", lastShotName: "AnimNotify_AttackShot Fighter.AnimNotify_AttackShot167" } });
  });

  it("announces each stage transition once with the cast event to stage subscribers until release", async () => {
    const { wiring, emit, showClip, passLastAniDues } = wireWith({ "body-part:7": 7826 });
    const notices: string[] = [];
    wiring.subscribeStages(notice => {
      notices.push(`${notice.event.skillId}:${notice.event.level}:${"transition" in notice ? notice.transition.kind : notice.stagesUnavailable}`);
    });
    emit(powerStrikeCast);
    await settle();
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(servedAttackShot167Record.timeSeconds + .1);
    showClip(47 / 30, true);
    passLastAniDues();
    passLastAniDues();
    expect(notices).toEqual(["3:1:init", "3:1:shot", "3:1:ended"]);
    wiring.release();
    emit(powerStrikeCast);
    await settle();
    expect(notices).toHaveLength(3);
  });

  it("starts the caster turn toward the target with the first clip, without waiting for facing, and ends it once at the normal cast end while the cast clock runs on", async () => {
    const { calls, casterTurn } = recordedCasterTurn();
    const { wiring, play, emit, showClip, passLastAniDues } = wireWith({ "body-part:7": 7826 }, "S", { casterTurn });
    emit(powerStrikeCast);
    await settle();
    expect(play).toHaveBeenCalledOnce();
    expect(calls).toEqual(["start:native-musveren"]);
    showClip(47 / 30, true);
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

  it.each([12, 14])("names the unsupplied +0x574 aim of MagicType %s and turns toward no target", async magicType => {
    const { calls, casterTurn } = recordedCasterTurn();
    const { wiring, emit } = wireWith({ "body-part:7": 7826 }, "S", { casterTurn, tables: servedTables({ status: "resolved", magicType }) });
    emit(powerStrikeCast);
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
    ["an unlisted caster clip set", { "body-part:7": 7826 }, { clips: { play: () => null, actorClipListing: () => null, previewClock: () => null } },
      "skill-anim-caster-clips-unlisted"],
    ["a refused clip play", { "body-part:7": 7826 }, { clips: { play: () => "caster not spawned", actorClipListing: () => casterListing, previewClock: () => null } },
      "skill-anim-play-refused:caster not spawned"],
  ];
  it.each(unannouncedCases)("announces the stages of a cast as unavailable with %s instead of announcing nothing", async (_label, equipment, patch, reason) => {
    const { wiring, emit } = wireWith(equipment, "S", patch);
    const notices: SkillCastStageNotice[] = [];
    wiring.subscribeStages(notice => { notices.push(notice); });
    emit(powerStrikeCast);
    await settle();
    expect(notices).toEqual([{ event: powerStrikeCast, stagesUnavailable: reason }]);
  });

  it("drops the running cast on a new cast so only the latest cast fires its shot once", async () => {
    const { wiring, emit, stages, showClip } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    showClip(.5);
    const firstCastTransitions = stages();
    emit({ ...powerStrikeCast, level: 2 } as WorldEvent);
    await settle();
    showClip(0);
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(servedAttackShot167Record.timeSeconds + .1);
    expect(firstCastTransitions.map(transition => transition.kind)).toEqual(["init"]);
    expect(wiring.inspection().skill).toBe("3:2");
    expect(stages().map(transition => transition.kind)).toEqual(["init", "shot"]);
  });

  it("names a selected clip the caster listing does not hold as a schedule gap without playing", async () => {
    const play = vi.fn(() => null);
    const { wiring, emit } = wireWith({ "body-part:7": 7826 }, "S", { clips: { play, previewClock: () => null,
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
    const unloaded = wireWith({ "body-part:7": 7826 }, "S", { clips: { play: () => null, actorClipListing: () => null, previewClock: () => null } });
    unloaded.emit(powerStrikeCast);
    await settle();
    expect(unloaded.wiring.inspection()).toMatchObject({ played: 0, schedule: { status: "gap", reason: "skill-anim-caster-clips-unlisted" } });
    const refused = wireWith({ "body-part:7": 7826 }, "S", { clips: { play: () => "The native model was replaced.", actorClipListing: () => casterListing, previewClock: () => null } });
    refused.emit(powerStrikeCast);
    await settle();
    expect(refused.wiring.inspection().selection).toEqual({ status: "gap", reason: "skill-anim-play-refused:The native model was replaced." });
    expect(refused.stages()).toEqual([]);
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

  it("plays only the latest cast when an earlier selection settles after it", async () => {
    const tokens = [deferredToken(), deferredToken()];
    let tokenReads = 0;
    const { wiring, play, emit } = wireWith({ "body-part:7": 7826 }, "S", { tables: {
      ...servedTables(), animationTokenOfSkill: () => tokens[tokenReads++]!.promise } });
    emit(powerStrikeCast);
    emit({ ...powerStrikeCast, level: 2 } as WorldEvent);
    tokens[1]!.resolve({ status: "resolved", token: "S" });
    await settle();
    tokens[0]!.resolve({ status: "resolved", token: "S" });
    await settle();
    expect(play).toHaveBeenCalledOnce();
    expect(wiring.inspection()).toMatchObject({ casts: 2, played: 1, skill: "3:2" });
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

  it("stops listening on release", async () => {
    const { wiring, play, emit, listeners } = wireWith({ "body-part:7": 7826 });
    wiring.release();
    emit(powerStrikeCast);
    await settle();
    expect(listeners).toHaveLength(0);
    expect(play).not.toHaveBeenCalled();
  });
});

describe("skill cast animation clock hold", () => {
  const castSecondsOf = (wiring: ReturnType<typeof wireWith>["wiring"]) => (wiring.inspection().schedule as { castSeconds: number }).castSeconds;
  const runFrames = (wiring: ReturnType<typeof wireWith>["wiring"], frames: number) => {
    for (let frame = 0; frame < frames; frame += 1) wiring.update(wiring.clockStep(frameSecondsCap));
  };

  it("passes every frame step through while no stop is armed, so normal play keeps its clock", async () => {
    const { wiring, emit, showClip } = wireWith({ "body-part:7": 7826 });
    expect(wiring.clockStep(frameSecondsCap)).toBe(frameSecondsCap);
    emit(powerStrikeCast);
    await settle();
    showClip(.05);
    runFrames(wiring, 3);
    expect(castSecondsOf(wiring)).toBeCloseTo(.3, 12);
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
    const { wiring, emit, showClip } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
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

  it("lands the caster clip on the AttackShot notify, holds at the shot transition, admits the 1.2 s stop after it and stops holding once released", async () => {
    const { wiring, emit, stages, playClipFrame } = wireWith({ "body-part:7": 7826 });
    emit(powerStrikeCast);
    await settle();
    const schedule = wiring.inspection().schedule as Extract<SkillCastScheduleInspection, { status: "scheduled" }>;
    const notifySeconds = servedAttackShot167Record.timeSeconds;
    wiring.holdClock({ cast: 1, kind: "shot" });
    let tweenRemainingSeconds = schedule.slices[0]!.tweenSeconds, clipSeconds = 0;
    for (let frame = 0; frame < 40 && !wiring.clockStopReached(); frame += 1) {
      const castStepSeconds = wiring.clockStep(frameSecondsCap), tweenSpentSeconds = Math.min(tweenRemainingSeconds, castStepSeconds);
      tweenRemainingSeconds -= tweenSpentSeconds;
      clipSeconds += (castStepSeconds - tweenSpentSeconds) * schedule.playRate;
      playClipFrame(clipSeconds, castStepSeconds);
    }
    const shot = stages().find(transition => transition.kind === "shot");
    expect(shot).toMatchObject({ kind: "shot", pending: 2, notifyClipSeconds: notifySeconds });
    expect(shot!.kind === "shot" ? shot!.clipSeconds : Number.NaN).toBeCloseTo(notifySeconds, 12);
    expect(shot!.atSeconds).toBeCloseTo(schedule.slices[0]!.tweenSeconds + notifySeconds / schedule.playRate, 12);
    expect(wiring.clockStep(frameSecondsCap)).toBe(0);
    expect(castSecondsOf(wiring)).toBe(shot!.atSeconds);
    wiring.holdClock({ cast: 1, kind: "cast-seconds", castSeconds: 1.2 });
    runFrames(wiring, 3);
    expect(castSecondsOf(wiring)).toBe(1.2);
    wiring.release();
    expect(wiring.clockStep(frameSecondsCap)).toBe(frameSecondsCap);
  });
});
