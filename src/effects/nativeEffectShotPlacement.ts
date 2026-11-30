import { rotatorVector, vectorRotation } from "../environment/model/lightmapRebuild/rotatorVector";
import type { RotatorUnits } from "../shared/math/rotator";
import type { SourcePosition } from "../world/sourceFrame";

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
