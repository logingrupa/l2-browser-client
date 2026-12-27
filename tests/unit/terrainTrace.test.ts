import { describe, expect, it } from "vitest";
import { float32Vector, type Vector3 } from "../../src/shared/math/vector3";
import type { CollisionSweep } from "../../src/scene/world/movement/core/collisionTrace";
import { sweepTerrainQuads, terrainFrame, terrainLocalToWorld, terrainQuadTriangles, type TerrainSweepQuad } from "../../src/scene/world/movement/core/terrainTrace";
import { committedMovementRules } from "../fixtures/movement/movementCollisionFixtures";
import { sm1TerrainScale } from "../fixtures/movement/sm1TerrainWindowFixtures";
import { sm3SeamPlaneSteps } from "../fixtures/movement/sm3SeamPlaneFixtures";

const rules = committedMovementRules();
const frame = terrainFrame({ location: [0, 0, 0], terrainScale: sm1TerrainScale, heightmapWidth: 256, heightmapHeight: 256 });
const terrainBackoffDistance = rules.backoff.terrain.kind === "fixed-distance" ? rules.backoff.terrain.distance : Number.NaN;
const [extentX, extentY] = sm3SeamPlaneSteps[0]!.extent;
const probeExtent: Vector3 = { x: extentX, y: extentY, z: 0 };
const insideSecondTriangle = { x: 0.25, y: 0.75 };
const secondTriangleWeightOfCorner01 = insideSecondTriangle.y - insideSecondTriangle.x;

function edgeTurnZeroQuadWithCorner01Raised(secondPlaneNearerBy: number): TerrainSweepQuad {
  const floorHeight = frame.origin.z, corner01Raise = secondPlaneNearerBy / secondTriangleWeightOfCorner01 / frame.scale.z;
  return {
    triangles: terrainQuadTriangles({
      corner00: { x: 0, y: 0, z: floorHeight }, corner10: { x: 1, y: 0, z: floorHeight },
      corner01: { x: 0, y: 1, z: floorHeight + corner01Raise }, corner11: { x: 1, y: 1, z: floorHeight },
    }, frame, true, false),
  };
}

function verticalSweepThroughSecondTriangle(): CollisionSweep {
  const point = (z: number) => float32Vector(terrainLocalToWorld(frame, { ...insideSecondTriangle, z: frame.origin.z + z / frame.scale.z }));
  return { start: point(100), end: point(-100), extent: probeExtent };
}

function traceQuad(quad: TerrainSweepQuad) {
  return sweepTerrainQuads((column, row) => column === 0 && row === 0 ? quad : null, [{ stepIndex: 0, quads: [{ column: 0, row: 0 }] }],
    { frame, extent: probeExtent }, verticalSweepThroughSecondTriangle(), rules);
}

describe("terrain quad second triangle against the first triangle's pulled-back hit (REA SM-3, Engine.dll 0x10721b08)", () => {
  it("keeps the first triangle when the second plane point is nearer than the first plane point but not nearer than its pulled-back hit", () => {
    const hit = traceQuad(edgeTurnZeroQuadWithCorner01Raised(terrainBackoffDistance / 2));
    expect(hit).not.toBeNull();
    expect(hit!.normal).toEqual({ x: 0, y: 0, z: 1 });
  });

  it("takes the second triangle when its plane point is nearer than the first triangle's pulled-back hit", () => {
    const hit = traceQuad(edgeTurnZeroQuadWithCorner01Raised(terrainBackoffDistance * 2));
    expect(hit).not.toBeNull();
    expect(hit!.normal.y).toBeLessThan(0);
  });
});
