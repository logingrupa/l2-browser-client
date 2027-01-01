import { describe, expect, it, vi } from "vitest";
import type { ActorClipListing, ActorClipPlayRequest } from "../../src/animation/actorClipPlayback";
import { createPawnLocomotionAnimation, type PawnChannelRequest, type PawnChannelZero } from "../../src/animation/pawnLocomotionAnimation";
import { wireSkillCastAnimation, type SkillCastStageNotice } from "../../src/animation/skillCastAnimationWiring";
import { loadingSelectionDroppedAtMagicCancelGap, skillCastMagicCancelGaps } from "../../src/animation/skillCastNativeActionStopGaps";
import type { SkillCastStageTransition } from "../../src/animation/skillCastStageRunner";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { localPlayerLastSliceOverrideFlagClear, type SkillAnimationLastSliceOverride } from "../../src/assets/native/skillAnimationSelection";
import type { SkillAnimationTokenRead } from "../../src/assets/native/skillgrpCastColumns";
import { createLocalPlayerAnimation } from "../../src/runtime/localPlayerAnimation";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import type { WorldEvent } from "../../src/world/worldTypes";
import { servedCharacterZeroPlayerProfile } from "../support/nativeActorCatalogFixtures";
import type { NativeClipClockStepper } from "./support/nativeActorClockFixture";
import { castClipClockStepperOfPlay } from "./support/castClipClock";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterHandWaitPoseReferences,
  servedMFighterRunAndWaitReferences, servedMFighterSpecialAttackReferences,
} from "./support/nativeAnimationFamiliesFixture";
import { castSpeedRateOfCaseRow1177CastSpeed1, rw7CastTimingCases } from "./support/rw7CastTimingCases";
import { rw8Q3IceBoltCast } from "./support/rw8SkillAgentCases";
import { servedMFighterCastReferences } from "./support/servedIceBoltClipsFixture";
import { servedMFighterCastClip } from "./support/servedMFighterCastClipsFixture";
import { servedPowerStrikeMagicType, servedSpecialAttackClip } from "./support/servedSpecialAttackClipFixture";
import {
  servedPowerStrikeCastSoundKey, servedPowerStrikeRowBundle, skillSoundCasterMeshTypeSelection, skillSoundMemberSelection, skillSoundRowBundle,
} from "./support/servedPowerStrikeSkillSoundRowFixture";
import { recordedCasterTurn, servedSkillWithoutHitOffsetAgent } from "./support/skillCastCasterFixture";
import { createPawnEquipmentApplyQueue } from "../../src/assets/native/pawnEquipmentApplyQueue";
import {
  agentDispatchPath, deferredRowBundleOutcome, initTransition, powerStrikeCast, reviewedFighterMeshClass, shotTransition, wireSounds,
} from "./support/skillSoundStagesHarness";

const casterId = "local-player";
const rw6Gremlin = "rw6-gremlin";
const frameSeconds = 1 / 60;
const millisecondsPerSecond = 1000;
const rw6NonAttackSpeedRate = 1;
const rw6CancelCases = {
  "cast: Power Strike: cancel at 700 ms": { skillId: 3, hitMilliseconds: 1080, stopMilliseconds: 700, clipBefore: "SpAtk01_1HS_MFighter", playsInStop: [] },
  "cast: Ice Bolt: cancel at 1500 ms": { skillId: 1184, hitMilliseconds: 4000, stopMilliseconds: 1503, clipBefore: "CastMid_MFighter",
    playsInStop: [["Wait_1HS_MFighter", 1, 0, 1, "0x105128a7"]] },
  "cast: Ice Bolt: cancel 60 ms after the AttackShot": { skillId: 1184, hitMilliseconds: 4000, stopMilliseconds: 3830, attackShotMilliseconds: 3770,
    clipBefore: "MagicThrow_MFighter", playsInStop: [] },
  "flight: Skill 1177: cancel 60 ms after the AttackShot": { skillId: 1177, hitMilliseconds: 1500, stopMilliseconds: 1047, attackShotMilliseconds: 983,
    clipBefore: "Magicshot_MFighter", playsInStop: [["Wait_1HS_MFighter", 1, 0, 1, "0x105128a7"]] },
} as const;
const rw6NextTickWaitPlay = { name: "Wait_1HS_MFighter", rate: 1, tween: 0.20000000298023224, loop: 1, caller: "0x1062506a" };
const rw6SwordEquipment = { "body-part:7": 7826 };
const rw6MagicShotReference = { key: "MagicShotAnimName[1]", reference: "Magicshot_MFighter", selectionPath: "base-class-direct-getter", status: "exact",
  matchingExportedClips: [{ name: "Magicshot_MFighter" }] };
const swordCasterPackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterSpecialAttackReferences, ...servedMFighterRunAndWaitReferences,
  ...servedMFighterCastReferences, rw6MagicShotReference]));
const swordCasterListing: ActorClipListing = { clips: [servedSpecialAttackClip(), ...["CastMid_MFighter", "CastEnd_MFighter", "MagicThrow_MFighter",
  "Magicshot_MFighter"].map(servedMFighterCastClip), { name: "Wait_1HS_MFighter", durationSeconds: 1, events: [] }], eventsWithoutClip: [] };
const magicShotLastSlice: SkillAnimationLastSliceOverride = { flag: "set", lookupClip: "Magicshot_MFighter" };
const magicCanceled: SkillCastStageTransition = { kind: "ended", atSeconds: 1.503, reason: "magic-cancel", effectEntries: "destroyed-by-magic-cancel" };
const liveMemberNumeric = { soundVolume: 250, soundRadius: 40 };
const liveVoiceNumeric = { soundVolume: 250, soundRadius: 50 };
const stopSpellSoundAwaitingRowBundleGap = "skill-sound-stop-spell-sound-waits-for-row-bundle:native-StopSpellSound-0x104eec60-stops-at-the-cancel";
const rw6SoundKeys = { iceBoltCast: "native-combat:rw6-ice_bolt_cast", element: "native-combat:rw6-M_HFighter_Element",
  windStrikeCast: "native-combat:rw6-wind_strike_cast", windStrikeShot: "native-combat:rw6-wind_strike_shot", shotVoice: "native-combat:rw6-M_HFighter_Shot" };

type Rw6CancelCase = (typeof rw6CancelCases)[keyof typeof rw6CancelCases];

interface SwordCast {
  readonly token: string;
  readonly magicType: number;
  readonly lastSliceOverride?: SkillAnimationLastSliceOverride;
  readonly animationToken?: () => Promise<SkillAnimationTokenRead>;
}

const powerStrike: SwordCast = { token: "S", magicType: servedPowerStrikeMagicType };
const iceBolt: SwordCast = { token: "f", magicType: rw8Q3IceBoltCast.magicType };
const skill1177: SwordCast = { token: "f", magicType: rw7CastTimingCases["row 1177, hit 1500, cast speed 1.0"].magicType, lastSliceOverride: magicShotLastSlice };

async function settle() {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
}

function castEventOf(cancelCase: Rw6CancelCase): WorldEvent {
  return { type: "skill-cast", casterId, skillId: cancelCase.skillId, level: 1, hitTimeMilliseconds: cancelCase.hitMilliseconds, magicSkillUseFirstShortList: [], targetId: rw6Gremlin };
}

function waitRequestOfCaseRow([clip, rate, tweenSeconds]: readonly [string, number, number, number, string]): PawnChannelRequest {
  return { kind: "play", clip, pacing: { rate, tweenSeconds } };
}

const keepChannelRequest: PawnChannelRequest = { kind: "keep" };

function wireSwordCaster(cast: SwordCast) {
  const listeners: ((event: WorldEvent) => void)[] = [], notices: SkillCastStageNotice[] = [], magicCancelRequests: PawnChannelRequest[] = [];
  let casterClip: NativeClipClockStepper | null = null, clockRate = 1, channelClip: string | null = null;
  const locomotion = createPawnLocomotionAnimation({ families: memoizedAnimationFamilyClipsOrFailure(swordCasterPackage),
    weaponType: () => ({ status: "resolved", weaponType: 1 }), runStart: () => npcRunsFromFirstTick, animationRates: undefined });
  locomotion.setServedMoveMultiplier(rw6NonAttackSpeedRate);
  const channel = (): PawnChannelZero => ({ clip: channelClip, rate: 1, elapsedSeconds: 0, completed: false,
    isLoadedClip: clip => swordCasterListing.clips.some(listed => listed.name === clip) });
  const play = vi.fn((_entityId: string, clip: string, request?: ActorClipPlayRequest): string | null => {
    casterClip = castClipClockStepperOfPlay(swordCasterListing.clips.find(listed => listed.name === clip)!, request);
    channelClip = clip; clockRate = request?.rate ?? 1;
    return null;
  });
  const runPawnMagicCancel = () => {
    casterClip = null;
    const request = locomotion.playMagicCancelWait(channel());
    magicCancelRequests.push(request);
    if (request.kind === "play") channelClip = request.clip;
  };
  const { calls: turnCalls, casterTurn } = recordedCasterTurn();
  const wiring = wireSkillCastAnimation({ casterId, casterPackage: swordCasterPackage, casterEquipment: () => rw6SwordEquipment,
    tables: { animationTokenOfSkill: cast.animationToken ?? (() => Promise.resolve({ status: "resolved", token: cast.token })),
      magicTypeOfSkill: () => Promise.resolve({ status: "resolved", magicType: cast.magicType }),
      loadedMagicTypeOfSkill: () => ({ status: "resolved", magicType: cast.magicType }), hitOffsetAgentOfSkill: servedSkillWithoutHitOffsetAgent,
      handnessOfItem: () => Promise.resolve({ status: "listed", record: { tag: 0, handness: 1, addBone: 0 } }) },
    clips: { play, actorClipListing: () => swordCasterListing, previewClock: () => casterClip?.clock ?? null, releaseChannelZeroToMovementUpdate: () => undefined },
    casterTurn, casterLastSliceOverride: cast.lastSliceOverride ?? localPlayerLastSliceOverrideFlagClear,
    casterEquipmentApply: createPawnEquipmentApplyQueue("user-pawn"), casterMeleeAttack: { stopNativeAction: () => undefined },
    casterStopMove: () => undefined, casterDead: () => false });
  wiring.setServedCastSpeedRate(castSpeedRateOfCaseRow1177CastSpeed1);
  wiring.followSkillCasts({ subscribe: listener => { listeners.push(listener); return () => undefined; } });
  wiring.subscribeStages(notice => { notices.push(notice); });
  const emit = (event: WorldEvent) => {
    for (const listener of [...listeners]) listener(event);
    if (event.type === "skill-cast-canceled" && event.casterId === casterId) runPawnMagicCancel();
  };
  const cancel = () => emit({ type: "skill-cast-canceled", casterId });
  const transitions = (): readonly SkillCastStageTransition[] => {
    const schedule = wiring.inspection().schedule;
    return schedule?.status === "scheduled" ? schedule.transitions : [];
  };
  const castSeconds = () => {
    const schedule = wiring.inspection().schedule;
    return schedule?.status === "scheduled" ? schedule.castSeconds : 0;
  };
  const step = () => {
    casterClip?.advance(frameSeconds, clockRate);
    wiring.update(frameSeconds);
  };
  const runUntil = (reached: () => boolean) => { for (let frame = 0; !reached() && frame < 600; frame += 1) step(); };
  const runFor = (seconds: number) => { for (let elapsed = 0; elapsed < seconds; elapsed += frameSeconds) step(); };
  const nextMovementTick = () => locomotion.tickStationary({ deltaSeconds: frameSeconds, yawRadians: 0, channel: channel() });
  return { wiring, play, emit, cancel, notices, magicCancelRequests, turnCalls, transitions, castSeconds, runUntil, runFor, nextMovementTick,
    channelClip: () => channelClip };
}

async function castUntilCaseStop(cast: SwordCast, cancelCase: Rw6CancelCase) {
  const caster = wireSwordCaster(cast);
  caster.emit(castEventOf(cancelCase));
  await settle();
  if ("attackShotMilliseconds" in cancelCase) {
    caster.runUntil(() => caster.transitions().some(transition => transition.kind === "shot"));
    const shotSeconds = caster.transitions().find(transition => transition.kind === "shot")!.atSeconds;
    const stopAfterShotSeconds = (cancelCase.stopMilliseconds - cancelCase.attackShotMilliseconds) / millisecondsPerSecond;
    caster.runUntil(() => caster.castSeconds() >= shotSeconds + stopAfterShotSeconds);
  } else caster.runUntil(() => caster.castSeconds() >= cancelCase.stopMilliseconds / millisecondsPerSecond);
  expect(caster.channelClip()).toBe(cancelCase.clipBefore);
  return caster;
}

function endedOf(transitions: readonly SkillCastStageTransition[]) {
  return transitions.filter(transition => transition.kind === "ended");
}

describe("skill cast magic cancel, from rea-deliveries/20261230-cast-stop-rw6 cases.json and events.json", () => {
  it("snaps CastMid of Ice Bolt at 1500 ms to the tween 0 looped Wait_1HS at rate +0x6b4, ends the cast as magic-cancel and plays nothing after", async () => {
    const cancelCase = rw6CancelCases["cast: Ice Bolt: cancel at 1500 ms"], caster = await castUntilCaseStop(iceBolt, cancelCase);
    const playsBeforeCancel = caster.play.mock.calls.length;
    caster.cancel();
    expect(caster.magicCancelRequests).toEqual(cancelCase.playsInStop.map(waitRequestOfCaseRow));
    expect(endedOf(caster.transitions())).toEqual([{ kind: "ended", atSeconds: caster.castSeconds(), reason: "magic-cancel", effectEntries: "destroyed-by-magic-cancel" }]);
    expect(caster.turnCalls).toEqual([`start:${rw6Gremlin}`, "end"]);
    caster.runFor(5);
    expect(caster.play.mock.calls.length).toBe(playsBeforeCancel);
    expect(caster.transitions().map(transition => transition.kind)).toEqual(["init", "slice", "ended"]);
  });

  it("plays nothing at the cancel of Power Strike's SpAtk01 at 700 ms and lets the next movement update play the 0.2 tween wait", async () => {
    const cancelCase = rw6CancelCases["cast: Power Strike: cancel at 700 ms"], caster = await castUntilCaseStop(powerStrike, cancelCase);
    caster.cancel();
    expect([cancelCase.playsInStop, caster.magicCancelRequests]).toEqual([[], [keepChannelRequest]]);
    expect(caster.nextMovementTick()).toEqual({ kind: "play", clip: rw6NextTickWaitPlay.name,
      pacing: { rate: rw6NextTickWaitPlay.rate, tweenSeconds: rw6NextTickWaitPlay.tween } });
    expect(endedOf(caster.transitions())).toMatchObject([{ reason: "magic-cancel" }]);
  });

  it("requests no wait over MagicThrow 60 ms after Ice Bolt's AttackShot and makes no cast call after the cancel", async () => {
    const cancelCase = rw6CancelCases["cast: Ice Bolt: cancel 60 ms after the AttackShot"], caster = await castUntilCaseStop(iceBolt, cancelCase);
    const playsBeforeCancel = caster.play.mock.calls.length, transitionsBeforeCancel = caster.transitions().length;
    caster.cancel();
    expect([cancelCase.playsInStop, caster.magicCancelRequests]).toEqual([[], [keepChannelRequest]]);
    caster.runFor(5);
    expect(caster.play.mock.calls.length).toBe(playsBeforeCancel);
    expect(caster.transitions().slice(transitionsBeforeCancel).map(transition => transition.kind === "ended" ? transition.reason : transition.kind))
      .toEqual(["magic-cancel"]);
    expect(caster.nextMovementTick()).toMatchObject({ kind: "play", clip: rw6NextTickWaitPlay.name, pacing: { tweenSeconds: rw6NextTickWaitPlay.tween } });
  });

  it("snaps Magicshot 60 ms after the AttackShot of a CastMid, CastEnd, Magicshot cast as skill 1177 plays it to the tween 0 wait, keeping its shot", async () => {
    const cancelCase = rw6CancelCases["flight: Skill 1177: cancel 60 ms after the AttackShot"], caster = await castUntilCaseStop(skill1177, cancelCase);
    caster.cancel();
    expect(caster.magicCancelRequests).toEqual(cancelCase.playsInStop.map(waitRequestOfCaseRow));
    expect(caster.transitions().map(transition => transition.kind).slice(-2)).toEqual(["shot", "ended"]);
  });

  it("drops a selection still loading at the cancel, so the cast never starts, under the InitSkillProcess-before-MagicCancel gap", async () => {
    let resolveToken: (read: SkillAnimationTokenRead) => void = () => undefined;
    const token = new Promise<SkillAnimationTokenRead>(resolve => { resolveToken = resolve; });
    const caster = wireSwordCaster({ ...iceBolt, animationToken: () => token });
    const cast = castEventOf(rw6CancelCases["cast: Ice Bolt: cancel at 1500 ms"]);
    caster.emit(cast);
    caster.cancel();
    resolveToken({ status: "resolved", token: iceBolt.token });
    await settle();
    expect(caster.play).not.toHaveBeenCalled();
    expect(caster.magicCancelRequests).toEqual([keepChannelRequest]);
    expect(caster.notices).toEqual([{ event: cast, stagesUnavailable: loadingSelectionDroppedAtMagicCancelGap }]);
    expect(caster.wiring.inspection()).toMatchObject({ casts: 1, played: 0, schedule: { status: "gap", reason: loadingSelectionDroppedAtMagicCancelGap } });
  });

  it("does nothing for an idle caster, after a cast ended at its slice end, for a second cancel after Clear(1), or for another caster", async () => {
    const caster = wireSwordCaster(powerStrike);
    caster.cancel();
    expect([caster.notices, caster.magicCancelRequests, caster.turnCalls]).toEqual([[], [keepChannelRequest], []]);
    caster.emit(castEventOf(rw6CancelCases["cast: Power Strike: cancel at 700 ms"]));
    await settle();
    caster.runUntil(() => caster.castSeconds() >= .7);
    caster.emit({ type: "skill-cast-canceled", casterId: rw6Gremlin });
    expect(endedOf(caster.transitions())).toEqual([]);
    caster.cancel();
    caster.cancel();
    expect(endedOf(caster.transitions()).map(ended => ended.reason)).toEqual(["magic-cancel"]);
    expect(caster.magicCancelRequests).toEqual([keepChannelRequest, keepChannelRequest, keepChannelRequest]);
    const finished = wireSwordCaster(powerStrike);
    finished.emit(castEventOf(rw6CancelCases["cast: Power Strike: cancel at 700 ms"]));
    await settle();
    finished.runUntil(() => endedOf(finished.transitions()).length > 0);
    finished.cancel();
    expect([endedOf(finished.transitions()).map(ended => ended.reason), finished.magicCancelRequests]).toEqual([["slice-end"], [keepChannelRequest]]);
  });

  it("names the cancel-only parts it does not port on every scheduled cast", async () => {
    const caster = await castUntilCaseStop(iceBolt, rw6CancelCases["cast: Ice Bolt: cancel at 1500 ms"]);
    const schedule = caster.wiring.inspection().schedule;
    expect(schedule?.status === "scheduled" ? schedule.gaps : []).toEqual(expect.arrayContaining([...skillCastMagicCancelGaps]));
    expect(skillCastMagicCancelGaps).toEqual([loadingSelectionDroppedAtMagicCancelGap,
      "skill-cast-magic-cancel-macro-wait-unported:bMyController-console+0x450-MacroSetUpHitTime-0x101adf20(0,1):no-macros:RW-9.2",
      "skill-cast-magic-cancel-rotation-rate-saved-zero-skip-unported:SetRotationRate-only-when-+0x538-nonzero",
      "skill-cast-magic-cancel-packet-decode-unported:MagicSkillCanceld-0x49:NET-04",
      "skill-cast-magic-cancel-non-local-caster-cast-unpresented:skill-cast-names-the-local-player-only:RW-9.5"]);
  });
});

describe("skill cast magic cancel from the local player animation's server inputs", () => {
  it("calls no stopMove, melee NActionStop or skill cast NActionStop on a cancel, as MagicCancel 0x10512760 calls no NActionStop (q1)", () => {
    const fighter = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
      ...servedMFighterHandCombatWaitWalkAndTurnReferences, ...servedMFighterHandWaitPoseReferences]));
    const localPlayer = createLocalPlayerAnimation({ fighter, playerProfile: servedCharacterZeroPlayerProfile, configuredPlayer: { asset: fighter },
      handnessOfItem: () => Promise.resolve({ status: "unlisted" }), actionCueCoverage: [], appRand: () => 0, runStartOf: () => npcRunsFromFirstTick });
    const calls: string[] = [], listeners: ((event: WorldEvent) => void)[] = [];
    vi.spyOn(localPlayer.meleeAttack, "stopNativeAction").mockImplementation(() => { calls.push("melee"); });
    const release = localPlayer.followServerInputs({ subscribe: listener => { listeners.push(listener); return () => undefined; } }, [],
      () => { calls.push("stopMove"); }, { stopNativeAction: () => { calls.push("cast"); }, setServedCastSpeedRate: () => undefined });
    for (const listener of [...listeners]) listener({ type: "skill-cast-canceled", casterId });
    expect(calls).toEqual([]);
    release();
  });
});

function agentRowBundle(stageOneKey: string, stageTwoKey: string | null) {
  return skillSoundRowBundle([skillSoundMemberSelection("cast", 0, stageOneKey, liveMemberNumeric),
    skillSoundCasterMeshTypeSelection("cast", 0, reviewedFighterMeshClass, rw6SoundKeys.element, liveVoiceNumeric),
    ...stageTwoKey === null ? [] : [skillSoundMemberSelection("shot", 0, stageTwoKey, liveMemberNumeric),
      skillSoundCasterMeshTypeSelection("shot", 0, reviewedFighterMeshClass, rw6SoundKeys.shotVoice, liveVoiceNumeric)]]);
}

const skill5015StageOneMemberKeys = ["antaras_breath_shot", "antaras_fear", "antaras_fear"].map((sound, member) => `native-combat:skill-5015-stage-1-member-${member}-${sound}`);

function threeMemberStageOneBundleWithRaceVoice() {
  return skillSoundRowBundle([...skill5015StageOneMemberKeys.map((key, member) => skillSoundMemberSelection("cast", member, key, liveMemberNumeric)),
    skillSoundCasterMeshTypeSelection("cast", 0, reviewedFighterMeshClass, rw6SoundKeys.element, liveVoiceNumeric)]);
}

function wireAgentSounds(bundle: ReturnType<typeof agentRowBundle>) {
  return wireSounds({ effectDispatchPath: () => agentDispatchPath, loadRowBundle: () => Promise.resolve({ bundle, reason: null }) });
}

function activeVoiceKeys(voices: ReturnType<typeof wireSounds>["voices"]) {
  return voices.filter(voice => voice.active()).map(voice => voice.key);
}

describe("skill sound StopSpellSound 0x104eec60 at a magic cancel (q5 replay 0x104eecbf)", () => {
  it("cuts ice_bolt_cast on the caster at the Ice Bolt cancel at 1500 ms and keeps the M_HFighter_Element race voice from 0x104eeab4", async () => {
    const { voices, cast, stage } = wireAgentSounds(agentRowBundle(rw6SoundKeys.iceBoltCast, null));
    cast();
    await settle();
    stage(initTransition);
    expect(activeVoiceKeys(voices)).toEqual([rw6SoundKeys.iceBoltCast, rw6SoundKeys.element]);
    stage(magicCanceled);
    expect(activeVoiceKeys(voices)).toEqual([rw6SoundKeys.element]);
  });

  it("cuts power_strike_cast with its s_u002_a init effect actor, not by key on the caster, at the Power Strike cancel at 700 ms", async () => {
    const { sounds, voices, state, cast, stage } = wireSounds({ loadRowBundle: () => Promise.resolve({ bundle: servedPowerStrikeRowBundle(), reason: null }) });
    cast();
    await settle();
    stage(initTransition);
    stage(magicCanceled);
    expect(activeVoiceKeys(voices)).toEqual([servedPowerStrikeCastSoundKey]);
    state.initEffectActor = { status: "gone", end: "magic-cancel" };
    sounds.update();
    expect(activeVoiceKeys(voices)).toEqual([]);
  });

  it("cuts wind_strike_cast 60 ms after skill 1177's AttackShot and keeps the stage 1 race voice and both stage 2 voices", async () => {
    const { voices, cast, stage } = wireAgentSounds(agentRowBundle(rw6SoundKeys.windStrikeCast, rw6SoundKeys.windStrikeShot));
    cast();
    await settle();
    stage(initTransition);
    stage(shotTransition);
    stage(magicCanceled);
    expect(activeVoiceKeys(voices)).toEqual([rw6SoundKeys.element, rw6SoundKeys.windStrikeShot, rw6SoundKeys.shotVoice]);
  });

  it("starts no stage 1 member but the race voice when the row bundle settles after the cancel, under the named wait gap", async () => {
    const deferred = deferredRowBundleOutcome();
    const { sounds, voices, cast, stage } = wireSounds({ effectDispatchPath: () => agentDispatchPath, loadRowBundle: () => deferred.promise });
    cast();
    stage(initTransition);
    stage(magicCanceled);
    expect(sounds.inspection().lastCast?.gaps).toEqual([stopSpellSoundAwaitingRowBundleGap]);
    deferred.resolve({ bundle: threeMemberStageOneBundleWithRaceVoice(), reason: null });
    await settle();
    expect(voices.map(voice => voice.key)).toEqual([rw6SoundKeys.element]);
  });

  it("stops the stage 1 voice an earlier cast of the same skill still plays on the caster when the row bundle settles after the cancel", async () => {
    const { voices, cast, stage } = wireAgentSounds(agentRowBundle(rw6SoundKeys.iceBoltCast, null));
    cast();
    await settle();
    stage(initTransition);
    const earlierVoiceCount = voices.length, recast = { ...powerStrikeCast };
    cast(recast);
    stage(initTransition, recast);
    stage(magicCanceled, recast);
    expect(activeVoiceKeys(voices)).toEqual([rw6SoundKeys.iceBoltCast, rw6SoundKeys.element]);
    await settle();
    expect(voices.slice(earlierVoiceCount).map(voice => voice.key)).toEqual([rw6SoundKeys.element]);
    expect(activeVoiceKeys(voices)).toEqual([rw6SoundKeys.element, rw6SoundKeys.element]);
  });

  it("stops all three stage 1 members, names 1, 4 and 7 of the nine, as StopSpellSound does for skill 5015, and keeps the race voice (RW-9 q4)", async () => {
    const { voices, cast, stage } = wireAgentSounds(threeMemberStageOneBundleWithRaceVoice());
    cast();
    await settle();
    stage(initTransition);
    expect(activeVoiceKeys(voices)).toEqual([...skill5015StageOneMemberKeys, rw6SoundKeys.element]);
    stage(magicCanceled);
    expect(activeVoiceKeys(voices)).toEqual([rw6SoundKeys.element]);
  });
});
