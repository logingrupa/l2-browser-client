export const loadingSelectionDroppedAtNativeActionStopGap = "skill-cast-native-action-stop-loading-selection-dropped:init-stage-suppressed:InitSkillProcess-before-NActionStop";

export const loadingSelectionDroppedAtMagicCancelGap = "skill-cast-magic-cancel-loading-selection-dropped:init-stage-suppressed:InitSkillProcess-before-MagicCancel";

export const magicStopWaitPoseBlendUnmeasuredGap = "skill-cast-native-action-stop-wait-pose-blend-unmeasured:MagicStop-wait-tween-0-before-Death-or-Sit:RW-6.2";

export const nativeActionStopRw6Answers = "rea-deliveries/20261230-cast-stop-rw6 (manifest 90de2417, Engine.dll 4dd2f63c)";

export const magicStopBodyGaps = [
  "skill-cast-magic-stop-body-attached-actors-unmodelled:+0x370",
  "skill-cast-magic-stop-body-extras-unported:pawn-lights-type-2,SpelledNEffect,User+0x1e0",
  "skill-cast-magic-stop-body-waiting-equip-change-unported:NPrimeActionEnd-OnEquipItem-0x104baa40",
] as const;

export const skillCastNativeActionStopGaps = [
  "skill-cast-native-action-stop-callers-unported:OnAttack,OnTeleportToLocation,OnMoveToLocation",
  loadingSelectionDroppedAtNativeActionStopGap,
  "skill-cast-native-action-stop-skill-input-wait-unmodelled:NACT_SKILLINPUTWAIT-6-returns-at-once",
  "skill-cast-magic-skill-launched-unmodelled:dead-caster-returns-0-at-0x104925b0-and-0x1049c410",
] as const;

export const skillCastMagicCancelGaps = [
  loadingSelectionDroppedAtMagicCancelGap,
  "skill-cast-magic-cancel-macro-wait-unported:bMyController-console+0x450-MacroSetUpHitTime-0x101adf20(0,1):no-macros:RW-9.2",
  "skill-cast-magic-cancel-rotation-rate-saved-zero-skip-unported:SetRotationRate-only-when-+0x538-nonzero",
  "skill-cast-magic-cancel-packet-decode-unported:MagicSkillCanceld-0x49:NET-04",
  "skill-cast-magic-cancel-non-local-caster-cast-unpresented:skill-cast-names-the-local-player-only:RW-9.5",
] as const;

export const skillCastStopGaps = [...skillCastNativeActionStopGaps, ...magicStopBodyGaps, ...skillCastMagicCancelGaps] as const;
