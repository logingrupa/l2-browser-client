import { memoizedAnimationFamilyClipsOrReason } from "../assets/native/nativeAnimationFamilyClips";
import { pawnPlayAnimNoneNameSource } from "../assets/native/pawnPlayAnimSequence";
import {
  refuseUnlistedLocomotionClip, runAnimationReasonPrefix, selectableRunClips, selectRunAnimation, selectStandingWaitAnimation,
  standingWaitAnimationReasonPrefix, type PawnLocomotionAnimationChoice,
} from "../assets/native/pawnLocomotionAnimationSelection";
import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import type { AssetPackage } from "../assets/package/readAssetPackage";

export interface PawnLocomotionNamedGap {
  readonly name: string;
  readonly detail: string;
}

export const pawnRunRateUnportedGap: PawnLocomotionNamedGap = { name: "pawn-run-rate-unported", detail: "After the Run[w] compare the ground run path "
  + "at 0x1062569e calls 0x10307879 on pawn +0x134 and stores pawn +0x1cc as a float at +0x173c to adjust the channel rate; the rate formula is untraced, "
  + "so Run[w] plays at its source rate." };
export const pawnWaitRateTweenUnportedGap: PawnLocomotionNamedGap = { name: "pawn-wait-rate-tween-unported", detail: "The standing wait PlayAnim at "
  + "0x1062503d passes pawn +0x6b4 as the rate and the constant at 0x108a052c as the tween; neither is served, so the wait plays at its source rate with no tween." };

const pawnLocomotionAnimationGaps: readonly PawnLocomotionNamedGap[] = [
  { name: "pawn-wait-pose-stance-untraced", detail: "The standing wait name comes from GetCurWaitAnimName 0x10617200 (the 0x10306ee2 call at 0x1062503d), "
    + "which resolves pose and stance before WaitAnimName[w]; it is untraced, so the wait plays WaitAnimName[CurWeaponType] alone." },
  pawnRunRateUnportedGap,
  pawnWaitRateTweenUnportedGap,
  { name: "pawn-wait-replay-trigger-untraced", detail: "Which UpdateMovementAnimation 0x10624cc0 condition requests the wait playback is untraced; the "
    + "wait plays when the pawn stops and again when a CurWeaponType change selects a different wait clip." },
  { name: "pawn-walk-turn-consumers-untraced", detail: "The WalkAnimName[w] consumer and GetCurTurnAnimName are untraced, so walking keeps the "
    + "profile WalkAnimName[0] clip whatever CurWeaponType is." },
  { name: "pawn-locomotion-handness-above-one-undecoded", detail: "A hand item of weapongrp handness above 1 leaves CurWeaponType unresolved (03-30), "
    + "so run and wait name that gap and show the profile RunAnimName[0] and WaitAnimName[0] clips." },
  { name: "pawn-locomotion-spawned-pawns-unported", detail: "Only the local player selects run and wait by CurWeaponType; spawned pawns keep their profile clips." },
  { name: "pawn-locomotion-live-capture-pending", detail: "No live channel 0 capture of run and wait before and after equipping a weapon yet." },
];

const pawnLocomotionSelectionSource = "Ground run: if the channel 0 sequence is not RunAnimName[CurWeaponType] (getter 0x10341640, +0x7cc), PlayAnim(0, Run[w], loop) "
  + "at 0x10625518 to 0x10625575. Standing wait: PlayAnim(0, the GetCurWaitAnimName choice, loop) at 0x1062503d; the WaitAnimName getter 0x103416e0 (+0x86c) is verified. "
  + "CurWeaponType pawn +0x71d comes from the hand slots only (body parts 7, 8 and 14) "
  + `(rea-in/20261204-attack-anim-q2b q2.json 6d5485fa, manifest 61f0b2c9; verified-player-animations.md). ${pawnPlayAnimNoneNameSource}`;

export interface PawnLocomotionAnimationInspection {
  readonly run: PawnLocomotionAnimationChoice | null;
  readonly standingWait: PawnLocomotionAnimationChoice | null;
  readonly namedGaps: readonly PawnLocomotionNamedGap[];
  readonly source: string;
}

export interface PawnLocomotionAnimation {
  selectRun(currentClip: string | null, isLoadedClip: (clip: string) => boolean): PawnLocomotionAnimationChoice;
  selectStandingWait(isLoadedClip: (clip: string) => boolean): PawnLocomotionAnimationChoice;
  onWeaponTypeChange(listener: () => void): () => void;
  weaponTypeChanged(): void;
  selectableRunClips(profileRunClip: string): readonly string[];
  inspection(): PawnLocomotionAnimationInspection;
}

export interface PawnLocomotionAnimationOptions {
  readonly pawnPackage: AssetPackage;
  readonly weaponType: () => WeaponAnimTypeRead | null;
}

export function createPawnLocomotionAnimation(options: PawnLocomotionAnimationOptions): PawnLocomotionAnimation {
  const runFamilies = memoizedAnimationFamilyClipsOrReason(options.pawnPackage, `${runAnimationReasonPrefix}-families-unavailable`);
  const waitFamilies = memoizedAnimationFamilyClipsOrReason(options.pawnPackage, `${standingWaitAnimationReasonPrefix}-families-unavailable`);
  const weaponTypeChangeListeners = new Set<() => void>();
  let run: PawnLocomotionAnimationChoice | null = null, standingWait: PawnLocomotionAnimationChoice | null = null;
  return {
    selectRun(currentClip, isLoadedClip) {
      run = refuseUnlistedLocomotionClip(selectRunAnimation(options.weaponType(), runFamilies(), currentClip), isLoadedClip, runAnimationReasonPrefix);
      return run;
    },
    selectStandingWait(isLoadedClip) {
      standingWait = refuseUnlistedLocomotionClip(selectStandingWaitAnimation(options.weaponType(), waitFamilies()), isLoadedClip,
        standingWaitAnimationReasonPrefix);
      return standingWait;
    },
    onWeaponTypeChange(listener) {
      weaponTypeChangeListeners.add(listener);
      return () => { weaponTypeChangeListeners.delete(listener); };
    },
    weaponTypeChanged() { for (const listener of [...weaponTypeChangeListeners]) listener(); },
    selectableRunClips: profileRunClip => selectableRunClips(profileRunClip, runFamilies()),
    inspection: () => ({ run, standingWait, namedGaps: pawnLocomotionAnimationGaps, source: pawnLocomotionSelectionSource }),
  };
}
