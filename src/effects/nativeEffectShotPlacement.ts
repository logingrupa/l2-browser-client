import { rotatorVector, vectorRotation } from "../environment/model/lightmapRebuild/rotatorVector";
import type { RotatorUnits } from "../shared/math/rotator";
import { worldDistanceToSource, worldPositionToSource, type SourcePosition } from "../world/sourceFrame";
import { sourcePlacementPose } from "./skillEffectActorPoses";

type Point = readonly [number, number, number];

export interface NativeEffectShotPlacement {
  readonly policy: "presented-pivot-half-source-radius-v1" | "pawnviewer-self-target-v1";
  readonly caster: [number, number, number];
  readonly target: [number, number, number];
  readonly position: [number, number, number];
  readonly direction: [number, number, number];
  readonly quaternion: [number, number, number, number];
  readonly collisionRadius: number;
  readonly halfRadius: number;
  readonly distance: number;
  readonly nativeRuntimeLocationVerified: false;
  readonly nativeRotationQuantizationVerified: boolean;
}

const sourceForwardAxis: Point = [1, 0, 0];
const identityQuaternion: [number, number, number, number] = [0, 0, 0, 1];

function requireFinitePointsAndPositiveRadius(points: readonly Point[], collisionRadius: number): void {
  if (!points.flat().concat(collisionRadius).every(Number.isFinite) || collisionRadius <= 0) {
    throw new Error("Shot placement requires finite pivots and a positive source collision radius.");
  }
}

function sourcePositionOfWorldPoint([x, y, z]: Point): SourcePosition {
  return worldPositionToSource({ x, y, z });
}

export function nativeEffectShotPlacement(caster: Point, target: Point, collisionRadius: number): NativeEffectShotPlacement {
  requireFinitePointsAndPositiveRadius([caster, target], collisionRadius);
  const distance = Math.hypot(target[0] - caster[0], target[1] - caster[1], target[2] - caster[2]);
  if (!Number.isFinite(distance) || distance <= 1e-9) throw new Error("Coincident actor pivots cannot define a shot direction.");
  const shot = nativeSkillShotPlacement(sourcePositionOfWorldPoint(caster), sourcePositionOfWorldPoint(target), worldDistanceToSource(collisionRadius));
  const pose = sourcePlacementPose(shot.location, shot.rotation), [forwardX, forwardY, forwardZ] = rotatorVector(shot.rotation);
  return { policy: "presented-pivot-half-source-radius-v1",
    caster: [...caster], target: [...target],
    position: pose.position.asArray() as [number, number, number], direction: [forwardX, forwardZ, forwardY],
    quaternion: pose.rotation.asArray() as [number, number, number, number], collisionRadius, halfRadius: collisionRadius / 2,
    distance, nativeRuntimeLocationVerified: false, nativeRotationQuantizationVerified: true };
}

export function nativeEffectSelfTargetViewerPlacement(caster: Point, collisionRadius: number): NativeEffectShotPlacement {
  requireFinitePointsAndPositiveRadius([caster], collisionRadius);
  const halfRadius = collisionRadius / 2;
  return { policy: "pawnviewer-self-target-v1",
    caster: [...caster], target: [...caster],
    position: [caster[0] - sourceForwardAxis[0] * halfRadius, caster[1] - sourceForwardAxis[1] * halfRadius, caster[2] - sourceForwardAxis[2] * halfRadius],
    direction: [...sourceForwardAxis], quaternion: [...identityQuaternion], collisionRadius, halfRadius,
    distance: 0, nativeRuntimeLocationVerified: false, nativeRotationQuantizationVerified: false };
}

export interface NativeSkillShotPlacement {
  readonly rotation: RotatorUnits;
  readonly location: SourcePosition;
}

export function nativeSkillShotPlacement(casterLocation: SourcePosition, targetLocation: SourcePosition,
  targetCollisionRadius: number): NativeSkillShotPlacement {
  const points = [casterLocation.x, casterLocation.y, casterLocation.z, targetLocation.x, targetLocation.y, targetLocation.z];
  if (!points.every(Number.isFinite) || !Number.isFinite(targetCollisionRadius) || targetCollisionRadius < 0) {
    throw new Error("Skill shot placement requires finite Locations and a finite, non-negative target CollisionRadius.");
  }
  const rotation = vectorRotation([Math.fround(targetLocation.x - casterLocation.x), Math.fround(targetLocation.y - casterLocation.y),
    Math.fround(targetLocation.z - casterLocation.z)]);
  const forward = rotatorVector(rotation);
  const halfRadiusAlong = (component: number) => Math.fround(Math.fround(component * targetCollisionRadius) / 2);
  return { rotation, location: { x: Math.fround(targetLocation.x - halfRadiusAlong(forward[0])),
    y: Math.fround(targetLocation.y - halfRadiusAlong(forward[1])), z: Math.fround(targetLocation.z - halfRadiusAlong(forward[2])) } };
}
