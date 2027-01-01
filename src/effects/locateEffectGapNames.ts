export const locateEffectCastingEffectScaleUnresolvedGap = "locate-effect-casting-effect-scale-unresolved";
export const locateEffectSizeScaleRadiusUnresolvedGap = "locate-effect-size-scale-radius-unresolved";
export const locateEffectTrailSelfRotationUnreadGap = "locate-effect-trail-self-rotation-unread:Actor.bSelfRotation";
export const locateEffectShotPendingGateUnverifiedGap = "locate-effect-shot-pending-gate-unverified";
export const locateEffectPawnPitchRollUnheldGap = "locate-effect-pawn-pitch-roll-unheld";
export const skillEffectShotAssociatedTargetsUnportedGap = "skill-effect-shot-associated-targets-unported";
export const locateEffectTargetPositionUnreadGap = "locate-effect-target-position-unread";
export const locateEffectOwnerDrawScaleUnresolvedGap = "locate-effect-owner-draw-scale-unresolved";
export function locateEffectOriginZUnresolvedGap(meshIdentity: string | null): string {
  return `locate-effect-origin-z-unresolved:${meshIdentity ?? "pawn-mesh-unbound"}`;
}
export const locateEffectServedOriginZRoundedGap = "locate-effect-served-origin-z-rounded:MeshOrigin-from-the-UEViewer-text-dump-may-miss-the-float32-bits:RW-23";
export const locateEffectProjectileBranchUnportedGap = "locate-effect-projectile-branch-unported";
export const locateEffectShotProjectileUnportedGap = "locate-effect-shot-projectile-unported";
export const skillEffectAttachFirstUpdateSpawnTimingOpenGap = "skill-effect-attach-first-update-spawn-timing-open:placed-before-the-first-update:RW-22-q1-unresolved-3";
export const skillEffectBoneRelativeLocationUnservedGap = "skill-effect-bone-relative-location-unserved:nonzero-read-in-code-only:RW-22-q1-unresolved-4";
export const skillEffectBoneAbsoluteUnservedGap = "skill-effect-bone-absolute-unserved:bAbsolute+RelativeRotation:RW-22";
export const skillEffectBoneAttachOpenGaps = [skillEffectAttachFirstUpdateSpawnTimingOpenGap, skillEffectBoneRelativeLocationUnservedGap,
  skillEffectBoneAbsoluteUnservedGap] as const;
export const skillEffectAttachPlacementPreviousFrameDrawGap = "skill-effect-attach-placement-reads-the-previous-frame-draw";
export const skillEffectAttachPlacementResumptionUntestedGap = "skill-effect-attach-placement-resumption-untested:RW-22";
export const locateEffectRelativeTrailRotEmitterUncapturedGap = "locate-effect-relative-trail-rot-emitter-uncaptured:RW-22";
