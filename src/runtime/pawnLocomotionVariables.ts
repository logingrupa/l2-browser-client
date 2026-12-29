import type { PawnLocomotionAnimation, PawnLocomotionAnimationInspection, PawnLocomotionPlayedSelection } from "../animation/pawnLocomotionAnimation";
import { runWalkRateAnswers } from "../animation/pawnLocomotionNamedGaps";
import { pawnAnimationRateText } from "../animation/pawnMovementAnimationRates";
import type { NativeLocomotionClips } from "../assets/native/nativeLocomotion";
import { describePawnRunStart, pawnRunStartSource } from "../scene/world/movement/core/pawnRunStart";
import type { VariableInfo } from "../ui/devSheet/types";

function tickDecisionText(choice: PawnLocomotionAnimationInspection["run"]): string {
  if (choice === null) return "no selection yet";
  if (choice.status === "play") return `${choice.clip} (${choice.key})`;
  if (choice.status === "keep-current") return `current sequence kept (${choice.key}: ${choice.cause})`;
  return `current clip kept (${choice.reason})`;
}

export function lastPlayedLocomotionClipText(lastPlayed: PawnLocomotionPlayedSelection | null, choice: PawnLocomotionAnimationInspection["run"]): string {
  if (lastPlayed === null) return tickDecisionText(choice);
  const playedText = `${lastPlayed.clip} (${lastPlayed.key})`;
  return choice?.status === "play" ? playedText : `${playedText}; this tick ${tickDecisionText(choice)}`;
}

const walkClipText = ({ lastPlayed, walk }: PawnLocomotionAnimationInspection) => lastPlayedLocomotionClipText(lastPlayed.walk, walk);
const runClipText = ({ lastPlayed, run }: PawnLocomotionAnimationInspection) => lastPlayedLocomotionClipText(lastPlayed.run, run);

function pawnClipRatesText({ rates }: PawnLocomotionAnimationInspection): string {
  return `run ${pawnAnimationRateText(rates.run)}; walk ${pawnAnimationRateText(rates.walk)}; wait ${pawnAnimationRateText(rates.wait)}; `
    + `turn ${pawnAnimationRateText(rates.turn)}`;
}

const pawnClipRateSource = "UpdateMovementAnimation 0x10624cc0 (rea-in/20261204-run-wait-rw1 q2.json cff6a3a7, q3.json 09f3c723, q4.json a0868229; "
  + `${runWalkRateAnswers} q4.json 55c00668): run = RunAnimRate[w] (+0x1180, 1 when 0) × moveMultiplier and walk = WalkAnimRate[w] (+0x1160, 1 when 0) `
  + "× moveMultiplier, both with tween 0.1; wait = moveMultiplier with tween 0.2; turn = moveMultiplier with tween 0.1. RunAnimRate and WalkAnimRate "
  + "come from the served profile animationRates; moveMultiplier is pawn +0x6b4, copied from the server's UserInfo User +0x1c4; a missing input plays the source rate.";

const walkGaitSourceText: Readonly<Record<NonNullable<NativeLocomotionClips["walkSource"]>, string>> = {
  "profile-alias": "the profile walk alias (no null-Sound walk and run notify rows for this character: walking is silent)",
  "footstep-pair": "the footstep notify pair",
};

export function pawnLocomotionVariables(pawnLocomotion: Pick<PawnLocomotionAnimation, "inspection">,
  locomotionClips: NativeLocomotionClips): VariableInfo[] {
  return [
    { name: "movement.walkClip", value: () => locomotionClips.walkSource === null ? "unavailable" : walkClipText(pawnLocomotion.inspection()),
      values: "original clip name", source: "WalkAnimName[CurWeaponType] (0x10341620, +0x7ac); a gap keeps the current channel 0 clip"
        + (locomotionClips.walkSource === null ? "" : `; the walk gait is offered through ${walkGaitSourceText[locomotionClips.walkSource]}`), status: "native" },
    { name: "movement.runClip", value: () => runClipText(pawnLocomotion.inspection()), values: "original clip name",
      source: "RunAnimName[CurWeaponType] (0x10341640); a gap keeps the current channel 0 clip", status: "native" },
    { name: "movement.runStart", value: () => {
      const { runStart, elapsedMoveSeconds } = pawnLocomotion.inspection();
      return `${describePawnRunStart(runStart)}; MoveTimer ${elapsedMoveSeconds} s`;
    }, values: "walk speed for the first WalkAnimFrameInMove / 30 s | runs from the first tick | run start chargrp-walk-anim-frame-unserved",
      source: pawnRunStartSource, status: "native" },
    { name: "movement.clipRate", value: () => pawnClipRatesText(pawnLocomotion.inspection()), values: "served rate | source rate (unserved inputs)",
      source: pawnClipRateSource, status: "unverified" },
    { name: "movement.namedGaps", value: () => pawnLocomotion.inspection().namedGaps.map(gap => gap.name).join(", "), values: "open gaps",
      source: pawnLocomotion.inspection().source, status: "unverified" },
  ];
}
