import { crossProduct, dotProduct, normalizeVector, subtractVectors, type Vector3 } from "../../../../shared/math/vector3";
import type { CollisionTerrainPlacement } from "./collisionCell";
import { negateVector } from "./collisionTrace";
import type { MovementNativeRules } from "./movementRules";
import type { TerrainQuadStep } from "./terrainSweepQuadWindow";

export interface TerrainFrame {
  readonly origin: Vector3;
  readonly scale: Vector3;
}

export interface TerrainTriangle {
  readonly visible: boolean;
  readonly vertices: readonly [Vector3, Vector3, Vector3];
  readonly upNormal: Vector3;
  readonly outwardEdgeNormals: readonly [Vector3, Vector3, Vector3];
}

export type TerrainQuadTriangles = readonly [TerrainTriangle, TerrainTriangle];

export interface TerrainSweepQuad {
  readonly triangles: TerrainQuadTriangles;
}

export interface TerrainQuadSweepHit<Quad extends TerrainSweepQuad> {
  readonly time: number;
  readonly localNormal: Vector3;
  readonly quad: Quad;
}

export interface TerrainQuadCorners {
  readonly corner00: Vector3;
  readonly corner10: Vector3;
  readonly corner01: Vector3;
  readonly corner11: Vector3;
}

const heightUnitsPerScaleZ = 256;
const heightOriginOffset = 32767;

export function terrainFrame(placement: CollisionTerrainPlacement): TerrainFrame {
  const [locationX, locationY, locationZ] = placement.location, [scaleX, scaleY, scaleZ] = placement.terrainScale;
  return {
    origin: {
      x: Math.fround(Math.fround(-locationX / scaleX) + Math.floor(placement.heightmapWidth / 2)),
      y: Math.fround(Math.fround(-locationY / scaleY) + Math.floor(placement.heightmapHeight / 2)),
      z: Math.fround(Math.fround(Math.fround(-heightUnitsPerScaleZ * locationZ) / scaleZ) + heightOriginOffset),
    },
    scale: { x: scaleX, y: scaleY, z: Math.fround(scaleZ / heightUnitsPerScaleZ) },
  };
}

export const sameTerrainFrame = (left: TerrainFrame, right: TerrainFrame) => left.origin.x === right.origin.x && left.origin.y === right.origin.y
  && left.origin.z === right.origin.z && left.scale.x === right.scale.x && left.scale.y === right.scale.y && left.scale.z === right.scale.z;

export const terrainLocalToWorld = (frame: TerrainFrame, local: Vector3): Vector3 =>
  ({ x: (local.x - frame.origin.x) * frame.scale.x, y: (local.y - frame.origin.y) * frame.scale.y, z: (local.z - frame.origin.z) * frame.scale.z });

export const terrainWorldToLocal = (frame: TerrainFrame, point: Vector3): Vector3 =>
  ({ x: point.x / frame.scale.x + frame.origin.x, y: point.y / frame.scale.y + frame.origin.y, z: point.z / frame.scale.z + frame.origin.z });

export const terrainLocalNormalToWorld = (frame: TerrainFrame, normal: Vector3): Vector3 =>
  normalizeVector({ x: normal.x / frame.scale.x, y: normal.y / frame.scale.y, z: normal.z / frame.scale.z });

function terrainTriangle(visible: boolean, vertices: readonly [Vector3, Vector3, Vector3]): TerrainTriangle {
  const faceNormal = normalizeVector(crossProduct(subtractVectors(vertices[1], vertices[0]), subtractVectors(vertices[2], vertices[0])));
  const upNormal = faceNormal.z < 0 ? negateVector(faceNormal) : faceNormal;
  const outwardEdgeNormal = (edgeIndex: number) => {
    const edgeStart = vertices[edgeIndex]!, edgeEnd = vertices[(edgeIndex + 1) % 3]!, oppositeVertex = vertices[(edgeIndex + 2) % 3]!;
    const edgeNormal = crossProduct(subtractVectors(edgeEnd, edgeStart), upNormal);
    return dotProduct(edgeNormal, subtractVectors(oppositeVertex, edgeStart)) > 0 ? negateVector(edgeNormal) : edgeNormal;
  };
  return { visible, vertices, upNormal, outwardEdgeNormals: [outwardEdgeNormal(0), outwardEdgeNormal(1), outwardEdgeNormal(2)] };
}

export function terrainQuadTriangles(corners: TerrainQuadCorners, visible: boolean, edgeTurned: boolean): TerrainQuadTriangles {
  const { corner00, corner10, corner01, corner11 } = corners;
  return edgeTurned
    ? [terrainTriangle(visible, [corner00, corner10, corner01]), terrainTriangle(visible, [corner01, corner10, corner11])]
    : [terrainTriangle(visible, [corner00, corner10, corner11]), terrainTriangle(visible, [corner00, corner11, corner01])];
}

const dotWithLiftedPoint = (direction: Vector3, point: Vector3, liftHeight: number): number =>
  direction.x * point.x + direction.y * point.y + direction.z * (point.z + liftHeight);

const dotWithOffsetFromLiftedVertex = (direction: Vector3, point: Vector3, vertex: Vector3, liftHeight: number): number =>
  direction.x * (point.x - vertex.x) + direction.y * (point.y - vertex.y) + direction.z * (point.z - (vertex.z + liftHeight));

interface TerrainQuadTriangleHit {
  readonly time: number;
  readonly localNormal: Vector3;
}

function earliestQuadTriangleHit(quad: TerrainSweepQuad, start: Vector3, end: Vector3, extent: Vector3, rules: MovementNativeRules): TerrainQuadTriangleHit | null {
  const delta = subtractVectors(end, start);
  let earliest: TerrainQuadTriangleHit | null = null;
  for (const triangle of quad.triangles) {
    if (!triangle.visible && rules.terrainHolesDropCollision) continue;
    const normal = triangle.upNormal;
    if (dotProduct(normal, delta) >= -rules.terrainMotionEpsilon) continue;
    const liftedPlaneW = dotWithLiftedPoint(normal, triangle.vertices[0], extent.z);
    const startDistance = dotProduct(normal, start) - liftedPlaneW, endDistance = dotProduct(normal, end) - liftedPlaneW;
    const time = startDistance / (startDistance - endDistance);
    if (time < 0 || time > 1 || (earliest !== null && time >= earliest.time)) continue;
    const hitPoint = { x: start.x + delta.x * time, y: start.y + delta.y * time, z: start.z + delta.z * time };
    const insideEdges = triangle.outwardEdgeNormals.every((edgeNormal, edgeIndex) =>
      dotWithOffsetFromLiftedVertex(edgeNormal, hitPoint, triangle.vertices[edgeIndex]!, extent.z) <= extent.x);
    if (insideEdges) earliest = { time, localNormal: normal };
  }
  return earliest;
}

export function sweepTerrainQuads<Quad extends TerrainSweepQuad>(quadAt: (column: number, row: number) => Quad | null, steps: readonly TerrainQuadStep[],
  start: Vector3, end: Vector3, extent: Vector3, rules: MovementNativeRules): TerrainQuadSweepHit<Quad> | null {
  const stepRadius = Math.abs(extent.x);
  let earliest: TerrainQuadSweepHit<Quad> | null = null, firstHitStepIndex: number | null = null;
  for (const { stepIndex, quads } of steps) {
    if (firstHitStepIndex !== null && Math.abs(stepIndex - firstHitStepIndex) > stepRadius) break;
    for (const { column, row } of quads) {
      const quad = quadAt(column, row);
      if (quad === null) continue;
      const hit = earliestQuadTriangleHit(quad, start, end, extent, rules);
      if (hit === null) continue;
      firstHitStepIndex ??= stepIndex;
      if (earliest === null || hit.time < earliest.time) earliest = { time: hit.time, localNormal: hit.localNormal, quad };
    }
  }
  return earliest;
}
