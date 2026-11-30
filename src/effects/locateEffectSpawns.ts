import type { NativePawnSkeletalOwner } from "../assets/native/nativePawnSkeletalOwner";
import type { MovementSourceCylinder } from "../runtime/worldMovementWiring";
import { headingTowards } from "../scene/world/movement/pawnHeadingTowards";
import type { RotatorUnits } from "../shared/math/rotator";
import type { SkillDispatchEffectActorSpawn } from "./skillDispatchEffectActor";
import { locateEffectSpawnRotation, locateEffectWorldOffset, sourcePlacementPose } from "./skillEffectActorPoses";
import type { LocateEffectAttachMethod, LocateEffectPlacement } from "./skillEffectPlacements";

export interface LocateEffectPawn extends MovementSourceCylinder {
  readonly skeletalOwner: NativePawnSkeletalOwner;
}

export interface LocateEffectStageMoment {
  readonly caster: LocateEffectPawn | null;
  readonly target: LocateEffectPawn | null;
  readonly casterTurnsToTarget: boolean;
  readonly castingLifeSeconds: number | null;
  readonly elapsedSeconds: number;
}

export type LocateEffectSpawnRead =
  | { readonly status: "spawn"; readonly spawn: SkillDispatchEffectActorSpawn }
  | { readonly status: "unplaced"; readonly reason: string };

export const locateEffectCastingLifeRule = {
  shotTimeOffsetSeconds: 0.2,
  shortenedMagicType: 13,
  shortenedShotTimeOffsetSeconds: -0.46666667,
  source: "rea-in/20261129-power-strike-cast-pc1-verify report.md:47 casting-life: castingLife = ShotTime + 0.2, or ShotTime - 0.46666667 when pawn+0x52c == 13, "
    + "only when ShotTime > 0; rea-in/20261130-skill-cast-pc4-verify report.md:16 pawn+0x52c holds cast_style",
} as const;

export const locateEffectCastingEffectScaleUnresolvedGap = "locate-effect-casting-effect-scale-unresolved";
export const locateEffectSizeScaleRadiusUnresolvedGap = "locate-effect-size-scale-radius-unresolved";
export const locateEffectTrailFollowUnportedGap = "locate-effect-trail-follow-unported";
export const locateEffectShotPendingGateUnverifiedGap = "locate-effect-shot-pending-gate-unverified";
export const locateEffectAimOrCasterRotationUnresolvedGap = "locate-effect-aim-or-caster-rotation-unresolved";
export const locateEffectProjectileBranchUnportedGap = "locate-effect-projectile-branch-unported";
export const skillEffectShotAssociatedTargetsUnportedGap = "skill-effect-shot-associated-targets-unported";

const spawnPlacedAttachMethods: ReadonlySet<LocateEffectAttachMethod> = new Set(["none", "trail"]);

export function skillEffectAnchorUnavailableReason(side: string): string {
  return `skill-effect-anchor-unavailable:${side}`;
}

export function locateEffectAttachUnportedReason(placement: LocateEffectPlacement): string | null {
  return spawnPlacedAttachMethods.has(placement.attachMethod) ? null : `locate-effect-attach-unported:${placement.attachMethod}`;
}

export function locateEffectCastingLifeSeconds(shotTimeSeconds: number, magicType: number): number | null {
  if (!(shotTimeSeconds > 0)) return null;
  const rule = locateEffectCastingLifeRule;
  return Math.fround(shotTimeSeconds + (magicType === rule.shortenedMagicType ? rule.shortenedShotTimeOffsetSeconds : rule.shotTimeOffsetSeconds));
}

export function locateEffectPlacementGaps(placement: LocateEffectPlacement): string[] {
  return [...placement.attachMethod === "trail" ? [locateEffectTrailFollowUnportedGap] : [],
    ...placement.useCharacterRotation ? [] : [locateEffectAimOrCasterRotationUnresolvedGap],
    ...placement.useCharacterRotation && placement.attachMethod !== "none" ? [] : [locateEffectProjectileBranchUnportedGap],
    ...placement.side === "caster" ? [locateEffectCastingEffectScaleUnresolvedGap] : [],
    ...placement.sizeScale ? [locateEffectSizeScaleRadiusUnresolvedGap] : [],
    ...placement.stage === "shot" ? [locateEffectShotPendingGateUnverifiedGap] : [],
    ...placement.onMultiTarget ? [skillEffectShotAssociatedTargetsUnportedGap] : []];
}

function pawnRotation(yawUnits: number): RotatorUnits {
  return { pitch: 0, yaw: yawUnits, roll: 0 };
}

function locateEffectRotation(placement: LocateEffectPlacement, owner: LocateEffectPawn, caster: LocateEffectPawn, moment: LocateEffectStageMoment): RotatorUnits {
  if (placement.useCharacterRotation) return pawnRotation(owner.yawUnits);
  const { target } = moment;
  return pawnRotation(moment.casterTurnsToTarget && target !== null ? headingTowards(caster.location, target.location) : caster.yawUnits);
}

export function locateEffectActorSpawn(placement: LocateEffectPlacement, moment: LocateEffectStageMoment): LocateEffectSpawnRead {
  const { caster } = moment;
  if (caster === null) return { status: "unplaced", reason: skillEffectAnchorUnavailableReason("caster") };
  const owner = placement.side === "target" ? moment.target : caster;
  if (owner === null) return { status: "unplaced", reason: skillEffectAnchorUnavailableReason(placement.side) };
  const rotation = locateEffectRotation(placement, owner, caster, moment);
  const worldOffset = locateEffectWorldOffset({ offset: placement.offset, relativeToCylinder: placement.relativeToCylinder, rotation, owner });
  const spawnLocation = { x: Math.fround(owner.location.x + worldOffset.offset.x), y: Math.fround(owner.location.y + worldOffset.offset.y),
    z: Math.fround(owner.location.z + worldOffset.offset.z) };
  const spawnRotation = locateEffectSpawnRotation(rotation);
  const castingLifeSeconds = placement.stage === "init" ? moment.castingLifeSeconds : null;
  return { status: "spawn", spawn: { actorObject: placement.actorObject, stage: placement.stage, spawnLocation, spawnRotation, attachment: null,
    placedPose: sourcePlacementPose(spawnLocation, spawnRotation), lifeSpan: null,
    adjustLife: castingLifeSeconds === null ? null : { rule: "locate-effect-casting-life", lifeSeconds: castingLifeSeconds },
    elapsedSeconds: moment.elapsedSeconds, gaps: [...locateEffectPlacementGaps(placement), ...worldOffset.gaps] } };
}
