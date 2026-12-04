import type { NativeAnimationFamilyClips } from "./nativeAnimationFamilyClips";
import { pawnPlayAnimSequenceOfKey, type PawnPlayAnimSequence } from "./pawnPlayAnimSequence";
import type { WeaponAnimTypeRead } from "./skillAnimationSelection";

const runAnimationField = "RunAnimName";
const waitAnimationField = "WaitAnimName";
export const runAnimationReasonPrefix = "run-anim";
export const standingWaitAnimationReasonPrefix = "wait-anim";

export type PawnLocomotionAnimationChoice =
  | { readonly status: "play"; readonly key: string; readonly clip: string }
  | { readonly status: "keep-current"; readonly key: string; readonly cause: "run-sequence-already-playing" | "none-name" }
  | { readonly status: "gap"; readonly reason: string };

type CurrentWeaponTypeFamilies = { readonly weaponType: number; readonly families: NativeAnimationFamilyClips } | { readonly reason: string };

function readCurrentWeaponTypeFamilies(weaponType: WeaponAnimTypeRead | null, families: NativeAnimationFamilyClips | string,
  reasonPrefix: string): CurrentWeaponTypeFamilies {
  if (weaponType === null) return { reason: `${reasonPrefix}-weapon-type-unread` };
  if (weaponType.status === "unresolved") return { reason: weaponType.reason };
  if (typeof families === "string") return { reason: families };
  if (families.weaponTypeName(weaponType.weaponType) === null) return { reason: `${reasonPrefix}-weapon-type-unknown:${weaponType.weaponType}` };
  return { weaponType: weaponType.weaponType, families };
}

function runSequence(weaponType: number, families: NativeAnimationFamilyClips): PawnPlayAnimSequence {
  return pawnPlayAnimSequenceOfKey(families, `${runAnimationField}[${weaponType}]`, runAnimationReasonPrefix);
}

export function standingWaitSequence(weaponType: number, families: NativeAnimationFamilyClips, reasonPrefix: string): PawnPlayAnimSequence {
  return pawnPlayAnimSequenceOfKey(families, `${waitAnimationField}[${weaponType}]`, reasonPrefix);
}

export function selectRunAnimation(weaponType: WeaponAnimTypeRead | null, families: NativeAnimationFamilyClips | string,
  currentClip: string | null): PawnLocomotionAnimationChoice {
  const current = readCurrentWeaponTypeFamilies(weaponType, families, runAnimationReasonPrefix);
  if ("reason" in current) return { status: "gap", reason: current.reason };
  const sequence = runSequence(current.weaponType, current.families);
  if (sequence.status === "gap") return { status: "gap", reason: sequence.reason };
  if (sequence.status === "keep-current") return { status: "keep-current", key: sequence.key, cause: "none-name" };
  if (sequence.clip === currentClip) return { status: "keep-current", key: sequence.key, cause: "run-sequence-already-playing" };
  return { status: "play", key: sequence.key, clip: sequence.clip };
}

export function selectStandingWaitAnimation(weaponType: WeaponAnimTypeRead | null, families: NativeAnimationFamilyClips | string): PawnLocomotionAnimationChoice {
  const current = readCurrentWeaponTypeFamilies(weaponType, families, standingWaitAnimationReasonPrefix);
  if ("reason" in current) return { status: "gap", reason: current.reason };
  const sequence = standingWaitSequence(current.weaponType, current.families, standingWaitAnimationReasonPrefix);
  if (sequence.status === "gap") return { status: "gap", reason: sequence.reason };
  if (sequence.status === "keep-current") return { status: "keep-current", key: sequence.key, cause: "none-name" };
  return { status: "play", key: sequence.key, clip: sequence.clip };
}

export function refuseUnlistedLocomotionClip(choice: PawnLocomotionAnimationChoice, isLoadedClip: (clip: string) => boolean,
  reasonPrefix: string): PawnLocomotionAnimationChoice {
  return choice.status === "play" && !isLoadedClip(choice.clip) ? { status: "gap", reason: `${reasonPrefix}-clip-unlisted:${choice.clip}` } : choice;
}

export function selectableRunClips(profileRunClip: string, families: NativeAnimationFamilyClips | string): readonly string[] {
  if (typeof families === "string") return [profileRunClip];
  const familyRunClips = families.weaponTypes().flatMap(weaponType => {
    const sequence = runSequence(weaponType, families);
    return sequence.status === "play" ? [sequence.clip] : [];
  });
  return [...new Set([profileRunClip, ...familyRunClips])];
}
