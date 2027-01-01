import type { SkillMagicTypeRead } from "../../src/assets/native/skillgrpCastColumns";
import { describe, expect, it, vi } from "vitest";
import type { ActorClipListing, ActorClipPlayRequest } from "../../src/animation/actorClipPlayback";
import type { NativeClipClockStepper } from "./support/nativeActorClockFixture";
import { castClipClockStepperOfPlay } from "./support/castClipClock";
import { wireSkillCastAnimation, type SkillCastAnimationContext } from "../../src/animation/skillCastAnimationWiring";
import { loadingSelectionDroppedAtMagicCancelGap, magicStopWaitPoseBlendUnmeasuredGap, skillCastCasterDeadRefusal, supersedingCastRw12Answer, supersedingTypeZeroTransientCaseUnportedGap } from "../../src/animation/skillCastNativeActionStopGaps";
import type { WorldEvent } from "../../src/world/worldTypes";
import { animationFamiliesDocument, packageWithAnimationFamilies } from "./support/nativeAnimationFamiliesFixture";
import {
  servedIceBoltHitTimeMilliseconds, servedIceBoltMagicType, servedIceBoltToken, servedMMagicCastClips, servedMMagicCastReferences, servedMMagicWeaponTypes,
} from "./support/servedIceBoltClipsFixture";
import { sandboxCasterContext } from "./support/skillCastCasterFixture";
import { castSpeedRateOfCaseRow1177CastSpeed1, rw7CastTimingCases } from "./support/rw7CastTimingCases";
import { servedIceBoltRow } from "./support/servedSkillgrpFixture";
import { skillCastAgentFlyingTimeUnservedGap } from "../../src/animation/skillCastHitOffset";
import { skillCastSpeedRateUnservedGap } from "../../src/animation/skillCastSchedule";
import { readCastSkillIndex } from "../../src/effects/castSkillIndex";
import { servedSkillCastHitOffsetAgents, skillEffectAgentFlyingTimeUeZeroReasonPrefix } from "../../src/effects/servedSkillEffectAgent";
import { servedSkillEffectAgentRecord } from "./support/servedSkillEffectAgentFixture";
import { firstMagicProcessTickSource } from "./support/skillCastFirstMagicProcessTick";

const localPlayerId = "local-player";
const iceBoltSkillId = 1184;
const iceBoltCast: WorldEvent = { type: "skill-cast", casterId: localPlayerId, skillId: iceBoltSkillId, level: 1, hitTimeMilliseconds: servedIceBoltHitTimeMilliseconds, magicSkillUseFirstShortList: [],
  targetId: "native-musveren" };
const casterListing: ActorClipListing = { clips: [...servedMMagicCastClips(), { name: "Wait_Hand_MMagic", durationSeconds: 1, events: [] }], eventsWithoutClip: [] };
const frameSeconds = 1 / 60;
const f32Digits = 6;
const undecodedTokenCast: WorldEvent = { ...iceBoltCast, skillId: 1 } as WorldEvent;
const castEndFinishedOnce = { clip: "CastEnd_MMagic", rate: 1, tweenSeconds: 0, loop: false };

function settle(): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, 0); });
}

interface FTokenCaster {
  readonly description: string | null;
  readonly effectComponentRecords: readonly unknown[];
  readonly castSpeedRate: number | null;
}

const fTokenCasterWithoutAgent: FTokenCaster = { description: null, effectComponentRecords: [], castSpeedRate: castSpeedRateOfCaseRow1177CastSpeed1 };

function iceBoltCasterServing(flyingTime: Readonly<Record<string, unknown>>): FTokenCaster {
  return { description: servedIceBoltRow.description, castSpeedRate: castSpeedRateOfCaseRow1177CastSpeed1, effectComponentRecords: [servedSkillEffectAgentRecord({
    skillId: iceBoltSkillId, level: 1, reference: servedIceBoltRow.description, flyingTime })] };
}

const potionStyleSkillId = 2036;
const skillWithoutRowId = 99999;
const skillWhoseTokenReadFails = 88888;

function castStyleOfSkill(skillId: number): SkillMagicTypeRead {
  if (skillId === skillWithoutRowId) return { status: "unresolved", reason: "skillgrp-row-absent" };
  return { status: "resolved", magicType: skillId === potionStyleSkillId ? 0 : servedIceBoltMagicType };
}

function wireIceBolt(listing: ActorClipListing = casterListing, refusedClip: string | null = null, caster: FTokenCaster = fTokenCasterWithoutAgent) {
  const listeners: ((event: WorldEvent) => void)[] = [];
  let casterClip: NativeClipClockStepper | null = null, clipRate = 1;
  const meleeAttackStops = vi.fn(), moveStops = vi.fn(), channelReleases = vi.fn();
  let casterDead = false;
  const play = vi.fn((_entityId: string, clip: string, request?: ActorClipPlayRequest): string | null => {
    if (clip === refusedClip) return "The native model was replaced.";
    casterClip = castClipClockStepperOfPlay(listing.clips.find(listed => listed.name === clip)!, request); clipRate = request?.rate ?? 1;
    return null;
  });
  const context: SkillCastAnimationContext = {
    casterId: localPlayerId,
    casterPackage: packageWithAnimationFamilies({ ...animationFamiliesDocument(servedMMagicCastReferences), section: "MMagic", weaponTypes: servedMMagicWeaponTypes }),
    casterEquipment: () => undefined,
    tables: { animationTokenOfSkill: skillId => skillId === skillWhoseTokenReadFails ? Promise.reject(new Error("token read failed"))
        : Promise.resolve({ status: "resolved", token: skillId === iceBoltSkillId ? servedIceBoltToken : "D" }),
      magicTypeOfSkill: skillId => Promise.resolve(castStyleOfSkill(skillId)),
      loadedMagicTypeOfSkill: castStyleOfSkill,
      hitOffsetAgentOfSkill: servedSkillCastHitOffsetAgents(() => Promise.resolve({ status: "resolved", description: caster.description }),
        readCastSkillIndex(caster.effectComponentRecords)),
      handnessOfItem: () => Promise.resolve({ status: "unlisted" }) },
    clips: { play, actorClipListing: () => listing, previewClock: () => casterClip?.clock ?? null, releaseChannelZeroToMovementUpdate: channelReleases },
    ...sandboxCasterContext(),
    casterMeleeAttack: { stopNativeAction: meleeAttackStops }, casterStopMove: moveStops, casterDead: () => casterDead,
  };
  const wiring = wireSkillCastAnimation(context);
  if (caster.castSpeedRate !== null) wiring.setServedCastSpeedRate(caster.castSpeedRate);
  wiring.followSkillCasts({ subscribe: listener => { listeners.push(listener); return () => undefined; } });
  const emit = (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); };
  const runFor = (seconds: number) => {
    for (let elapsed = 0; elapsed < seconds; elapsed += frameSeconds) {
      casterClip?.advance(frameSeconds, clipRate);
      wiring.update(frameSeconds);
    }
  };
  const plays = () => play.mock.calls.map(([, clip, request]) => ({ clip, ...request }));
  return { wiring, play, emit, runFor, plays, meleeAttackStops, moveStops, channelReleases, killCaster: () => { casterDead = true; } };
}

describe("skill cast wiring of the f token slices of a caster without an effect agent", () => {
  it(`plays CastMid at tween 0.2 in the first MagicProcess tick, the looped CastEnd and MagicThrow, each at the rate on its AniDues (${firstMagicProcessTickSource})`, async () => {
    const { wiring, emit, runFor, plays } = wireIceBolt();
    emit(iceBoltCast);
    await settle();
    expect(plays()).toEqual([]);
    runFor(frameSeconds);
    expect(plays()).toEqual([{ clip: "CastMid_MMagic", rate: 1, tweenSeconds: Math.fround(.2), loop: false }]);
    runFor(5);
    expect(plays()).toEqual([
      { clip: "CastMid_MMagic", rate: 1, tweenSeconds: Math.fround(.2), loop: false },
      { clip: "CastEnd_MMagic", rate: 1, tweenSeconds: 0, loop: true },
      { clip: "MagicThrow_MMagic", rate: 1, tweenSeconds: 0, loop: false }]);
    const schedule = wiring.inspection().schedule;
    expect(schedule?.status === "scheduled" && schedule.transitions.map(transition => transition.kind))
      .toEqual(["init", "slice", "slice", "slice", "shot", "ended"]);
    expect(wiring.inspection()).toMatchObject({ played: 1, skill: "1184:1", token: "f", selection: { status: "selected", flexibleSlice: 1 } });
  });

  it("plays every slice at the served B with tween 0.2 / B, case row row 1177, hit 4000, cast speed 2.0 (q2)", async () => {
    const row = rw7CastTimingCases["row 1177, hit 4000, cast speed 2.0"];
    const { wiring, emit, runFor, plays } = wireIceBolt(casterListing, null, { ...fTokenCasterWithoutAgent, castSpeedRate: row.castSpeedRate });
    emit(iceBoltCast);
    await settle();
    runFor(frameSeconds);
    expect(plays()[0]).toMatchObject({ clip: "CastMid_MMagic", rate: row.castSpeedRate, tweenSeconds: row.tweenSeconds });
    expect(wiring.inspection().schedule).toMatchObject({ status: "scheduled", castSpeedRate: row.castSpeedRate, hitOffsetSeconds: Math.fround(.15),
      gaps: expect.arrayContaining(["skill-effect-agent-assignment-untraced:pawn+0x4f0"]) });
  });

  it.each([
    ["row 345, type 7 with agent 0.4", { status: "authored", seconds: rw7CastTimingCases["row 345, type 7 with agent 0.4"].agent.flyingTimeSeconds }],
    ["row 3167, type 2 with agent 0", { status: "absent", reason: `${skillEffectAgentFlyingTimeUeZeroReasonPrefix}Engine.SkillVisualEffect` }],
  ] as const)("plays the Ice Bolt slices at the hit offset its served agent FlyingTime gives, case row %s (q9)", async (rowName, flyingTime) => {
    const { wiring, emit, runFor, plays } = wireIceBolt(casterListing, null, iceBoltCasterServing(flyingTime));
    emit(iceBoltCast);
    await settle();
    runFor(frameSeconds);
    expect(plays().map(played => played.clip)).toEqual(["CastMid_MMagic"]);
    expect(wiring.inspection().schedule).toMatchObject({ status: "scheduled", hitOffsetSeconds: expect.closeTo(rw7CastTimingCases[rowName].hitOffsetSeconds, f32Digits) });
  });

  it("plays nothing and names the unserved FlyingTime of the Ice Bolt agent whose cast skill has no served record (q9)", async () => {
    const { wiring, emit, plays } = wireIceBolt(casterListing, null, { ...fTokenCasterWithoutAgent, description: servedIceBoltRow.description });
    emit(iceBoltCast);
    await settle();
    expect(plays()).toEqual([]);
    expect(wiring.inspection().schedule).toEqual({ status: "gap", reason: `${skillCastAgentFlyingTimeUnservedGap}:${servedIceBoltRow.description}` });
  });

  it("plays nothing and names the unserved B for a loop slice cast (q2)", async () => {
    const { wiring, emit, plays } = wireIceBolt(casterListing, null, { ...fTokenCasterWithoutAgent, castSpeedRate: null });
    emit(iceBoltCast);
    await settle();
    expect(plays()).toEqual([]);
    expect(wiring.inspection().schedule).toEqual({ status: "gap", reason: skillCastSpeedRateUnservedGap });
  });

  it("zeroes only the slice whose clip the caster listing lacks and never plays it", async () => {
    const { wiring, emit, runFor, plays } = wireIceBolt({ clips: casterListing.clips.filter(clip => clip.name !== "CastMid_MMagic"), eventsWithoutClip: [] });
    emit(iceBoltCast);
    await settle();
    expect(plays()).toEqual([]);
    runFor(5);
    expect(plays().map(played => played.clip)).toEqual(["CastEnd_MMagic", "MagicThrow_MMagic"]);
    expect(wiring.inspection().schedule).toMatchObject({ status: "scheduled", slices: [{ clip: null, zeroedReason: "skill-anim-clip-unlisted:CastMid_MMagic" },
      { clip: "CastEnd_MMagic" }, { clip: "MagicThrow_MMagic" }] });
  });

  it(`stops a running cast with the native action stop once the next packet is accepted, so its later slices never play and only the latest cast runs (${supersedingCastRw12Answer})`, async () => {
    const { wiring, emit, runFor, plays } = wireIceBolt();
    const endedReasons: string[] = [];
    wiring.subscribeStages(notice => { if ("transition" in notice && notice.transition.kind === "ended") endedReasons.push(notice.transition.reason); });
    emit(iceBoltCast);
    await settle();
    runFor(2.1);
    expect(plays().map(played => played.clip)).toEqual(["CastMid_MMagic", "CastEnd_MMagic"]);
    emit({ ...iceBoltCast, level: 2 } as WorldEvent);
    await settle();
    expect(endedReasons).toEqual(["native-action-stop"]);
    runFor(5);
    expect(plays().map(played => played.clip)).toEqual(["CastMid_MMagic", "CastEnd_MMagic", "CastMid_MMagic", "CastEnd_MMagic", "MagicThrow_MMagic"]);
    expect(wiring.inspection()).toMatchObject({ casts: 2, played: 2, skill: "1184:2" });
  });

  it("leaves the running cast and the melee action for a packet with a negative hit time or no skill row, and names the unported type 0 stop instead of stopping (RW12-1)", async () => {
    const { wiring, emit, runFor, meleeAttackStops } = wireIceBolt();
    const endedReasons: string[] = [];
    wiring.subscribeStages(notice => { if ("transition" in notice && notice.transition.kind === "ended") endedReasons.push(notice.transition.reason); });
    emit(iceBoltCast);
    await settle();
    runFor(2.1);
    emit({ ...iceBoltCast, level: 2, hitTimeMilliseconds: -1 } as WorldEvent);
    await settle();
    emit({ ...iceBoltCast, skillId: skillWithoutRowId } as WorldEvent);
    await settle();
    emit({ ...iceBoltCast, skillId: potionStyleSkillId } as WorldEvent);
    await settle();
    expect(endedReasons).toEqual([]);
    expect(meleeAttackStops).toHaveBeenCalledTimes(1);
    expect(wiring.inspection().supersedingGaps).toEqual([supersedingTypeZeroTransientCaseUnportedGap]);
  });

  it("stops the move, the melee action and the running cast for each accepted packet, and hands channel 0 to the next movement update when the packet starts no cast (RW12-1 case f)", async () => {
    const { wiring, emit, runFor, plays, meleeAttackStops, moveStops, channelReleases } = wireIceBolt();
    const endedReasons: string[] = [];
    wiring.subscribeStages(notice => { if ("transition" in notice && notice.transition.kind === "ended") endedReasons.push(notice.transition.reason); });
    emit(iceBoltCast);
    await settle();
    runFor(2.1);
    emit(undecodedTokenCast);
    await settle();
    runFor(5);
    expect(endedReasons).toEqual(["native-action-stop"]);
    expect(meleeAttackStops).toHaveBeenCalledTimes(2);
    expect(moveStops).toHaveBeenCalledTimes(2);
    expect(channelReleases.mock.calls).toEqual([[localPlayerId]]);
    expect(plays()).toHaveLength(2);
    expect(wiring.inspection()).toMatchObject({ casts: 2, played: 1, token: "D", selection: { status: "gap", reason: "skill-anim-token-undecoded:D" } });
  });

  it("leaves an accepted cast running when a type 0 packet follows it before either selection is read, and keeps each gap once (RW12-1)", async () => {
    const { wiring, emit, runFor, meleeAttackStops, moveStops, channelReleases } = wireIceBolt();
    const endedReasons: string[] = [];
    wiring.subscribeStages(notice => { if ("transition" in notice && notice.transition.kind === "ended") endedReasons.push(notice.transition.reason); });
    emit(iceBoltCast);
    await settle();
    runFor(2.1);
    emit({ ...iceBoltCast, level: 2 } as WorldEvent);
    emit({ ...iceBoltCast, skillId: potionStyleSkillId } as WorldEvent);
    await settle();
    expect(endedReasons).toEqual(["native-action-stop"]);
    expect([meleeAttackStops.mock.calls.length, moveStops.mock.calls.length]).toEqual([2, 2]);
    expect(channelReleases).not.toHaveBeenCalled();
    expect(wiring.inspection()).toMatchObject({ casts: 3, played: 2, skill: "2036:1", supersedingGaps: [supersedingTypeZeroTransientCaseUnportedGap] });
    emit({ ...iceBoltCast, skillId: potionStyleSkillId } as WorldEvent);
    await settle();
    expect(wiring.inspection().supersedingGaps).toEqual([supersedingTypeZeroTransientCaseUnportedGap]);
  });

  it("runs an accepted packet's StopMove, melee stop and NActionStop at receipt, so a later MagicSkillCanceled only drops its pending cast and a later move is never stopped (RW12-1)", async () => {
    const { wiring, emit, runFor, meleeAttackStops, moveStops } = wireIceBolt();
    const endedReasons: string[] = [], unavailable: string[] = [];
    wiring.subscribeStages(notice => {
      if ("transition" in notice && notice.transition.kind === "ended") endedReasons.push(notice.transition.reason);
      else if ("stagesUnavailable" in notice) unavailable.push(notice.stagesUnavailable);
    });
    emit(iceBoltCast);
    expect([meleeAttackStops.mock.calls.length, moveStops.mock.calls.length]).toEqual([1, 1]);
    await settle();
    runFor(2.1);
    emit({ ...iceBoltCast, level: 2 } as WorldEvent);
    expect(endedReasons).toEqual(["native-action-stop"]);
    expect([meleeAttackStops.mock.calls.length, moveStops.mock.calls.length]).toEqual([2, 2]);
    emit({ type: "skill-cast-canceled", casterId: localPlayerId });
    await settle();
    expect(unavailable).toEqual([loadingSelectionDroppedAtMagicCancelGap]);
    expect([meleeAttackStops.mock.calls.length, moveStops.mock.calls.length]).toEqual([2, 2]);
    expect(wiring.inspection()).toMatchObject({ casts: 2, played: 1 });
  });

  it("hands channel 0 to the movement update when an accepted packet stopped the cast at receipt and its selection read then fails (RW12-1 case f)", async () => {
    const { wiring, emit, runFor, channelReleases } = wireIceBolt();
    const endedReasons: string[] = [], unavailable: string[] = [];
    wiring.subscribeStages(notice => {
      if ("transition" in notice && notice.transition.kind === "ended") endedReasons.push(notice.transition.reason);
      else if ("stagesUnavailable" in notice) unavailable.push(notice.stagesUnavailable);
    });
    emit(iceBoltCast);
    await settle();
    runFor(2.1);
    emit({ ...iceBoltCast, skillId: skillWhoseTokenReadFails } as WorldEvent);
    await settle();
    expect(endedReasons).toEqual(["native-action-stop"]);
    expect(unavailable).toEqual(["skill-anim-read-failed:token read failed"]);
    expect(channelReleases.mock.calls).toEqual([[localPlayerId]]);
  });

  it("keeps the running cast's inspection through a packet that keeps the cast and still announces that packet's refusal (RW12-1)", async () => {
    const { wiring, emit, runFor } = wireIceBolt();
    const unavailable: string[] = [];
    wiring.subscribeStages(notice => { if ("stagesUnavailable" in notice) unavailable.push(notice.stagesUnavailable); });
    emit(iceBoltCast);
    await settle();
    runFor(2.1);
    emit({ ...iceBoltCast, skillId: potionStyleSkillId } as WorldEvent);
    await settle();
    expect(wiring.inspection()).toMatchObject({ casts: 2, played: 1, skill: "1184:1", schedule: { status: "scheduled" } });
    expect(unavailable).toHaveLength(1);
    expect(unavailable[0]).toMatch(/^skill-cast-init-refused:cast-style-0:/);
  });

  it("ignores every packet for a dead caster, with no stop, no prime and no cast, as OnReceiveMagicSkillUse returns first (RW12-1)", async () => {
    const { wiring, emit, runFor, plays, meleeAttackStops, moveStops, killCaster } = wireIceBolt();
    const unavailable: string[] = [];
    wiring.subscribeStages(notice => { if ("stagesUnavailable" in notice) unavailable.push(notice.stagesUnavailable); });
    killCaster();
    emit(iceBoltCast);
    await settle();
    runFor(1);
    expect(plays()).toEqual([]);
    expect([meleeAttackStops.mock.calls.length, moveStops.mock.calls.length]).toEqual([0, 0]);
    expect(unavailable).toEqual([skillCastCasterDeadRefusal]);
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 0, schedule: { status: "gap", reason: skillCastCasterDeadRefusal } });
  });

  it(`replays nothing for a cast superseded before its first MagicProcess tick, which played no slice, even when the live clip is its looped CastEnd (${firstMagicProcessTickSource})`, async () => {
    const { wiring, emit, runFor, plays } = wireIceBolt();
    emit(iceBoltCast);
    await settle();
    runFor(2.1);
    emit({ ...iceBoltCast, level: 2 } as WorldEvent);
    await settle();
    expect(plays()).toEqual([{ clip: "CastMid_MMagic", rate: 1, tweenSeconds: Math.fround(.2), loop: false },
      { clip: "CastEnd_MMagic", rate: 1, tweenSeconds: 0, loop: true }]);
    const castSupersededBeforeItsFirstTick = wiring.inspection().schedule;
    if (castSupersededBeforeItsFirstTick?.status !== "scheduled") throw new Error("The level 2 Ice Bolt cast was not scheduled.");
    expect(castSupersededBeforeItsFirstTick.slices.some(slice => slice.loop && slice.clip === "CastEnd_MMagic")).toBe(true);
    emit({ ...iceBoltCast, level: 3 } as WorldEvent);
    await settle();
    expect(plays()).toHaveLength(2);
    expect(castSupersededBeforeItsFirstTick.transitions.map(transition => transition.kind === "ended" ? transition.reason : transition.kind))
      .toEqual(["init", "native-action-stop"]);
    runFor(frameSeconds);
    expect(plays().slice(2).map(played => played.clip)).toEqual(["CastMid_MMagic"]);
    expect(wiring.inspection()).toMatchObject({ casts: 3, played: 3, skill: "1184:3" });
  });

  it("keeps the cast running to its slice end and finishes the looped CastEnd into the wait clip when the MagicThrow play is refused (RW-7 q6)", async () => {
    const { wiring, emit, runFor, plays } = wireIceBolt(casterListing, "MagicThrow_MMagic");
    emit(iceBoltCast);
    await settle();
    runFor(5);
    expect(plays().map(played => played.clip)).toEqual(["CastMid_MMagic", "CastEnd_MMagic", "MagicThrow_MMagic", "CastEnd_MMagic"]);
    expect(plays()[3]).toEqual(castEndFinishedOnce);
    const schedule = wiring.inspection().schedule;
    expect(schedule?.status === "scheduled" && schedule.transitions.map(transition => transition.kind === "ended" ? transition.reason : transition.kind))
      .toEqual(["init", "slice", "slice", "slice", "slice-end"]);
    expect(wiring.inspection().selection).toEqual({ status: "gap", reason: "skill-anim-play-refused:The native model was replaced." });
  });

  it("names the MagicStop wait pose blend with its clip slot only when the stop lands on CastMid or CastEnd, and none on MagicThrow (RW-6 q2)", async () => {
    const waitPoseBlendGapsAtStopOn = async (stoppedClip: string) => {
      const { wiring, emit, runFor, plays } = wireIceBolt();
      emit(iceBoltCast);
      await settle();
      for (let frame = 0; plays().at(-1)?.clip !== stoppedClip && frame < 600; frame += 1) runFor(frameSeconds);
      runFor(frameSeconds);
      wiring.stopNativeAction();
      const schedule = wiring.inspection().schedule;
      expect(schedule?.status === "scheduled" && schedule.transitions.at(-1)).toMatchObject({ kind: "ended", reason: "native-action-stop" });
      return (schedule?.status === "scheduled" ? schedule.gaps : []).filter(gap => gap.startsWith(magicStopWaitPoseBlendUnmeasuredGap));
    };
    expect(await waitPoseBlendGapsAtStopOn("CastMid_MMagic")).toEqual([`${magicStopWaitPoseBlendUnmeasuredGap}:CastMidAnimName+0xeec`]);
    expect(await waitPoseBlendGapsAtStopOn("CastEnd_MMagic")).toEqual([`${magicStopWaitPoseBlendUnmeasuredGap}:CastEndAnimName+0xf2c`]);
    expect(await waitPoseBlendGapsAtStopOn("MagicThrow_MMagic")).toEqual([]);
  });
});
