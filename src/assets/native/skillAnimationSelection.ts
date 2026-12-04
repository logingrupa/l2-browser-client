import type { NativeAnimationFamilyClips } from "./nativeAnimationFamilyClips";
import { pawnPlayAnimSequenceOfKey } from "./pawnPlayAnimSequence";

interface SkillAnimationTokenSlices {
  readonly fields: readonly string[];
  readonly flexibleSlice: number | null;
}

const skillAnimationSlicesOfToken: ReadonlyMap<string, SkillAnimationTokenSlices> = new Map([
  ["S", { fields: ["SpAtk01AnimName"], flexibleSlice: null }],
  ["f", { fields: ["CastMidAnimName", "CastEndAnimName", "MagicThrowAnimName"], flexibleSlice: 1 }],
]);
const waitAnimationField = "WaitAnimName";
const skillAnimationReasonPrefix = "skill-anim";
const postWaitGaps = [
  "skill-anim-post-wait-combat-flag-unstaged",
  "skill-anim-post-wait-rate-unresolved:pawn+0x6b4",
  "skill-anim-post-wait-start-untraced:UpdateMovementAnimation",
] as const;

export type WeaponAnimTypeRead =
  | { readonly status: "resolved"; readonly weaponType: number }
  | { readonly status: "unresolved"; readonly reason: string };

export type SkillAnimationPostWait =
  | { readonly status: "selected"; readonly clip: string; readonly key: string; readonly gaps: readonly string[] }
  | { readonly status: "keep-current"; readonly key: string }
  | { readonly status: "gap"; readonly reason: string };

export type SkillAnimationSlice<Clip = string> =
  | { readonly key: string; readonly status: "bound"; readonly clip: Clip }
  | { readonly key: string; readonly status: "zeroed"; readonly reason: string };

export type SkillAnimationLastSliceOverride =
  | { readonly flag: "clear" }
  | { readonly flag: "set"; readonly lookupClip: string | null };

export const localPlayerLastSliceOverrideFlagClear: SkillAnimationLastSliceOverride = { flag: "clear" };
const lastSliceOverrideKey = "skill-anim-last-slice-override:+0x694&4";

export type SkillAnimationSelection =
  | { readonly status: "selected"; readonly weaponTypeName: string; readonly slices: readonly SkillAnimationSlice[]; readonly flexibleSlice: number | null;
    readonly postWait: SkillAnimationPostWait }
  | { readonly status: "gap"; readonly reason: string };

function gap(reason: string): SkillAnimationSelection {
  return { status: "gap", reason };
}

function familyClipOrGap(key: string, families: NativeAnimationFamilyClips): { readonly clip: string } | { readonly reason: string } {
  const family = families.clipOfKey(key);
  if (family.status === "none") return { reason: `${skillAnimationReasonPrefix}-family-value-none:${key}` };
  if (family.status === "unbound") return { reason: `${skillAnimationReasonPrefix}-clip-unresolved:${key}:${family.referenceStatus}` };
  return { clip: family.clip };
}

function selectPostWait(weaponType: number, families: NativeAnimationFamilyClips): SkillAnimationPostWait {
  const sequence = pawnPlayAnimSequenceOfKey(families, `${waitAnimationField}[${weaponType}]`, skillAnimationReasonPrefix);
  if (sequence.status === "gap") return { status: "gap", reason: sequence.reason };
  if (sequence.status === "keep-current") return { status: "keep-current", key: sequence.key };
  return { status: "selected", clip: sequence.clip, key: sequence.key, gaps: postWaitGaps };
}

function selectSlice(field: string, weaponType: number, families: NativeAnimationFamilyClips): SkillAnimationSlice {
  const key = `${field}[${weaponType}]`, read = familyClipOrGap(key, families);
  return "reason" in read ? { key, status: "zeroed", reason: read.reason } : { key, status: "bound", clip: read.clip };
}

export function reasonWhenEverySliceIsZeroed(slices: readonly SkillAnimationSlice<unknown>[]): string | null {
  let firstZeroedReason: string | null = null;
  for (const slice of slices) {
    if (slice.status === "bound") return null;
    firstZeroedReason ??= slice.reason;
  }
  return firstZeroedReason;
}

export function selectSkillAnimation(token: string, weaponType: WeaponAnimTypeRead, families: NativeAnimationFamilyClips): SkillAnimationSelection {
  const tokenSlices = skillAnimationSlicesOfToken.get(token);
  if (tokenSlices === undefined) return gap(`skill-anim-token-undecoded:${token}`);
  if (weaponType.status === "unresolved") return gap(weaponType.reason);
  const weaponTypeName = families.weaponTypeName(weaponType.weaponType);
  if (weaponTypeName === null) return gap(`skill-anim-weapon-type-unknown:${weaponType.weaponType}`);
  const slices = tokenSlices.fields.map(field => selectSlice(field, weaponType.weaponType, families));
  const everySliceZeroed = reasonWhenEverySliceIsZeroed(slices);
  if (everySliceZeroed !== null) return gap(everySliceZeroed);
  return { status: "selected", weaponTypeName, slices, flexibleSlice: tokenSlices.flexibleSlice, postWait: selectPostWait(weaponType.weaponType, families) };
}

export function overrideLastSkillAnimationSlice(slices: readonly SkillAnimationSlice[], override: SkillAnimationLastSliceOverride): readonly SkillAnimationSlice[] {
  if (override.flag === "clear" || override.lookupClip === null) return slices;
  const overridden: SkillAnimationSlice = { key: lastSliceOverrideKey, status: "bound", clip: override.lookupClip };
  return slices.length === 0 ? [overridden] : [...slices.slice(0, -1), overridden];
}
