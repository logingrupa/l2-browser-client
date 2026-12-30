export const loadingSelectionDroppedAtNativeActionStopGap = "skill-cast-native-action-stop-loading-selection-dropped:init-stage-suppressed:InitSkillProcess-before-NActionStop";

export const magicStopWaitPoseBlendUnmeasuredGap = "skill-cast-native-action-stop-wait-pose-blend-unmeasured:MagicStop-wait-tween-0-before-Death-or-Sit:RW-6.2";

export const nativeActionStopRw6Answers = "rea-deliveries/20261230-cast-stop-rw6 (manifest 90de2417, Engine.dll 4dd2f63c)";

export const skillCastNativeActionStopGaps = [
  "skill-cast-native-action-stop-callers-unported:OnAttack,OnTeleportToLocation,OnMoveToLocation",
  loadingSelectionDroppedAtNativeActionStopGap,
  "skill-cast-native-action-stop-attached-actors-unmodelled:+0x370",
  "skill-cast-native-action-stop-magic-stop-extras-unported:pawn-lights-type-2,SpelledNEffect,User+0x1e0",
  "skill-cast-native-action-stop-waiting-equip-change-unported:NPrimeActionEnd-OnEquipItem-0x104baa40",
  "skill-cast-native-action-stop-skill-input-wait-unmodelled:NACT_SKILLINPUTWAIT-6-returns-at-once",
  "skill-cast-magic-skill-launched-unmodelled:dead-caster-returns-0-at-0x104925b0-and-0x1049c410",
] as const;
