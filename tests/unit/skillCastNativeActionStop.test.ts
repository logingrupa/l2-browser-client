import { describe, expect, it, vi } from "vitest";
import type { SkillCastStageNotice } from "../../src/animation/skillCastAnimationWiring";
import {
  loadingSelectionDroppedAtNativeActionStopGap, magicStopBodyGaps, magicStopWaitPoseBlendUnmeasuredGap, skillCastNativeActionStopGaps, skillCastStopGaps,
} from "../../src/animation/skillCastNativeActionStopGaps";
import type { SkillCastStageTransition } from "../../src/animation/skillCastStageRunner";
import { skillSoundStageCallOf } from "../../src/audio/skillSoundStageRoutes";
import { createLocalPlayerAnimation } from "../../src/runtime/localPlayerAnimation";
import { followPawnLocomotionServerInputs } from "../../src/runtime/pawnLocomotionServerInputs";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import type { PawnWaitType, WorldEvent } from "../../src/world/worldTypes";
import { servedCharacterZeroPlayerProfile } from "../support/nativeActorCatalogFixtures";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterHandWaitPoseReferences,
  servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";
import { servedPowerStrikeCastSoundKey } from "./support/servedPowerStrikeSkillSoundRowFixture";
import { servedAttackShot167Record } from "./support/servedSpecialAttackClipFixture";
import { deferredToken, frameSeconds, localPlayerId, powerStrikeCast, servedTables, settle, wireWith } from "./support/skillCastAnimationWiringHarness";
import { recordedCasterTurn } from "./support/skillCastCasterFixture";
import { agentDispatchPath, initTransition, wireSounds } from "./support/skillSoundStagesHarness";

const nativeActionStopped: SkillCastStageTransition = { kind: "ended", atSeconds: .5, reason: "native-action-stop", effectEntries: "destroyed-by-magic-stop" };
const clipTakingChannelZero = "Wait_1HS_MFighter";
const sourcePosition = { x: 0, y: 0, z: 0 };

async function runningPowerStrike() {
  const { calls, casterTurn } = recordedCasterTurn();
  const wired = wireWith({ "body-part:7": 7826 }, "S", { casterTurn });
  const notices: SkillCastStageNotice[] = [];
  wired.wiring.subscribeStages(notice => { notices.push(notice); });
  wired.emit(powerStrikeCast);
  await settle();
  wired.runFirstMagicProcessTick();
  wired.playClipFrame(.3, .5 - frameSeconds);
  return { ...wired, notices, turnCalls: calls };
}

function noticeKinds(notices: readonly SkillCastStageNotice[]): string[] {
  return notices.map(notice => "transition" in notice ? notice.transition.kind : `unavailable:${notice.stagesUnavailable}`);
}

function shotTransitionsOf(stages: () => readonly SkillCastStageTransition[]) {
  return stages().filter(transition => transition.kind === "shot");
}

describe("skill cast native action stop", () => {
  it("ends the running cast at once with one native-action-stop notice and one caster turn end that restores the yaw rate, plays no clip, and fires no later shot", async () => {
    const { wiring, play, stages, showClip, passLastAniDues, notices, turnCalls } = await runningPowerStrike();
    const playsBeforeStop = play.mock.calls.length;
    wiring.stopNativeAction();
    expect(stages()).toEqual([expect.objectContaining({ kind: "init" }), expect.objectContaining({ kind: "slice", slice: 0 }), nativeActionStopped]);
    expect(noticeKinds(notices)).toEqual(["init", "slice", "ended"]);
    expect(notices.at(-1)).toEqual({ event: powerStrikeCast, transition: nativeActionStopped });
    expect(turnCalls).toEqual(["start:native-musveren", "end"]);
    showClip(0, clipTakingChannelZero);
    showClip(servedAttackShot167Record.timeSeconds);
    passLastAniDues();
    wiring.stopNativeAction();
    wiring.release();
    expect(shotTransitionsOf(stages)).toEqual([]);
    expect(noticeKinds(notices)).toEqual(["init", "slice", "ended"]);
    expect(turnCalls).toEqual(["start:native-musveren", "end"]);
    expect(play.mock.calls.length).toBe(playsBeforeStop);
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 1, skill: "3:1" });
  });

  it("does nothing with no cast and after a cast ended at its slice end", async () => {
    const { calls, casterTurn } = recordedCasterTurn();
    const { wiring, emit, stages, showClip, passLastAniDues, runFirstMagicProcessTick } = wireWith({ "body-part:7": 7826 }, "S", { casterTurn });
    const notices: SkillCastStageNotice[] = [];
    wiring.subscribeStages(notice => { notices.push(notice); });
    wiring.stopNativeAction();
    expect([notices, calls, wiring.inspection().casts]).toEqual([[], [], 0]);
    emit(powerStrikeCast);
    await settle();
    runFirstMagicProcessTick();
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(47 / 30);
    passLastAniDues();
    wiring.stopNativeAction();
    expect(stages().map(transition => transition.kind === "ended" ? transition.reason : transition.kind)).toEqual(["init", "slice", "shot", "slice-end"]);
    expect(calls).toEqual(["start:native-musveren", "end"]);
  });

  it("drops a selection still loading at the stop under the named gap that says the init stage is suppressed, keeping the inspected cast count", async () => {
    const token = deferredToken();
    const { wiring, play, emit } = wireWith({ "body-part:7": 7826 }, "S", { tables: { ...servedTables(), animationTokenOfSkill: () => token.promise } });
    const notices: SkillCastStageNotice[] = [];
    wiring.subscribeStages(notice => { notices.push(notice); });
    emit(powerStrikeCast);
    wiring.stopNativeAction();
    token.resolve({ status: "resolved", token: "S" });
    await settle();
    expect(play).not.toHaveBeenCalled();
    expect(notices).toEqual([{ event: powerStrikeCast, stagesUnavailable: loadingSelectionDroppedAtNativeActionStopGap }]);
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 0, schedule: { status: "gap", reason: loadingSelectionDroppedAtNativeActionStopGap } });
  });

  it("names the stop callers, the dropped loading selection and the shared MagicStop body parts it does not port on every scheduled cast, and retires the settled RW-6 gaps", async () => {
    const { wiring } = await runningPowerStrike();
    expect(skillCastNativeActionStopGaps).toEqual(["skill-cast-packet-prime-action-end-before-row-read:type-0-or-rowless-packet-primes:RW-12.1",
      "skill-cast-superseding-stop-after-selection-reads:StopMove-and-NActionStop-wait-for-the-skillgrp-and-weapongrp-reads:RW-12.1",
      "skill-cast-native-action-stop-callers-unported:OnAttack,OnTeleportToLocation,OnMoveToLocation",
      "skill-cast-native-action-stop-loading-selection-dropped:init-stage-suppressed:InitSkillProcess-before-NActionStop",
      "skill-cast-native-action-stop-skill-input-wait-unmodelled:NACT_SKILLINPUTWAIT-6-returns-at-once",
      "skill-cast-magic-skill-launched-unmodelled:dead-caster-returns-0-at-0x104925b0-and-0x1049c410"]);
    expect(magicStopBodyGaps).toEqual(["skill-cast-magic-stop-body-attached-actors-unmodelled:+0x370",
      "skill-cast-magic-stop-body-extras-unported:pawn-lights-type-2,SpelledNEffect,User+0x1e0"]);
    const schedule = wiring.inspection().schedule, scheduledGaps = schedule?.status === "scheduled" ? schedule.gaps : [];
    expect(scheduledGaps).toEqual(expect.arrayContaining([...skillCastStopGaps]));
    for (const retired of ["action-5-wait-clip-undecided", "native-action-stop-effect-actor-cleanup-untraced", "voice-kept-undecided",
      "projectile-after-caster-death-undecided", "waiting-equip-change-unported"]) expect(scheduledGaps.some(gap => gap.includes(retired))).toBe(false);
  });

  it("names no wait pose blend when the stop lands on Power Strike's SpAtk01, which MagicStop requests no wait for (RW-6 q2)", async () => {
    const { wiring } = await runningPowerStrike();
    wiring.stopNativeAction();
    const schedule = wiring.inspection().schedule, scheduledGaps = schedule?.status === "scheduled" ? schedule.gaps : [];
    expect(scheduledGaps).toContain(skillCastNativeActionStopGaps[0]);
    expect(scheduledGaps.some(gap => gap.startsWith(magicStopWaitPoseBlendUnmeasuredGap))).toBe(false);
  });

  it("starts no sound on the stop itself, so a caster stage 1 voice plays on and an init effect actor voice ends only with its actor (RW-6 q5)", async () => {
    const agentRoute = wireSounds({ effectDispatchPath: () => agentDispatchPath });
    agentRoute.cast();
    await settle();
    agentRoute.stage(initTransition);
    agentRoute.stage(nativeActionStopped);
    agentRoute.sounds.update();
    expect(agentRoute.voices.map(voice => [voice.key, voice.active()])).toEqual([[servedPowerStrikeCastSoundKey, true]]);
    const legacyRoute = wireSounds();
    legacyRoute.cast();
    await settle();
    legacyRoute.stage(initTransition);
    legacyRoute.stage(nativeActionStopped);
    legacyRoute.sounds.update();
    expect(legacyRoute.voices.map(voice => voice.active())).toEqual([true]);
    legacyRoute.state.initEffectActor = { status: "gone", end: "magic-stop" };
    legacyRoute.sounds.update();
    expect(legacyRoute.voices.map(voice => voice.active())).toEqual([false]);
    expect(legacyRoute.sounds.inspection().lastCast?.firedStages).toEqual([1]);
    expect([skillSoundStageCallOf("legacy", nativeActionStopped, 3), skillSoundStageCallOf("agent", nativeActionStopped, 1184)]).toEqual([null, null]);
  });
});

function fakeLocomotion(acceptsWaitTypeChange: boolean, calls: string[]) {
  return { setCombatStance: vi.fn(), setServedMoveMultiplier: vi.fn(), revive: vi.fn(), acceptMove: vi.fn(), acceptsWaitTypeChange: () => acceptsWaitTypeChange,
    changeWaitType: vi.fn((_change: PawnWaitType) => { calls.push("changeWaitType"); }), die: vi.fn(() => { calls.push("die"); }) };
}

describe("skill cast native action stop from the local player's server inputs", () => {
  async function followedRunningCast(acceptsWaitTypeChange: boolean) {
    const running = await runningPowerStrike(), calls: string[] = [];
    followPawnLocomotionServerInputs({ subscribe: listener => { running.listeners.push(listener); return () => undefined; } }, [], localPlayerId,
      fakeLocomotion(acceptsWaitTypeChange, calls), { stopMove: () => { calls.push("stopMove"); },
        stopNativeAction: () => { calls.push("stopNativeAction"); running.wiring.stopNativeAction(); } });
    const endReasons = () => running.stages().flatMap(transition => transition.kind === "ended" ? [transition.reason] : []);
    return { ...running, calls, endReasons };
  }

  it("stops the cast on die after bDead is set and before the death clip plays, as OnDie does", async () => {
    const { emit, calls, endReasons } = await followedRunningCast(true);
    emit({ type: "die", entityId: localPlayerId });
    expect(calls).toEqual(["die", "stopMove", "stopNativeAction"]);
    expect(endReasons()).toEqual(["native-action-stop"]);
  });

  it("stops the cast on an accepted wait type change before the wait type changes, as OnChangeWaitType calls NActionStop before its Sit PlayAnim (RW-12 q2)", async () => {
    const { emit, calls, endReasons } = await followedRunningCast(true);
    const sit: WorldEvent = { type: "change-wait-type", entityId: localPlayerId, waitType: "sit", position: sourcePosition };
    emit(sit);
    expect(calls).toEqual(["stopMove", "stopNativeAction", "changeWaitType"]);
    expect(endReasons()).toEqual(["native-action-stop"]);
  });

  it("keeps the cast running on the same wait type", async () => {
    const { emit, calls, endReasons } = await followedRunningCast(false);
    emit({ type: "change-wait-type", entityId: localPlayerId, waitType: "stand", position: sourcePosition });
    expect(calls).toEqual(["changeWaitType"]);
    expect(endReasons()).toEqual([]);
  });
});

describe("skill cast native action stop from the local player animation's server inputs", () => {
  function followedLocalPlayer() {
    const fighter = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
      ...servedMFighterHandCombatWaitWalkAndTurnReferences, ...servedMFighterHandWaitPoseReferences]));
    const localPlayer = createLocalPlayerAnimation({ fighter, playerProfile: servedCharacterZeroPlayerProfile,
      configuredPlayer: { asset: fighter }, handnessOfItem: () => Promise.resolve({ status: "unlisted" }), actionCueCoverage: [],
      appRand: () => 0, runStartOf: () => npcRunsFromFirstTick });
    const calls: string[] = [], listeners: ((event: WorldEvent) => void)[] = [];
    vi.spyOn(localPlayer.meleeAttack, "stopNativeAction").mockImplementation(() => { calls.push("melee"); });
    vi.spyOn(localPlayer.equipmentApply, "primeActionEnd").mockImplementation(() => { calls.push("NPrimeActionEnd"); });
    const release = localPlayer.followServerInputs({ subscribe: listener => { listeners.push(listener); return () => undefined; } }, [],
      () => { calls.push("stopMove"); }, { stopNativeAction: () => { calls.push("cast"); }, setServedCastSpeedRate: () => undefined });
    const emit = (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); };
    return { calls, emit, release };
  }

  it("stops the melee action, then the skill cast, then applies a waiting equip change (RW15-1 c2, c3, f) on a handled wait type change and on die, and none on the same wait type", () => {
    const { calls, emit, release } = followedLocalPlayer();
    const sit: WorldEvent = { type: "change-wait-type", entityId: localPlayerId, waitType: "sit", position: sourcePosition };
    const handlerStop = ["stopMove", "melee", "cast", "NPrimeActionEnd"];
    emit(sit);
    expect(calls).toEqual(handlerStop);
    emit(sit);
    expect(calls).toEqual(handlerStop);
    emit({ type: "die", entityId: localPlayerId });
    expect(calls).toEqual([...handlerStop, ...handlerStop]);
    release();
  });
});
