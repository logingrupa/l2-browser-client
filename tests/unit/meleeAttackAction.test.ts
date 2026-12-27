import { describe, expect, it } from "vitest";
import {
  idleMeleeAttackAction, meleeAttackActionAfterNativeTick, meleeAttackActionAfterOnAttack, meleeAttackActionSource, type MeleeAttackActionState,
} from "../../src/animation/meleeAttackAction";
import type { MeleeAttackAnimationChoice } from "../../src/assets/native/meleeAttackAnimationSelection";
import { throwEndTa1, throwEndTa1ReportCitation, type ThrowEndNativeTickRow } from "../fixtures/throwEndTa1Fixture";

const throwKeepingCurrentSequence: MeleeAttackAnimationChoice =
  { status: "keep-current", process: "ThrowAttackProcess", appRandDraw: null, key: "Atk01AnimName[6]", nextState: "attack-state-4" };
const swordPlaying = (clip: string): MeleeAttackAnimationChoice =>
  ({ status: "play", process: "SwordAttackProcess", appRandDraw: 2, key: "Atk03AnimName[1]", clip, nextState: "attack-state-3" });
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
      state = meleeAttackActionAfterNativeTick(state, throwEndTa1.channelZeroClip);
      expect(nativeFieldsOf(state)).toEqual(nativeFieldsOfRow(row));
    }
    expect(meleeAttackActionAfterNativeTick(state, throwEndTa1.channelZeroClip)).toEqual(idleMeleeAttackAction);
  });

  it("clears the sword action and target together on the first tick channel 0 no longer plays the drawn clip, as NActionStop 0x10631c44 does", () => {
    const sword = meleeAttackActionAfterOnAttack(swordPlaying("Atk03_1HS_MFighter"));
    expect(sword).toEqual({ process: "SwordAttackProcess", action: 1, clip: "Atk03_1HS_MFighter", targetHeld: true });
    expect(meleeAttackActionAfterNativeTick(sword, "Atk03_1HS_MFighter")).toBe(sword);
    const stopped = meleeAttackActionAfterNativeTick(sword, "AtkWait_1HS_MFighter");
    const { after } = throwEndTa1.swordActionStop;
    expect(nativeFieldsOf(stopped)).toEqual(after);
  });

  it("holds a None sword name at action 1, state 1 until the first native tick, whose state 1 stops action and target together", () => {
    const noneSword = meleeAttackActionAfterOnAttack({ status: "keep-current", process: "SwordAttackProcess", appRandDraw: 1, key: "Atk02AnimName[1]",
      nextState: "action-stopped" });
    expect(nativeFieldsOf(noneSword)).toEqual(throwEndTa1.swordOnAttackReturn);
    expect(meleeAttackActionAfterNativeTick(noneSword, null)).toEqual(idleMeleeAttackAction);
    expect(meleeAttackActionAfterNativeTick(noneSword, throwEndTa1.channelZeroClip)).toEqual(idleMeleeAttackAction);
  });

  it("keeps the WT_BOW, unresolved weapon type and playable throw clip actions untraced on every tick", () => {
    for (const [choice, reason] of [[{ status: "gap", reason: "melee-attack-bow-action-unported" }, "melee-attack-bow-action-unported"],
      [{ status: "gap", reason: "skill-anim-hand-slot-undecoded:8" }, "skill-anim-hand-slot-undecoded:8"],
      [{ status: "play", process: "ThrowAttackProcess", appRandDraw: null, key: "Atk01AnimName[6]", clip: "Atk01_Throw", nextState: "attack-state-4" },
        "throw-attack-playable-clip-code-only"]] as const) {
      const state = meleeAttackActionAfterOnAttack(choice);
      expect(state).toEqual({ process: "untraced", reason });
      expect(meleeAttackActionAfterNativeTick(meleeAttackActionAfterNativeTick(state, null), "Wait_1HS_MFighter")).toEqual(state);
    }
  });

  it("cites the TA-1 answers, the capture, the first native tick NActionProcess, the action clear, the idle cleanup and the sword stop", () => {
    for (const pin of [throwEndTa1ReportCitation("q1"), throwEndTa1ReportCitation("q2"), throwEndTa1ReportCitation("q3"),
      `manifest ${throwEndTa1.manifest.sha256.slice(0, 8)}`, `${throwEndTa1.capture.file} ${throwEndTa1.capture.sha256.slice(0, 8)}`,
      throwEndTa1.throwActionClear, throwEndTa1.firstNativeTickNActionProcessReturn, throwEndTa1.idleCleanupCall, throwEndTa1.idleCleanupReturn,
      throwEndTa1.swordActionStop.call, throwEndTa1.channelZeroClip, "the byte pawn +0x394", "AnimNotify_AttackShot counts shots against it only for action 1",
      "runs state 1 on the first update after it as that TickSpecial", "a None sword name holds action 1 through the first update's UpdateMovementAnimation"]) {
      expect(meleeAttackActionSource).toContain(pin);
    }
  });
});
