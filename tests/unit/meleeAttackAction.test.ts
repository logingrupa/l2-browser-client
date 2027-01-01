import { describe, expect, it, vi } from "vitest";
import {
  idleMeleeAttackAction, meleeAttackActionAfterNActionStop, meleeAttackActionAfterNativeTick, meleeAttackActionAfterOnAttack, meleeAttackActionSource,
  meleeAttackMagicCancelSource, meleeAttackNActionStopSource, type MeleeAttackActionState,
} from "../../src/animation/meleeAttackAction";
import { createMeleeAttackAnimation } from "../../src/animation/meleeAttackAnimation";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterMeleeAttackReferences, servedMFighterWeaponTypes } from "./support/nativeAnimationFamiliesFixture";
import type { MeleeAttackAnimationChoice, MeleeAttackOnAttackRead } from "../../src/assets/native/meleeAttackAnimationSelection";
import { throwEndTa1, throwEndTa1ReportCitation, type ThrowEndNativeTickRow } from "../fixtures/throwEndTa1Fixture";
import { currentWaitAnimationUnreadInTest } from "./support/nativeVisualPawnLocomotionFixture";

const throwOnAttack: MeleeAttackOnAttackRead = { status: "process", process: "ThrowAttackProcess" };
const bowOnAttack: MeleeAttackOnAttackRead = { status: "process", process: "BowAttackProcess" };
const swordOnAttack: MeleeAttackOnAttackRead = { status: "process", process: "SwordAttackProcess" };
const noneThrowName = (): MeleeAttackAnimationChoice =>
  ({ status: "keep-current", process: "ThrowAttackProcess", appRandDraw: null, key: "Atk01AnimName[6]" });
const throwPlaying = (): MeleeAttackAnimationChoice =>
  ({ status: "play", process: "ThrowAttackProcess", appRandDraw: null, key: "Atk01AnimName[6]", clip: "atk01" });
const bowPlaying = (): MeleeAttackAnimationChoice =>
  ({ status: "play", process: "BowAttackProcess", appRandDraw: null, key: "Atk01AnimName[5]", clip: "atk01" });
const noneBowName = (): MeleeAttackAnimationChoice =>
  ({ status: "keep-current", process: "BowAttackProcess", appRandDraw: null, key: "Atk01AnimName[5]" });
const swordPlaying = (clip: string): MeleeAttackAnimationChoice =>
  ({ status: "play", process: "SwordAttackProcess", appRandDraw: 2, key: "Atk03AnimName[1]", clip });
const noneSwordName: MeleeAttackAnimationChoice = { status: "keep-current", process: "SwordAttackProcess", appRandDraw: 1, key: "Atk02AnimName[1]" };
const oneAttackShotPerSwordClip = (clip: string) => clip.includes("_1HS_") ? 1 : -1;
const keptChannelZero = (clip: string | null) => ({ clip, replacedSinceAttackEvent: false, attackShotCountOfClip: oneAttackShotPerSwordClip });
const noSwordDraw = (): MeleeAttackAnimationChoice => { throw new Error("state 1 drew outside a sword attack state 1"); };
const nativeFieldsOf = (state: MeleeAttackActionState): Omit<ThrowEndNativeTickRow, "tick" | "totalShots"> => {
  if (state.process === "untraced") throw new Error(`untraced action ${state.reason}`);
  return { action: state.action, attackState: "attackState" in state ? state.attackState : 0, targetHeld: state.targetHeld };
};
const nativeFieldsOfRow = ({ action, attackState, targetHeld }: ThrowEndNativeTickRow) => ({ action, attackState, targetHeld });

describe("native melee attack action process", () => {
  it.each(Object.entries(throwEndTa1.throwRunsAfterEachNativeTick))("follows the %s OnAttack return, state 1, and native ticks: state 4, state 6, action cleared, then the target cleared", (_run, rows) => {
    let state = meleeAttackActionAfterOnAttack(throwOnAttack);
    expect(nativeFieldsOf(state)).toEqual(throwEndTa1.throwOnAttackReturn);
    for (const row of rows) {
      state = meleeAttackActionAfterNativeTick(state, keptChannelZero(throwEndTa1.channelZeroClip), noneThrowName);
      expect(nativeFieldsOf(state)).toEqual(nativeFieldsOfRow(row));
    }
    expect(meleeAttackActionAfterNativeTick(state, keptChannelZero(throwEndTa1.channelZeroClip), noSwordDraw)).toEqual(idleMeleeAttackAction);
  });

  it("clears the sword action and target together on the first tick channel 0 no longer plays the drawn clip, as NActionStop 0x10631c44 does", () => {
    const sword = meleeAttackActionAfterNativeTick(meleeAttackActionAfterOnAttack(swordOnAttack), keptChannelZero("AtkWait_1HS_MFighter"),
      () => swordPlaying("Atk03_1HS_MFighter"));
    expect(sword).toEqual({ process: "SwordAttackProcess", action: 1, attackState: 3, clip: "Atk03_1HS_MFighter", attackShotCount: 1, targetHeld: true });
    expect(meleeAttackActionAfterNativeTick(sword, keptChannelZero("Atk03_1HS_MFighter"), noSwordDraw)).toBe(sword);
    const stopped = meleeAttackActionAfterNativeTick(sword, keptChannelZero("AtkWait_1HS_MFighter"), noSwordDraw);
    const { after } = throwEndTa1.swordActionStop;
    expect(nativeFieldsOf(stopped)).toEqual(after);
  });

  it("holds every sword attack at action 1, state 1 from the event, and the first native tick's state 1 sets state 3 and +0x640 as tick 1261 does", () => {
    const sword = meleeAttackActionAfterOnAttack(swordOnAttack);
    expect(nativeFieldsOf(sword)).toEqual(throwEndTa1.swordOnAttackReturn);
    const { nActionProcessLeave } = throwEndTa1.swordFirstNativeTick;
    const afterStateOne = meleeAttackActionAfterNativeTick(sword, keptChannelZero(throwEndTa1.swordFirstNativeTick.nActionProcessEnter.clip),
      () => swordPlaying(nActionProcessLeave.clip));
    expect(nativeFieldsOf(afterStateOne)).toEqual({ action: nActionProcessLeave.action, attackState: nActionProcessLeave.attackState, targetHeld: nActionProcessLeave.targetHeld });
    expect(afterStateOne).toMatchObject({ attackShotCount: nActionProcessLeave.totalShots });
  });

  it("stops a None sword name in the first native tick's state 1, clearing action and target together", () => {
    const noneSword = meleeAttackActionAfterOnAttack(swordOnAttack);
    expect(meleeAttackActionAfterNativeTick(noneSword, keptChannelZero(null), () => noneSwordName)).toEqual(idleMeleeAttackAction);
    expect(meleeAttackActionAfterNativeTick(noneSword, keptChannelZero(throwEndTa1.channelZeroClip), () => noneSwordName)).toEqual(idleMeleeAttackAction);
  });

  it("stops every attack still in state 1 without a selection when another clip took channel 0 after the event", () => {
    const replaced = { clip: "SpAtk01_1HS_MFighter", replacedSinceAttackEvent: true, attackShotCountOfClip: oneAttackShotPerSwordClip };
    for (const onAttack of [swordOnAttack, bowOnAttack, throwOnAttack]) {
      expect(meleeAttackActionAfterNativeTick(meleeAttackActionAfterOnAttack(onAttack), replaced, noSwordDraw)).toEqual(idleMeleeAttackAction);
    }
  });

  it("plays the bow and throw clip in state 1, holds state 4 while channel 0 plays it and clears the action with the target held once another clip plays", () => {
    for (const [onAttack, playing, process, action] of [[bowOnAttack, bowPlaying, "BowAttackProcess", 2], [throwOnAttack, throwPlaying, "ThrowAttackProcess", 7]] as const) {
      const playingState = meleeAttackActionAfterNativeTick(meleeAttackActionAfterOnAttack(onAttack), keptChannelZero("Wait_Bow_MFighter"), playing);
      expect(playingState).toEqual({ process, action, attackState: 4, clip: "atk01", targetHeld: true });
      expect(meleeAttackActionAfterNativeTick(playingState, keptChannelZero("atk01"), noSwordDraw)).toBe(playingState);
      const cleared = meleeAttackActionAfterNativeTick(playingState, keptChannelZero("Wait_Bow_MFighter"), noSwordDraw);
      expect(cleared).toEqual({ process: "none", action: 0, targetHeld: true });
      expect(meleeAttackActionAfterNativeTick(cleared, keptChannelZero("Wait_Bow_MFighter"), noSwordDraw)).toEqual(idleMeleeAttackAction);
    }
    expect(meleeAttackActionSource).toContain("live NPC 20296 with throw item 2507 went 1, 4, 5, 6, 0");
    expect(meleeAttackActionSource).toContain("live 20301 with a bow played atk01 six times without an appRand call, q3.json 9dd21350");
  });

  it("holds the None throw state 4 while channel 0 holds no clip, as NPC 20001 with item 2507 stayed in state 4 until the next attack", () => {
    const stateFour = meleeAttackActionAfterNativeTick(meleeAttackActionAfterOnAttack(throwOnAttack), keptChannelZero(null), noneThrowName);
    expect(stateFour).toEqual({ process: "ThrowAttackProcess", action: 7, attackState: 4, targetHeld: true });
    expect(meleeAttackActionAfterNativeTick(stateFour, keptChannelZero(null), noSwordDraw)).toBe(stateFour);
    expect(meleeAttackActionAfterNativeTick(stateFour, keptChannelZero("Wait_Hand_MFighter"), noSwordDraw)).toMatchObject({ attackState: 6 });
    expect(meleeAttackActionSource).toContain("NPC 20001 with item 2507 and no type 6 wait name");
  });

  it("keeps an unresolved weapon type and a None bow name untraced on every tick", () => {
    const noneBow = meleeAttackActionAfterNativeTick(meleeAttackActionAfterOnAttack(bowOnAttack), keptChannelZero("Wait_Bow_MFighter"), noneBowName);
    for (const [state, reason] of [[meleeAttackActionAfterOnAttack({ status: "gap", reason: "weapongrp-not-in-catalog" }), "weapongrp-not-in-catalog"],
      [noneBow, "bow-attack-none-clip-untraced"]] as const) {
      expect(state).toEqual({ process: "untraced", reason });
      expect(meleeAttackActionAfterNativeTick(meleeAttackActionAfterNativeTick(state, keptChannelZero(null), noSwordDraw),
        keptChannelZero("Wait_1HS_MFighter"), noSwordDraw)).toEqual(state);
    }
    expect(meleeAttackActionAfterNativeTick(meleeAttackActionAfterOnAttack(swordOnAttack), keptChannelZero("AtkWait_1HS_MFighter"),
      () => ({ status: "gap", reason: "melee-attack-clip-unlisted:Atk03_1HS_MFighter" }))).toEqual({ process: "untraced", reason: "melee-attack-clip-unlisted:Atk03_1HS_MFighter" });
  });

  it("cites the TA-1 answers, the capture, the first native tick NActionProcess, the action clear, the idle cleanup and the sword stop", () => {
    for (const pin of [throwEndTa1ReportCitation("q1"), throwEndTa1ReportCitation("q2"), throwEndTa1ReportCitation("q3"),
      `manifest ${throwEndTa1.manifest.sha256.slice(0, 8)}`, `${throwEndTa1.capture.file} ${throwEndTa1.capture.sha256.slice(0, 8)}`,
      throwEndTa1.throwActionClear, throwEndTa1.firstNativeTickNActionProcessReturn, throwEndTa1.idleCleanupCall, throwEndTa1.idleCleanupReturn,
      throwEndTa1.swordActionStop.call, throwEndTa1.channelZeroClip, "the byte pawn +0x394", "AnimNotify_AttackShot counts shots against it only for action 1",
      "runs state 1 on the first update after it as that TickSpecial", "a None sword name holds action 1 through the first update's UpdateMovementAnimation",
      "Every attack holds its action and state 1 from the attack event", "NActionStop 0x1049c848",
      "State 1 draws appRand() % 3 and then reads CurWeaponType (rea-in/20261204-attack-anim-q2b q1.json 8e038fc7)"]) {
      expect(meleeAttackActionSource).toContain(pin);
    }
  });

  it("stops every action state through NActionStop, clearing the action and the target, as OnDie and OnChangeWaitType do", () => {
    const states = [meleeAttackActionAfterOnAttack(swordOnAttack), meleeAttackActionAfterOnAttack(throwOnAttack),
      meleeAttackActionAfterNativeTick(meleeAttackActionAfterOnAttack(swordOnAttack), keptChannelZero("AtkWait_1HS_MFighter"),
        () => swordPlaying("Atk03_1HS_MFighter")), meleeAttackActionAfterNativeTick(meleeAttackActionAfterOnAttack(bowOnAttack),
        keptChannelZero("Wait_Bow_MFighter"), bowPlaying)];
    for (const state of states) expect(state).not.toEqual(idleMeleeAttackAction);
    expect(states.map(() => meleeAttackActionAfterNActionStop())).toEqual(states.map(() => idleMeleeAttackAction));
    for (const pin of ["OnDie 0x10490b50", "OnChangeWaitType 0x1049bbc0", "0x1030bef6 to 0x10630720", "manifest 5184585a", "q2.json e3d9cae9"]) {
      expect(meleeAttackNActionStopSource).toContain(pin);
    }
  });

  it("draws no sword attack in the first native tick after die stopped the action that the attack event started", () => {
    const appRand = vi.fn(() => 0);
    const melee = createMeleeAttackAnimation({ currentWaitAnimation: currentWaitAnimationUnreadInTest, animationRates: undefined, appRand,
      families: memoizedAnimationFamilyClipsOrFailure(packageWithAnimationFamilies(animationFamiliesDocument(servedMFighterMeleeAttackReferences))),
      weaponType: () => ({ status: "resolved", weaponType: servedMFighterWeaponTypes.WT_1HS }) });
    melee.runOnAttack();
    expect(melee.action()).toMatchObject({ process: "SwordAttackProcess", attackState: 1 });
    melee.stopNativeAction();
    expect(melee.inspection().action).toEqual(idleMeleeAttackAction);
    expect(melee.tickNativeActionProcess({ ...keptChannelZero("AtkWait_1HS_MFighter"), isLoadedClip: () => true }))
      .toEqual({ action: idleMeleeAttackAction, clipToPlay: null });
    expect(appRand).not.toHaveBeenCalled();
    expect(melee.inspection().source).toContain(meleeAttackNActionStopSource);
  });

  it("cuts a sword attack in state 3 through MagicCancel with no draw and no NActionStop, clearing the action and the target (RW-9 q3)", () => {
    const appRand = vi.fn(() => 0);
    const melee = createMeleeAttackAnimation({ currentWaitAnimation: currentWaitAnimationUnreadInTest, animationRates: undefined, appRand,
      families: memoizedAnimationFamilyClipsOrFailure(packageWithAnimationFamilies(animationFamiliesDocument(servedMFighterMeleeAttackReferences))),
      weaponType: () => ({ status: "resolved", weaponType: servedMFighterWeaponTypes.WT_1HS }) });
    melee.runOnAttack();
    melee.tickNativeActionProcess({ ...keptChannelZero("AtkWait_1HS_MFighter"), isLoadedClip: () => true });
    expect(melee.action()).toMatchObject({ process: "SwordAttackProcess", attackState: 3 });
    melee.runMagicCancel();
    expect(melee.action()).toEqual(idleMeleeAttackAction);
    melee.runMagicCancel();
    expect(melee.action()).toEqual(idleMeleeAttackAction);
    expect(appRand).toHaveBeenCalledTimes(1);
    for (const pin of ["MagicCancel 0x10512760", "OnReceiveMagicSkillCanceled 0x10489ae0", "+0x62c", "+0x63c", "+0x394", "manifest 1af7fcfc"]) {
      expect(meleeAttackMagicCancelSource).toContain(pin);
    }
    expect(melee.inspection().source).toContain(meleeAttackMagicCancelSource);
  });
});
