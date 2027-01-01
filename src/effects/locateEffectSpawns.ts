import type { NativePawnSkeletalOwner } from "../assets/native/nativePawnSkeletalOwner";
import type { MovementSourceCylinder } from "../scene/world/movement/movementPresenter";
import { locateEffectTrailPose, type LocateEffectTrail } from "./locateEffectTrail";
import { bearingRotation } from "../environment/model/lightmapRebuild/rotatorVector";
import type { RotatorUnits } from "../shared/math/rotator";
import type { SkillDispatchEffectActorSpawn, SkillEffectTrailFollower } from "./skillDispatchEffectActor";
import { locateEffectScaledOffset, locateEffectSpawnRotation, sourcePlacementPose, turnedLocateEffectOffset, writeSourcePlacementPose, type LocateEffectWorldOffset, type SkillEffectActorPose } from "./skillEffectActorPoses";
import type { LocateEffectAttachMethod, LocateEffectPlacement } from "./skillEffectPlacements";
import { locateEffectCastingEffectScaleUnresolvedGap, locateEffectPawnPitchRollUnheldGap, locateEffectRelativeTrailRotEmitterUncapturedGap, locateEffectShotPendingGateUnverifiedGap, locateEffectSizeScaleRadiusUnresolvedGap, locateEffectTargetPositionUnreadGap, locateEffectTrailSelfRotationUnreadGap, skillEffectShotAssociatedTargetsUnportedGap } from "./locateEffectGapNames";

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
  const relativeTrail = placement.attachMethod === "trail" && placement.useCharacterRotation;
  return [...relativeTrail ? [locateEffectTrailSelfRotationUnreadGap] : [], ...relativeTrail && placement.actorRotEmitter ? [locateEffectRelativeTrailRotEmitterUncapturedGap] : [],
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
  moment: Pick<LocateEffectStageMoment, "targetId" | "target">): LocateEffectRotationRead | null {
  if (placement.useCharacterRotation) return pawnRotationRead(owner);
  if (moment.targetId === null || moment.targetId === caster.entityId) return pawnRotationRead(caster);
  if (moment.target === null) return null;
  return { rotation: bearingRotation(caster.location, moment.target.location), gaps: [] };
}

export type LocateEffectOwnerPoseRead =
  | { readonly status: "placed"; readonly owner: LocateEffectPawn; readonly rotation: RotatorUnits; readonly gaps: readonly string[] }
  | { readonly status: "unplaced"; readonly reason: string };

export function locateEffectOwnerPose(placement: LocateEffectPlacement, moment: Pick<LocateEffectStageMoment, "caster" | "targetId" | "target">): LocateEffectOwnerPoseRead {
  const { caster } = moment;
  if (caster === null) return { status: "unplaced", reason: skillEffectAnchorUnavailableReason("caster") };
  const owner = placement.side === "target" ? moment.target : caster;
  if (owner === null) return { status: "unplaced", reason: skillEffectAnchorUnavailableReason(placement.side) };
  const rotationRead = locateEffectRotationRead(placement, owner, caster, moment);
  if (rotationRead === null) return { status: "unplaced", reason: locateEffectTargetPositionUnreadGap };
  return { status: "placed", owner, rotation: rotationRead.rotation, gaps: rotationRead.gaps };
}

export interface LocateEffectOffsets {
  readonly scaled: LocateEffectWorldOffset;
  readonly turned: LocateEffectWorldOffset;
}

export function locateEffectOffsetsOf(placement: LocateEffectPlacement, owner: LocateEffectPawn, rotation: RotatorUnits): LocateEffectOffsets {
  const scaled = locateEffectScaledOffset({ offset: placement.offset, relativeToCylinder: placement.relativeToCylinder, owner });
  return { scaled, turned: turnedLocateEffectOffset(scaled, placement.relativeToCylinder, rotation) };
}

export function locateEffectTrailOf(placement: LocateEffectPlacement, ownerId: string, rotation: RotatorUnits, offsets: LocateEffectOffsets): LocateEffectTrail | null {
  if (placement.attachMethod !== "trail") return null;
  return placement.useCharacterRotation ? { kind: "relative", ownerId, scaledOffset: offsets.scaled.offset }
    : { kind: "pre-pivot", ownerId, turnedOffset: offsets.turned.offset, rotation };
}

function trailPoseFollower(trail: LocateEffectTrail, pawnNow: LocateEffectStageMoment["pawnNow"]): SkillEffectTrailFollower {
  const followedPose = sourcePlacementPose({ x: 0, y: 0, z: 0 }, { pitch: 0, yaw: 0, roll: 0 });
  return { turnsWithOwner: trail.kind === "relative", pose: (): SkillEffectActorPose | null => {
    const owner = pawnNow(trail.ownerId);
    if (owner === null) return null;
    const pose = locateEffectTrailPose(trail, owner);
    return writeSourcePlacementPose(pose.location, locateEffectSpawnRotation(pose.rotation), followedPose);
  } };
}

export function locateEffectActorSpawn(placement: LocateEffectPlacement, moment: LocateEffectStageMoment): LocateEffectSpawnRead {
  const ownerPose = locateEffectOwnerPose(placement, moment);
  if (ownerPose.status === "unplaced") return ownerPose;
  const { owner, rotation, gaps: rotationGaps } = ownerPose;
  const offsets = locateEffectOffsetsOf(placement, owner, rotation), worldOffset = offsets.turned;
  const trail = locateEffectTrailOf(placement, owner.entityId, rotation, offsets);
  const spawnPose = trail === null
    ? { location: { x: Math.fround(owner.location.x + worldOffset.offset.x), y: Math.fround(owner.location.y + worldOffset.offset.y),
      z: Math.fround(owner.location.z + worldOffset.offset.z) }, rotation }
    : locateEffectTrailPose(trail, owner);
  const spawnLocation = spawnPose.location, spawnRotation = locateEffectSpawnRotation(spawnPose.rotation);
  const castingLifeSeconds = placement.stage === "init" ? moment.castingLifeSeconds : null;
  return { status: "spawn", spawn: { actorObject: placement.actorObject, stage: placement.stage, spawnLocation, spawnRotation, attachment: null,
    placedPose: sourcePlacementPose(spawnLocation, spawnRotation), trail: trail === null ? null : trailPoseFollower(trail, moment.pawnNow), lifeSpan: null,
    adjustLife: castingLifeSeconds === null ? null : { rule: "locate-effect-casting-life", lifeSeconds: castingLifeSeconds },
    elapsedSeconds: moment.elapsedSeconds, gaps: [...locateEffectPlacementGaps(placement), ...rotationGaps, ...worldOffset.gaps] } };
}
