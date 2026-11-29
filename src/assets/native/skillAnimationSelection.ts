import type { NativeAnimationFamilyClips } from "./nativeAnimationFamilyClips";

const specialAttackSkillAnimationToken = "S";
const specialAttackAnimationField = "SpAtk01AnimName";
const waitAnimationField = "WaitAnimName";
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
  | { readonly status: "gap"; readonly reason: string };

export type SkillAnimationSelection =
  | { readonly status: "selected"; readonly clip: string; readonly key: string; readonly weaponTypeName: string; readonly postWait: SkillAnimationPostWait }
  | { readonly status: "gap"; readonly reason: string };

function gap(reason: string): SkillAnimationSelection {
  return { status: "gap", reason };
}

function familyClipOrGap(key: string, families: NativeAnimationFamilyClips): { readonly clip: string } | { readonly reason: string } {
  const family = families.clipOfKey(key);
  if (family.status === "none") return { reason: `skill-anim-family-value-none:${key}` };
  if (family.status === "unbound") return { reason: `skill-anim-clip-unresolved:${key}:${family.referenceStatus}` };
  return { clip: family.clip };
}

function selectPostWait(weaponType: number, families: NativeAnimationFamilyClips): SkillAnimationPostWait {
  const key = `${waitAnimationField}[${weaponType}]`, read = familyClipOrGap(key, families);
  return "reason" in read ? { status: "gap", reason: read.reason } : { status: "selected", clip: read.clip, key, gaps: postWaitGaps };
}

export function selectSkillAnimation(token: string, weaponType: WeaponAnimTypeRead, families: NativeAnimationFamilyClips): SkillAnimationSelection {
  if (token !== specialAttackSkillAnimationToken) return gap(`skill-anim-token-undecoded:${token}`);
  if (weaponType.status === "unresolved") return gap(weaponType.reason);
  const weaponTypeName = families.weaponTypeName(weaponType.weaponType);
  if (weaponTypeName === null) return gap(`skill-anim-weapon-type-unknown:${weaponType.weaponType}`);
  const key = `${specialAttackAnimationField}[${weaponType.weaponType}]`, read = familyClipOrGap(key, families);
  if ("reason" in read) return gap(read.reason);
  return { status: "selected", clip: read.clip, key, weaponTypeName, postWait: selectPostWait(weaponType.weaponType, families) };
}
