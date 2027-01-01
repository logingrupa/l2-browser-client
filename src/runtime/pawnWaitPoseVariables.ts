import type { PawnLocomotionAnimationInspection } from "../animation/pawnLocomotionAnimation";
import type { PawnUpdateMovementAnimType, PawnWaitTypeTrigger } from "../animation/pawnWaitTypeAnimation";
import { onDieHandler, onReviveHandler, onChangeWaitTypeHandler } from "../animation/pawnWaitTypeAnimation";
import { fakeDeathWaitType, sittingWaitType, standingWaitType, type PawnControllerWaitType } from "../assets/native/pawnLocomotionAnimationSelection";
import type { VariableInfo } from "../ui/devSheet/types";
import { lastPlayedLocomotionClipText } from "./pawnLocomotionClipText";

export type PawnWaitPoseRead = PawnLocomotionAnimationInspection | string;

const waitTypeNames: Readonly<Record<PawnControllerWaitType, string>> = {
  [sittingWaitType]: "sitting", [standingWaitType]: "standing", [fakeDeathWaitType]: "fake death",
};

const updateMovementAnimGateTexts: Readonly<Record<PawnUpdateMovementAnimType, string>> = {
  0: "0 (clear: UpdateMovementAnimation runs)",
  1: "1 (set by a play-once clip: a standing pawn skips UpdateMovementAnimation until AnimEnd)",
  2: "2 (set by ExPlayAnimation: a standing or moving pawn skips UpdateMovementAnimation until AnimEnd, and a move keeps the clip)",
};

const waitTypeSource = `Controller +0x435 WaitType: ${onChangeWaitTypeHandler} writes it past its same wait type check, an accepted move sets 0, 2 or 4 `
  + "back to 1, and every pawn spawns at 1 (pawn-spawn-wait-type-unserved).";
const deadFlagSource = `bDead +0x41c bit 0: ${onDieHandler} sets it and ${onReviveHandler} clears it; neither touches WaitType, and HP never sets it.`;
const updateMovementAnimGateSource = "UpdateMovementAnimType +0x710 and bUpdateMovementAnim +0x70c bit 0: APawn::PlayAnim 0x106a7c40 sets both from its "
  + "last argument and clears both when the play fails; Pawn.AnimEnd on channel 0 clears them, and a non-locomotion clip on channel 0 clears them "
  + "(pawn-movement-action-clip-gate-untraced).";
const waitClipSource = "GetCurWaitAnimName 0x10617200 reads bDead and WaitType: DeathWaitAnimName[w] when bDead or at WaitType 2, SitWaitAnimName[w] "
  + "at WaitType 0, AtkWaitAnimName[w] in combat stance, else WaitAnimName[w]. The transition is the last SitAnimName, StandAnimName, death or "
  + "DeathStandAnimName play-once clip and its trigger; PlayWaiting is the wait Pawn.AnimEnd started on channel 0; wait is the UpdateMovementAnimation "
  + "selection.";

function readText(read: () => PawnWaitPoseRead, text: (inspection: PawnLocomotionAnimationInspection) => string): () => string {
  return () => {
    const inspection = read();
    return typeof inspection === "string" ? inspection : text(inspection);
  };
}

function transitionTriggerText(trigger: PawnWaitTypeTrigger | null): string {
  return trigger === null ? "" : ` after ${trigger}`;
}

function waitTypeText({ waitPose }: PawnLocomotionAnimationInspection): string {
  return `${waitPose.waitType} (${waitTypeNames[waitPose.waitType]})`;
}

function waitPoseClipText({ lastPlayed, waitTypeTransition, playWaiting, standingWait, waitPose }: PawnLocomotionAnimationInspection): string {
  return `transition ${lastPlayedLocomotionClipText(lastPlayed.waitTypeTransition, waitTypeTransition)}${transitionTriggerText(waitPose.lastTrigger)}; `
    + `PlayWaiting ${lastPlayedLocomotionClipText(lastPlayed.playWaiting, playWaiting)}; `
    + `wait ${lastPlayedLocomotionClipText(lastPlayed.standingWait, standingWait)}`;
}

export function waitTypeVariable(variablePrefix: string, read: () => PawnWaitPoseRead): VariableInfo {
  return { name: `${variablePrefix}.waitType`, value: readText(read, waitTypeText), values: "0 (sitting) | 1 (standing) | 2 (fake death)",
    source: waitTypeSource, status: "native" };
}

export function waitClipVariable(variablePrefix: string, read: () => PawnWaitPoseRead): VariableInfo {
  return { name: `${variablePrefix}.waitClip`, value: readText(read, waitPoseClipText), values: "transition <clip>; PlayWaiting <clip>; wait <clip>",
    source: waitClipSource, status: "native" };
}

export function deadFlagVariable(variablePrefix: string, read: () => PawnWaitPoseRead): VariableInfo {
  return { name: `${variablePrefix}.dead`, value: readText(read, ({ waitPose }) => String(waitPose.dead)), values: "true | false",
    source: deadFlagSource, status: "native" };
}

export function pawnWaitPoseVariables(variablePrefix: string, read: () => PawnWaitPoseRead): VariableInfo[] {
  return [
    waitTypeVariable(variablePrefix, read),
    deadFlagVariable(variablePrefix, read),
    { name: `${variablePrefix}.updateMovementAnimGate`, value: readText(read, ({ waitPose }) => updateMovementAnimGateTexts[waitPose.updateMovementAnimType]),
      values: "0 (clear) | 1 (set by a play-once clip)", source: updateMovementAnimGateSource, status: "native" },
    waitClipVariable(variablePrefix, read),
  ];
}
