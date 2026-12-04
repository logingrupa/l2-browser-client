import type { NativeAnimationFamilyClips } from "./nativeAnimationFamilyClips";

export const pawnPlayAnimNoneNameSource = "APawn::PlayAnim returns 0 on a None name before any mesh dispatch, so the channel 0 sequence keeps playing; "
  + "AActor::PlayAnim behind LoopAnim exits the same way (rea-in/20261204-attack-anim-q2b/q2.json 6d5485fa)";

export type PawnPlayAnimSequence =
  | { readonly status: "play"; readonly key: string; readonly clip: string }
  | { readonly status: "keep-current"; readonly key: string }
  | { readonly status: "gap"; readonly key: string; readonly reason: string };

export function pawnPlayAnimSequenceOfKey(families: NativeAnimationFamilyClips, key: string, reasonPrefix: string): PawnPlayAnimSequence {
  const family = families.clipOfKey(key);
  if (family.status === "none") return { status: "keep-current", key };
  if (family.status === "unbound") return { status: "gap", key, reason: `${reasonPrefix}-clip-unresolved:${key}:${family.referenceStatus}` };
  return { status: "play", key, clip: family.clip };
}
