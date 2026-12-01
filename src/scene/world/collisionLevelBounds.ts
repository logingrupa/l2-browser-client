import { worldPositionToSource, type SourcePosition, type WorldPosition } from "../../world/sourceFrame";
import {
  enclosingPointBounds, type CollisionHorizontalPosition, type CollisionPointBounds, type CollisionWorld,
} from "./movement/core/collisionWorld";
import type { CollisionPrimitive } from "./movement/core/collisionTrace";
import { firstOpenPointAlongSegment, singleLineCheck, type LineCheckHit } from "./movement/core/lineCheck";
import type { MovementNativeRules } from "./movement/core/movementRules";

export interface WorldBounds {
  readonly minimum: WorldPosition;
  readonly maximum: WorldPosition;
}

const zeroExtent = { x: 0, y: 0, z: 0 };

export function collisionLevelSourceBounds(world: CollisionWorld, loadedTerrainBounds: WorldBounds): CollisionPointBounds {
  const terrainSourceBounds = { minimum: worldPositionToSource(loadedTerrainBounds.minimum), maximum: worldPositionToSource(loadedTerrainBounds.maximum) };
  const bspPointBounds = world.bspPointBounds();
  return enclosingPointBounds(bspPointBounds === null ? [terrainSourceBounds] : [terrainSourceBounds, bspPointBounds])!;
}

const levelBottomProbeZ = (levelBounds: CollisionPointBounds, rules: MovementNativeRules) => levelBounds.minimum.z - rules.pawn.maxStepHeight;

export function restsOnLevelBottom(feetPosition: SourcePosition, floor: CollisionPrimitive | null, levelBounds: CollisionPointBounds,
  rules: MovementNativeRules): boolean {
  return floor?.kind !== "terrain" && feetPosition.z - levelBounds.minimum.z <= rules.pawn.maxStepHeight;
}

export function firstCollisionBelow(world: CollisionWorld, start: SourcePosition, levelBounds: CollisionPointBounds, rules: MovementNativeRules): LineCheckHit | null {
  const end = { x: start.x, y: start.y, z: levelBottomProbeZ(levelBounds, rules) };
  return end.z < start.z ? singleLineCheck(world, { start, end, extent: zeroExtent }, rules) : null;
}

export function topmostCollisionInColumn(world: CollisionWorld, column: CollisionHorizontalPosition, loadedTerrainBounds: WorldBounds,
  rules: MovementNativeRules): LineCheckHit | null {
  const levelBounds = collisionLevelSourceBounds(world, loadedTerrainBounds);
  const columnTop = { x: column.x, y: column.y, z: levelBounds.maximum.z + rules.pawn.maxStepHeight };
  const columnBottom = { x: column.x, y: column.y, z: levelBottomProbeZ(levelBounds, rules) };
  const openStart = firstOpenPointAlongSegment(world, columnTop, columnBottom, rules);
  return openStart === null ? null : firstCollisionBelow(world, openStart, levelBounds, rules);
}
