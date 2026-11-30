import type { RotatorUnits } from "../shared/math/rotator";
import type { MovementSourceCylinder } from "../runtime/worldMovementWiring";
import type { SkillDispatchEffectActorSpawn } from "./skillDispatchEffectActor";
import { locateEffectSpawnRotation, locateEffectWorldOffset, sourcePlacementPose, type LocateEffectOwnerMesh } from "./skillEffectActorPoses";
import type { LocateEffectPlacement } from "./skillEffectPlacements";

export interface LocateEffectPawn extends MovementSourceCylinder {
  readonly mesh: LocateEffectOwnerMesh;
}

export interface LocateEffectStageMoment {
  readonly caster: LocateEffectPawn | null;
  readonly target: LocateEffectPawn | null;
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
export const locateEffectTrailFollowUnverifiedGap = "locate-effect-trail-follow-unverified";
export const locateEffectShotPendingGateUnverifiedGap = "locate-effect-shot-pending-gate-unverified";
export const skillEffectShotAssociatedTargetsUnportedGap = "skill-effect-shot-associated-targets-unported";

export function skillEffectAnchorUnavailableReason(side: string): string {
  return `skill-effect-anchor-unavailable:${side}`;
}

export function locateEffectCastingLifeSeconds(shotTimeSeconds: number, magicType: number): number | null {
  if (!(shotTimeSeconds > 0)) return null;
  const rule = locateEffectCastingLifeRule;
  return Math.fround(shotTimeSeconds + (magicType === rule.shortenedMagicType ? rule.shortenedShotTimeOffsetSeconds : rule.shotTimeOffsetSeconds));
}

function attachMethodGaps(placement: LocateEffectPlacement): string[] {
  if (placement.attachMethod === "none") return [];
  return [placement.attachMethod === "trail" ? locateEffectTrailFollowUnverifiedGap : `locate-effect-attach-unported:${placement.attachMethod}`];
}

export function locateEffectPlacementGaps(placement: LocateEffectPlacement): string[] {
  return [...attachMethodGaps(placement),
    ...placement.side === "caster" ? [locateEffectCastingEffectScaleUnresolvedGap] : [],
    ...placement.sizeScale ? [locateEffectSizeScaleRadiusUnresolvedGap] : [],
    ...placement.stage === "shot" ? [locateEffectShotPendingGateUnverifiedGap] : [],
    ...placement.onMultiTarget ? [skillEffectShotAssociatedTargetsUnportedGap] : []];
}

export function locateEffectActorSpawn(placement: LocateEffectPlacement, moment: LocateEffectStageMoment): LocateEffectSpawnRead {
  const { caster } = moment;
  if (caster === null) return { status: "unplaced", reason: skillEffectAnchorUnavailableReason("caster") };
  const owner = placement.side === "target" ? moment.target : caster;
  if (owner === null) return { status: "unplaced", reason: skillEffectAnchorUnavailableReason(placement.side) };
  const rotation: RotatorUnits = { pitch: 0, yaw: caster.yawUnits, roll: 0 };
  const worldOffset = locateEffectWorldOffset({ offset: placement.offset, relativeToCylinder: placement.relativeToCylinder, rotation,
    owner: { collisionRadiusUnits: owner.collisionRadiusUnits, collisionHeightUnits: owner.collisionHeightUnits, mesh: owner.mesh } });
  const spawnLocation = { x: Math.fround(owner.location.x + worldOffset.offset.x), y: Math.fround(owner.location.y + worldOffset.offset.y),
    z: Math.fround(owner.location.z + worldOffset.offset.z) };
  const spawnRotation = locateEffectSpawnRotation(rotation);
  const castingLifeSeconds = placement.stage === "init" ? moment.castingLifeSeconds : null;
  return { status: "spawn", spawn: { actorObject: placement.actorObject, stage: placement.stage, spawnLocation, spawnRotation, attachment: null,
    placedPose: sourcePlacementPose(spawnLocation, spawnRotation), lifeSpan: null,
    adjustLife: castingLifeSeconds === null ? null : { rule: "locate-effect-casting-life", lifeSeconds: castingLifeSeconds },
    elapsedSeconds: moment.elapsedSeconds, gaps: [...locateEffectPlacementGaps(placement), ...worldOffset.gaps] } };
}
