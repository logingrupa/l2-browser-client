import {
  crossProduct, dotProduct, float32Difference, float32Scaled, float32Sum, float32Vector, normalizeVector, subtractVectors, type Vector3,
} from "../../../../shared/math/vector3";
import type { CollisionTerrainPlacement } from "./collisionCell";
import { negateVector, type CollisionSweep } from "./collisionTrace";
import type { MovementNativeRules } from "./movementRules";
import { safeNormal } from "./pawnBody";
import type { TerrainQuadStep } from "./terrainSweepQuadWindow";

export interface TerrainFrame {
  readonly origin: Vector3;
  readonly scale: Vector3;
}

type TriangleVertices = readonly [Vector3, Vector3, Vector3];

export interface TerrainTriangle {
  readonly visible: boolean;
  readonly vertices: TriangleVertices;
  readonly worldVertices: TriangleVertices;
  readonly outwardEdgeNormals: readonly [Vector3, Vector3, Vector3];
}

export type TerrainQuadTriangles = readonly [TerrainTriangle, TerrainTriangle];

export interface TerrainSweepQuad {
  readonly triangles: TerrainQuadTriangles;
}

export interface TerrainQuadSweepHit<Quad extends TerrainSweepQuad> {
  readonly time: number;
  readonly normal: Vector3;
  readonly quad: Quad;
}

export interface TerrainLocalSweepFrame {
  readonly frame: TerrainFrame;
  readonly extent: Vector3;
}

export interface TerrainTrianglePlaneHit {
  readonly normal: Vector3;
  readonly planeDistance: number;
  readonly endAlongNormal: number;
  readonly lineAlongNormal: number;
  readonly timeFromEnd: number;
  readonly planePoint: Vector3;
  readonly time: number;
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

function terrainTriangle(frame: TerrainFrame, visible: boolean, vertices: TriangleVertices): TerrainTriangle {
  const faceNormal = normalizeVector(crossProduct(subtractVectors(vertices[1], vertices[0]), subtractVectors(vertices[2], vertices[0])));
  const upNormal = faceNormal.z < 0 ? negateVector(faceNormal) : faceNormal;
  const outwardEdgeNormal = (edgeIndex: number) => {
    const edgeStart = vertices[edgeIndex]!, edgeEnd = vertices[(edgeIndex + 1) % 3]!, oppositeVertex = vertices[(edgeIndex + 2) % 3]!;
    const edgeNormal = crossProduct(subtractVectors(edgeEnd, edgeStart), upNormal);
    return dotProduct(edgeNormal, subtractVectors(oppositeVertex, edgeStart)) > 0 ? negateVector(edgeNormal) : edgeNormal;
  };
  const worldVertex = (vertex: Vector3) => float32Vector(terrainLocalToWorld(frame, vertex));
  return {
    visible, vertices, worldVertices: [worldVertex(vertices[0]), worldVertex(vertices[1]), worldVertex(vertices[2])],
    outwardEdgeNormals: [outwardEdgeNormal(0), outwardEdgeNormal(1), outwardEdgeNormal(2)],
  };
}

export function terrainQuadTriangles(corners: TerrainQuadCorners, frame: TerrainFrame, visible: boolean, edgeTurned: boolean): TerrainQuadTriangles {
  const { corner00, corner10, corner01, corner11 } = corners;
  return edgeTurned
    ? [terrainTriangle(frame, visible, [corner00, corner10, corner01]), terrainTriangle(frame, visible, [corner01, corner10, corner11])]
    : [terrainTriangle(frame, visible, [corner00, corner10, corner11]), terrainTriangle(frame, visible, [corner11, corner01, corner00])];
}

export function terrainTrianglePlaneHit(worldVertices: TriangleVertices, sweep: CollisionSweep, rules: MovementNativeRules): TerrainTrianglePlaneHit | null {
  const { start, end, extent } = sweep;
  const raisedByExtent = (vertex: Vector3): Vector3 => ({ x: vertex.x, y: vertex.y, z: Math.fround(vertex.z + extent.z) });
  const first = raisedByExtent(worldVertices[0]), second = raisedByExtent(worldVertices[1]), third = raisedByExtent(worldVertices[2]);
  const normal = safeNormal(float32Vector(crossProduct(float32Difference(second, first), float32Difference(third, first))), rules);
  const direction = float32Difference(end, start);
  if (Math.fround(dotProduct(direction, normal)) >= -Math.fround(rules.terrainMotionEpsilon)) return null;
  const planeDistance = Math.fround(normal.y * first.y + normal.x * first.x + normal.z * first.z);
  const line = float32Difference(start, end);
  const endAlongNormal = Math.fround(dotProduct(end, normal)), lineAlongNormal = Math.fround(dotProduct(normal, line));
  const timeFromEnd = Math.fround((planeDistance - endAlongNormal) / lineAlongNormal);
  const planePoint = float32Sum(end, float32Scaled(line, timeFromEnd));
  const time = Math.fround(Math.fround(dotProduct(float32Difference(planePoint, start), direction)) / Math.fround(dotProduct(direction, direction)));
  return { normal, planeDistance, endAlongNormal, lineAlongNormal, timeFromEnd, planePoint, time };
}

const dotWithOffsetFromLiftedVertex = (direction: Vector3, point: Vector3, vertex: Vector3, liftHeight: number): number =>
  direction.x * (point.x - vertex.x) + direction.y * (point.y - vertex.y) + direction.z * (point.z - (vertex.z + liftHeight));

function earliestQuadTriangleHit(quad: TerrainSweepQuad, local: TerrainLocalSweepFrame, sweep: CollisionSweep,
  rules: MovementNativeRules): TerrainTrianglePlaneHit | null {
  let earliest: TerrainTrianglePlaneHit | null = null;
  for (const triangle of quad.triangles) {
    if (!triangle.visible && rules.terrainHolesDropCollision) continue;
    const planeHit = terrainTrianglePlaneHit(triangle.worldVertices, sweep, rules);
    if (planeHit === null) continue;
    const { time } = planeHit;
    if (time < 0 || time > 1 || (earliest !== null && time >= earliest.time)) continue;
    const hitPoint = terrainWorldToLocal(local.frame, planeHit.planePoint);
    const insideEdges = triangle.outwardEdgeNormals.every((edgeNormal, edgeIndex) =>
      dotWithOffsetFromLiftedVertex(edgeNormal, hitPoint, triangle.vertices[edgeIndex]!, local.extent.z) <= local.extent.x);
    if (insideEdges) earliest = planeHit;
  }
  return earliest;
}

export function sweepTerrainQuads<Quad extends TerrainSweepQuad>(quadAt: (column: number, row: number) => Quad | null, steps: readonly TerrainQuadStep[],
  local: TerrainLocalSweepFrame, sweep: CollisionSweep, rules: MovementNativeRules): TerrainQuadSweepHit<Quad> | null {
  const stepRadius = Math.abs(local.extent.x);
  let earliest: TerrainQuadSweepHit<Quad> | null = null, firstHitStepIndex: number | null = null;
  for (const { stepIndex, quads } of steps) {
    if (firstHitStepIndex !== null && Math.abs(stepIndex - firstHitStepIndex) > stepRadius) break;
    for (const { column, row } of quads) {
      const quad = quadAt(column, row);
      if (quad === null) continue;
      const hit = earliestQuadTriangleHit(quad, local, sweep, rules);
      if (hit === null) continue;
      firstHitStepIndex ??= stepIndex;
      if (earliest === null || hit.time < earliest.time) earliest = { time: hit.time, normal: hit.normal, quad };
    }
  }
  return earliest;
}
