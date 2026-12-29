import { describe, expect, it, vi } from "vitest";
import {
  idleMeleeAttackAction, meleeAttackActionAfterNActionStop, meleeAttackActionAfterNativeTick, meleeAttackActionAfterOnAttack, meleeAttackActionSource,
  meleeAttackNActionStopSource, type MeleeAttackActionState,
} from "../../src/animation/meleeAttackAction";
import { createMeleeAttackAnimation } from "../../src/animation/meleeAttackAnimation";
import { animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterMeleeAttackReferences, servedMFighterWeaponTypes } from "./support/nativeAnimationFamiliesFixture";
import type { MeleeAttackAnimationChoice, MeleeAttackOnAttackRead } from "../../src/assets/native/meleeAttackAnimationSelection";
import { throwEndTa1, throwEndTa1ReportCitation, type ThrowEndNativeTickRow } from "../fixtures/throwEndTa1Fixture";

const throwKeepingCurrentSequence: MeleeAttackOnAttackRead = { status: "throw",
  choice: { status: "keep-current", process: "ThrowAttackProcess", appRandDraw: null, key: "Atk01AnimName[6]", nextState: "attack-state-4" } };
const swordOnAttack: MeleeAttackOnAttackRead = { status: "sword" };
const swordPlaying = (clip: string): MeleeAttackAnimationChoice =>
  ({ status: "play", process: "SwordAttackProcess", appRandDraw: 2, key: "Atk03AnimName[1]", clip, nextState: "attack-state-3" });
const noneSwordName: MeleeAttackAnimationChoice = { status: "keep-current", process: "SwordAttackProcess", appRandDraw: 1, key: "Atk02AnimName[1]",
  nextState: "action-stopped" };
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
    let state = meleeAttackActionAfterOnAttack(throwKeepingCurrentSequence);
    expect(nativeFieldsOf(state)).toEqual(throwEndTa1.throwOnAttackReturn);
    for (const row of rows) {
      state = meleeAttackActionAfterNativeTick(state, keptChannelZero(throwEndTa1.channelZeroClip), noSwordDraw);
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

  it("stops a sword attack still in state 1 without a draw when another clip took channel 0 after the event, and leaves the throw states to their own steps", () => {
    const replaced = { clip: "SpAtk01_1HS_MFighter", replacedSinceAttackEvent: true, attackShotCountOfClip: oneAttackShotPerSwordClip };
    expect(meleeAttackActionAfterNativeTick(meleeAttackActionAfterOnAttack(swordOnAttack), replaced, noSwordDraw)).toEqual(idleMeleeAttackAction);
    expect(meleeAttackActionAfterNativeTick(meleeAttackActionAfterOnAttack(throwKeepingCurrentSequence), replaced, noSwordDraw))
      .toEqual({ process: "ThrowAttackProcess", action: 7, attackState: 4, targetHeld: true });
  });

  it("keeps the WT_BOW, unresolved weapon type and playable throw clip actions untraced on every tick", () => {
    for (const [onAttack, reason] of [[{ status: "gap", reason: "melee-attack-bow-action-unported" }, "melee-attack-bow-action-unported"],
      [{ status: "gap", reason: "skill-anim-hand-slot-undecoded:8" }, "skill-anim-hand-slot-undecoded:8"],
      [{ status: "throw", choice: { status: "play", process: "ThrowAttackProcess", appRandDraw: null, key: "Atk01AnimName[6]", clip: "Atk01_Throw",
        nextState: "attack-state-4" } }, "throw-attack-playable-clip-code-only"]] as const) {
      const state = meleeAttackActionAfterOnAttack(onAttack);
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
      "Every sword attack holds action 1, state 1 from the attack event", "NActionStop 0x1049c848",
      "State 1 draws appRand() % 3 and then reads CurWeaponType (rea-in/20261204-attack-anim-q2b q1.json 8e038fc7)"]) {
      expect(meleeAttackActionSource).toContain(pin);
    }
  });

  it("stops every action state through NActionStop, clearing the action and the target, as OnDie and OnChangeWaitType do", () => {
    const states = [meleeAttackActionAfterOnAttack(swordOnAttack), meleeAttackActionAfterOnAttack(throwKeepingCurrentSequence),
      meleeAttackActionAfterNativeTick(meleeAttackActionAfterOnAttack(swordOnAttack), keptChannelZero("AtkWait_1HS_MFighter"),
        () => swordPlaying("Atk03_1HS_MFighter")), { process: "untraced", reason: "melee-attack-bow-action-unported" } as const];
    for (const state of states) expect(state).not.toEqual(idleMeleeAttackAction);
    expect(states.map(() => meleeAttackActionAfterNActionStop())).toEqual(states.map(() => idleMeleeAttackAction));
    for (const pin of ["OnDie 0x10490b50", "OnChangeWaitType 0x1049bbc0", "0x1030bef6 to 0x10630720", "manifest 5184585a", "q2.json e3d9cae9"]) {
      expect(meleeAttackNActionStopSource).toContain(pin);
    }
  });

  it("draws no sword attack in the first native tick after die stopped the action that the attack event started", () => {
    const appRand = vi.fn(() => 0);
    const melee = createMeleeAttackAnimation({ animationRates: undefined, appRand,
      pawnPackage: packageWithAnimationFamilies(animationFamiliesDocument(servedMFighterMeleeAttackReferences)),
      weaponType: () => ({ status: "resolved", weaponType: servedMFighterWeaponTypes.WT_1HS }) });
    expect(melee.runOnAttack(() => true).action).toMatchObject({ process: "SwordAttackProcess", attackState: 1 });
    melee.stopNativeAction();
    expect(melee.inspection().action).toEqual(idleMeleeAttackAction);
    expect(melee.tickNativeActionProcess({ ...keptChannelZero("AtkWait_1HS_MFighter"), isLoadedClip: () => true }))
      .toEqual({ action: idleMeleeAttackAction, clipToPlay: null });
    expect(appRand).not.toHaveBeenCalled();
    expect(melee.inspection().source).toContain(meleeAttackNActionStopSource);
  });
});
