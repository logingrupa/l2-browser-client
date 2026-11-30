import { humanSpecialAttackCueClipOfProfile, type NativeActionCueCoverage, type NativeActionCueProfile } from "../../audio/nativeActionCuePreview";

export function resolveNativeSpecialAttackPreview(profile: Pick<NativeActionCueProfile, "assetId" | "sourceObject" | "sourceSha256">,
  coverage: readonly NativeActionCueCoverage[]) {
  const clip = humanSpecialAttackCueClipOfProfile(profile);
  if (clip === null) return { clip: null, reason: "No verified special-attack preview for this character." };
  const selected = coverage.filter(row => row.assetId === profile.assetId && row.clip === clip);
  if (selected.length !== 1 || selected[0]!.admitted !== 4) {
    return { clip: null, reason: "The original special-attack animation and four direct sound cues are not ready." };
  }
  return { clip, reason: null };
}
