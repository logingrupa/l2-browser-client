import type { NativeAnimationFamilyClips } from "./nativeAnimationFamilyClips";

const specialAttackSkillAnimationToken = "S";
const specialAttackAnimationField = "SpAtk01AnimName";
const skillAnimationRateUnportedGap = "skill-anim-rate-unported:MagicSpeed";

export type WeaponAnimTypeRead =
  | { readonly status: "resolved"; readonly weaponType: number }
  | { readonly status: "unresolved"; readonly reason: string };

export type SkillAnimationSelection =
  | { readonly status: "selected"; readonly clip: string; readonly key: string; readonly weaponTypeName: string; readonly playbackRateGap: string }
  | { readonly status: "gap"; readonly reason: string };

function gap(reason: string): SkillAnimationSelection {
  return { status: "gap", reason };
}

export function selectSkillAnimation(token: string, weaponType: WeaponAnimTypeRead, families: NativeAnimationFamilyClips): SkillAnimationSelection {
  if (token !== specialAttackSkillAnimationToken) return gap(`skill-anim-token-undecoded:${token}`);
  if (weaponType.status === "unresolved") return gap(weaponType.reason);
  const weaponTypeName = families.weaponTypeName(weaponType.weaponType);
  if (weaponTypeName === null) return gap(`skill-anim-weapon-type-unknown:${weaponType.weaponType}`);
  const key = `${specialAttackAnimationField}[${weaponType.weaponType}]`;
  const family = families.clipOfKey(key);
  if (family.status === "none") return gap(`skill-anim-family-value-none:${key}`);
  if (family.status === "unbound") return gap(`skill-anim-clip-unresolved:${key}:${family.referenceStatus}`);
  return { status: "selected", clip: family.clip, key, weaponTypeName, playbackRateGap: skillAnimationRateUnportedGap };
}
