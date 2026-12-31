import type { NativePawnSkeletalOwner } from "../assets/native/nativePawnSkeletalOwner";
import type { MovementSourceCylinder } from "../runtime/worldMovementWiring";
import { locateEffectTrailPose, type LocateEffectTrail } from "./locateEffectTrail";
import { bearingRotation } from "../environment/model/lightmapRebuild/rotatorVector";
import type { RotatorUnits } from "../shared/math/rotator";
import type { SkillDispatchEffectActorSpawn } from "./skillDispatchEffectActor";
import { locateEffectScaledOffset, locateEffectSpawnRotation, locateEffectWorldOffset, sourcePlacementPose, type LocateEffectWorldOffset } from "./skillEffectActorPoses";
import type { LocateEffectAttachMethod, LocateEffectPlacement } from "./skillEffectPlacements";
import { locateEffectCastingEffectScaleUnresolvedGap, locateEffectPawnPitchRollUnheldGap, locateEffectShotPendingGateUnverifiedGap, locateEffectSizeScaleRadiusUnresolvedGap, locateEffectTargetPositionUnreadGap, locateEffectTrailSelfRotationUnreadGap, skillEffectShotAssociatedTargetsUnportedGap, skillEffectWorldStoredParticlesFollowActorRootGap } from "./locateEffectGapNames";

export interface LocateEffectPawn extends MovementSourceCylinder {
  readonly entityId: string;
  readonly skeletalOwner: NativePawnSkeletalOwner;
}

export interface LocateEffectStageMoment {
  readonly caster: LocateEffectPawn | null;
  readonly targetId: string | null;
  readonly target: LocateEffectPawn | null;
  readonly castingLifeSeconds: number | null;
  readonly elapsedSeconds: number;
  readonly pawnNow: (entityId: string) => MovementSourceCylinder | null;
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

const spawnPlacedAttachMethods: ReadonlySet<LocateEffectAttachMethod> = new Set(["none", "trail"]);

function skillEffectAnchorUnavailableReason(side: string): string {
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

function locateEffectPlacementGaps(placement: LocateEffectPlacement): string[] {
  return [...placement.attachMethod === "trail" ? [skillEffectWorldStoredParticlesFollowActorRootGap] : [],
    ...placement.attachMethod === "trail" && placement.useCharacterRotation ? [locateEffectTrailSelfRotationUnreadGap] : [],
    ...placement.side === "caster" ? [locateEffectCastingEffectScaleUnresolvedGap] : [],
    ...placement.sizeScale ? [locateEffectSizeScaleRadiusUnresolvedGap] : [],
    ...placement.stage === "shot" ? [locateEffectShotPendingGateUnverifiedGap] : [],
    ...placement.onMultiTarget ? [skillEffectShotAssociatedTargetsUnportedGap] : []];
}

interface LocateEffectRotationRead {
  readonly rotation: RotatorUnits;
  readonly gaps: readonly string[];
}

function pawnRotationRead(pawn: LocateEffectPawn): LocateEffectRotationRead {
  return { rotation: { pitch: 0, yaw: pawn.yawUnits, roll: 0 }, gaps: [locateEffectPawnPitchRollUnheldGap] };
}

function locateEffectRotationRead(placement: LocateEffectPlacement, owner: LocateEffectPawn, caster: LocateEffectPawn,
  moment: LocateEffectStageMoment): LocateEffectRotationRead | null {
  if (placement.useCharacterRotation) return pawnRotationRead(owner);
  if (moment.targetId === null || moment.targetId === caster.entityId) return pawnRotationRead(caster);
  if (moment.target === null) return null;
  return { rotation: bearingRotation(caster.location, moment.target.location), gaps: [] };
}

function locateEffectTrailOf(placement: LocateEffectPlacement, owner: LocateEffectPawn, rotation: RotatorUnits, worldOffset: LocateEffectWorldOffset,
  scaledOffset: LocateEffectWorldOffset): LocateEffectTrail | null {
  if (placement.attachMethod !== "trail") return null;
  return placement.useCharacterRotation ? { kind: "relative", ownerId: owner.entityId, scaledOffset: scaledOffset.offset }
    : { kind: "pre-pivot", ownerId: owner.entityId, turnedOffset: worldOffset.offset, rotation };
}

function trailPoseNow(trail: LocateEffectTrail, pawnNow: LocateEffectStageMoment["pawnNow"]) {
  const owner = pawnNow(trail.ownerId);
  if (owner === null) return null;
  const pose = locateEffectTrailPose(trail, owner);
  return sourcePlacementPose(pose.location, locateEffectSpawnRotation(pose.rotation));
}

export function locateEffectActorSpawn(placement: LocateEffectPlacement, moment: LocateEffectStageMoment): LocateEffectSpawnRead {
  const { caster } = moment;
  if (caster === null) return { status: "unplaced", reason: skillEffectAnchorUnavailableReason("caster") };
  const owner = placement.side === "target" ? moment.target : caster;
  if (owner === null) return { status: "unplaced", reason: skillEffectAnchorUnavailableReason(placement.side) };
  const rotationRead = locateEffectRotationRead(placement, owner, caster, moment);
  if (rotationRead === null) return { status: "unplaced", reason: locateEffectTargetPositionUnreadGap };
  const { rotation, gaps: rotationGaps } = rotationRead;
  const offsetInput = { offset: placement.offset, relativeToCylinder: placement.relativeToCylinder, owner };
  const worldOffset = locateEffectWorldOffset({ ...offsetInput, rotation });
  const trail = locateEffectTrailOf(placement, owner, rotation, worldOffset, locateEffectScaledOffset(offsetInput));
  const spawnPose = trail === null
    ? { location: { x: Math.fround(owner.location.x + worldOffset.offset.x), y: Math.fround(owner.location.y + worldOffset.offset.y),
      z: Math.fround(owner.location.z + worldOffset.offset.z) }, rotation }
    : locateEffectTrailPose(trail, owner);
  const spawnLocation = spawnPose.location, spawnRotation = locateEffectSpawnRotation(spawnPose.rotation);
  const castingLifeSeconds = placement.stage === "init" ? moment.castingLifeSeconds : null;
  return { status: "spawn", spawn: { actorObject: placement.actorObject, stage: placement.stage, spawnLocation, spawnRotation, attachment: null,
    placedPose: sourcePlacementPose(spawnLocation, spawnRotation), trailPose: trail === null ? null : () => trailPoseNow(trail, moment.pawnNow), lifeSpan: null,
    adjustLife: castingLifeSeconds === null ? null : { rule: "locate-effect-casting-life", lifeSeconds: castingLifeSeconds },
    elapsedSeconds: moment.elapsedSeconds, gaps: [...locateEffectPlacementGaps(placement), ...rotationGaps, ...worldOffset.gaps] } };
}
