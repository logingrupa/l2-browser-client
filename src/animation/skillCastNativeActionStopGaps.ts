export const nativeActionStopEffectActorCleanupUntracedGap = "native-action-stop-effect-actor-cleanup-untraced";
export const loadingSelectionDroppedAtNativeActionStopGap = "skill-cast-native-action-stop-loading-selection-dropped:init-stage-suppressed:InitSkillProcess-before-NActionStop";

export const skillCastNativeActionStopGaps = [
  "skill-cast-native-action-stop-callers-unported:OnAttack,OnTeleportToLocation,OnMoveToLocation",
  loadingSelectionDroppedAtNativeActionStopGap,
  "skill-cast-native-action-stop-action-5-wait-clip-undecided:RW-6.2",
  nativeActionStopEffectActorCleanupUntracedGap,
  "skill-cast-native-action-stop-voice-kept-undecided:RW-6.5",
  "skill-cast-native-action-stop-projectile-after-caster-death-undecided:RW-6.6",
] as const;
