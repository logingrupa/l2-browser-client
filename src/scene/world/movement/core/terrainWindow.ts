import { subtractVectors, type Vector3 } from "../../../../shared/math/vector3";
import type { CollisionSweep, PrimitiveSweepHit } from "./collisionTrace";
import type { MovementNativeRules } from "./movementRules";
import { safeNormal } from "./pawnBody";
import { sweptQuadWindow } from "./terrainSweepQuadWindow";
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

const bothBelow = (start: number, end: number, limit: number) => start < limit && end < limit;
const bothAbove = (start: number, end: number, limit: number) => start > limit && end > limit;

export function terrainWindowGatePasses(placement: TerrainWindowPlacement, segment: TerrainWindowLocalSegment, rules: MovementNativeRules): boolean {
  const direction = safeNormal(subtractVectors(segment.end, segment.start), rules), pushDistance = Math.abs(segment.extentX);
  const start = { x: segment.start.x - direction.x * pushDistance, y: segment.start.y - direction.y * pushDistance };
  const end = { x: segment.end.x + direction.x * pushDistance, y: segment.end.y + direction.y * pushDistance };
  const lastQuadColumn = placement.mainTerrain.heightmapWidth - 2, lastQuadRow = placement.mainTerrain.heightmapHeight - 2;
  if (bothBelow(start.x, end.x, 0) || bothBelow(start.y, end.y, 0)) return false;
  return !bothAbove(start.x, end.x, lastQuadColumn) && !bothAbove(start.y, end.y, lastQuadRow);
}

export function traceTerrainWindow(window: TerrainWindowVertices, sweep: CollisionSweep, rules: MovementNativeRules): TerrainWindowSweepHit | null {
  const { frame, grid } = window;
  const start = terrainWorldToLocal(frame, sweep.start), end = terrainWorldToLocal(frame, sweep.end);
  const extent = { x: sweep.extent.x / frame.scale.x, y: sweep.extent.y / frame.scale.y, z: sweep.extent.z / frame.scale.z };
  if (!terrainWindowGatePasses(window.placement, { start, end, extentX: extent.x }, rules)) return null;
  const range = sweptQuadWindow(grid, start, subtractVectors(end, start), extent.x);
  const hit = sweepTerrainQuads((column, row) => window.quadAt(column, row), range, start, end, extent, rules);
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
