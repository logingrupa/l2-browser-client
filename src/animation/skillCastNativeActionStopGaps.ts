export const loadingSelectionDroppedAtNativeActionStopGap = "skill-cast-native-action-stop-loading-selection-dropped:init-stage-suppressed:InitSkillProcess-before-NActionStop";

export const supersedingTypeZeroTransientCaseUnportedGap = "skill-cast-superseding-type-0-stop-unported:NActionStop-only-when-SpawnNTransientEffect-returns-0:RW-12.1";

export const supersedingCastRw12Answer = "rea-deliveries/20261231-cast-attack-stop-rw12 (manifest 7699f5d8) q1.json 3a46e971 claim RW12-1: OnReceiveMagicSkillUse "
  + "0x1049c4a0 calls StopMove and NActionStop 0x1049c848 for every accepted packet of a type other than 0, before SetMagicInfo, with no test of the "
  + "running action or skill; it returns first for a dead caster, a negative hit time or a missing skill row";

export const loadingSelectionDroppedAtMagicCancelGap = "skill-cast-magic-cancel-loading-selection-dropped:init-stage-suppressed:InitSkillProcess-before-MagicCancel";

export const magicStopWaitPoseBlendUnmeasuredGap = "skill-cast-native-action-stop-wait-pose-blend-unmeasured:MagicStop-wait-tween-0-before-Death-or-Sit:RW-6.2";

export const nativeActionStopRw6Answers = "rea-deliveries/20261230-cast-stop-rw6 (manifest 90de2417, Engine.dll 4dd2f63c)";

export const magicStopBodyGaps = [
  "skill-cast-magic-stop-body-attached-actors-unmodelled:+0x370",
  "skill-cast-magic-stop-body-extras-unported:pawn-lights-type-2,SpelledNEffect,User+0x1e0",
] as const;

export const packetPrimeActionEndBeforeRowReadGap = "skill-cast-packet-prime-action-end-before-row-read:type-0-or-rowless-packet-primes:RW-12.1";

export const supersedingStopAfterSelectionReadsGap = "skill-cast-superseding-stop-after-selection-reads:StopMove-and-NActionStop-wait-for-the-skillgrp-and-weapongrp-reads:RW-12.1";

export const skillCastCasterDeadRefusal = "skill-cast-caster-dead:OnReceiveMagicSkillUse-returns-first:RW-12.1";

export const skillCastNativeActionStopGaps = [
  packetPrimeActionEndBeforeRowReadGap,
  supersedingStopAfterSelectionReadsGap,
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
