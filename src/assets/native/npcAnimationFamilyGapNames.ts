export const npcAnimationFamiliesUnservedGap = "npc-animation-families-unserved";
export const animationFamilyKeyAbsentReason = "animation-family-key-absent";
export const animationFamilySectionMissingReason = "animation-family-section-missing";
export const animationFamilyLocalizationAbsentReason = "animation-family-localization-absent";
const animationFamilySectionRefusedReasonPrefix = "animation-family-section-refused:";

export function isAnimationFamilyGapReason(reason: string): boolean {
  return reason === animationFamilyKeyAbsentReason || reason === animationFamilySectionMissingReason ||
    reason === animationFamilyLocalizationAbsentReason || (reason.startsWith(animationFamilySectionRefusedReasonPrefix) &&
      reason.length > animationFamilySectionRefusedReasonPrefix.length);
}
