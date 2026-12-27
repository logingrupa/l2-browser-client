import { subtractVectors, type Vector3 } from "../../../../shared/math/vector3";
import type { CollisionSweep, PrimitiveSweepHit } from "./collisionTrace";
import type { MovementNativeRules } from "./movementRules";
import { safeNormal } from "./pawnBody";
import { terrainQuadSteps, type TerrainWindowHorizontalPoint } from "./terrainSweepQuadWindow";
import { sweepTerrainQuads, terrainLocalNormalToWorld, terrainWorldToLocal } from "./terrainTrace";
import type { TerrainWindowPlacement } from "./terrainWindowPlacement";
import type { TerrainWindowQuad, TerrainWindowVertices } from "./terrainWindowVertices";

export interface TerrainWindowSweepHit extends PrimitiveSweepHit {
  readonly quad: TerrainWindowQuad;
}

export interface TerrainWindowLocalSegment {
  readonly start: Vector3;
  readonly end: Vector3;
  readonly extentX: number;
}

interface PushedTerrainWindowSegment {
  readonly start: TerrainWindowHorizontalPoint;
  readonly end: TerrainWindowHorizontalPoint;
  readonly radius: number;
}

const bothBelow = (start: number, end: number, limit: number) => start < limit && end < limit;
const bothAbove = (start: number, end: number, limit: number) => start > limit && end > limit;

function pushedTerrainWindowSegment(segment: TerrainWindowLocalSegment, rules: MovementNativeRules): PushedTerrainWindowSegment {
  const direction = safeNormal(subtractVectors(segment.end, segment.start), rules), radius = Math.abs(segment.extentX);
  return {
    start: { x: segment.start.x - direction.x * radius, y: segment.start.y - direction.y * radius },
    end: { x: segment.end.x + direction.x * radius, y: segment.end.y + direction.y * radius },
    radius,
  };
}

function pushedSegmentPassesGate(placement: TerrainWindowPlacement, { start, end }: PushedTerrainWindowSegment): boolean {
  const lastQuadColumn = placement.mainTerrain.heightmapWidth - 2, lastQuadRow = placement.mainTerrain.heightmapHeight - 2;
  if (bothBelow(start.x, end.x, 0) || bothBelow(start.y, end.y, 0)) return false;
  return !bothAbove(start.x, end.x, lastQuadColumn) && !bothAbove(start.y, end.y, lastQuadRow);
}

export const terrainWindowGatePasses = (placement: TerrainWindowPlacement, segment: TerrainWindowLocalSegment, rules: MovementNativeRules): boolean =>
  pushedSegmentPassesGate(placement, pushedTerrainWindowSegment(segment, rules));

export function traceTerrainWindow(window: TerrainWindowVertices, sweep: CollisionSweep, rules: MovementNativeRules): TerrainWindowSweepHit | null {
  const { frame, grid } = window;
  const start = terrainWorldToLocal(frame, sweep.start), end = terrainWorldToLocal(frame, sweep.end);
  const extent = { x: sweep.extent.x / frame.scale.x, y: sweep.extent.y / frame.scale.y, z: sweep.extent.z / frame.scale.z };
  const pushed = pushedTerrainWindowSegment({ start, end, extentX: extent.x }, rules);
  if (!pushedSegmentPassesGate(window.placement, pushed)) return null;
  const steps = terrainQuadSteps(grid, pushed.start, pushed.end, pushed.radius);
  const hit = sweepTerrainQuads((column, row) => window.quadAt(column, row), steps, start, end, extent, rules);
  return hit === null ? null : { time: hit.time, normal: terrainLocalNormalToWorld(frame, hit.localNormal), quad: hit.quad };
}

export function terrainWindowContactUnderBox(window: TerrainWindowVertices, centre: Vector3, extent: Vector3, rules: MovementNativeRules): TerrainWindowSweepHit | null {
  const verticalSweep: CollisionSweep = {
    start: { x: centre.x, y: centre.y, z: centre.z + extent.z },
    end: { x: centre.x, y: centre.y, z: centre.z - extent.z },
    extent: { x: extent.x, y: extent.y, z: 0 },
  };
  return traceTerrainWindow(window, verticalSweep, rules);
}
