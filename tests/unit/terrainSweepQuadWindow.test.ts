import { describe, expect, it } from "vitest";
import type { CollisionCell, CollisionTerrain } from "../../src/scene/world/movement/core/collisionCell";
import { traceTerrainWindow } from "../../src/scene/world/movement/core/terrainWindow";
import { terrainWindowPlacement } from "../../src/scene/world/movement/core/terrainWindowPlacement";
import { createTerrainWindowVertices } from "../../src/scene/world/movement/core/terrainWindowVertices";
import { terrainQuadSteps, type TerrainQuadGrid } from "../../src/scene/world/movement/core/terrainSweepQuadWindow";
import { committedMovementRules } from "../fixtures/movement/movementCollisionFixtures";

const quadsPerSide = 8;
const flatHeight = 32767;
const flatGrid: TerrainQuadGrid = { quadColumns: quadsPerSide, quadRows: quadsPerSide };

function flatTerrain(): CollisionTerrain {
  const vertexCount = (quadsPerSide + 1) * (quadsPerSide + 1), quadCount = quadsPerSide * quadsPerSide;
  return {
    location: [0, 0, 0], terrainScale: [1, 1, 256], heightmapWidth: 2 * quadsPerSide, heightmapHeight: 2 * quadsPerSide,
    firstColumn: 0, firstRow: 0, columns: quadsPerSide + 1, rows: quadsPerSide + 1,
    heights: new Uint32Array(vertexCount).fill(flatHeight), quadVisibility: new Uint8Array(quadCount).fill(1), edgeTurn: new Uint8Array(quadCount),
    windowBorderEdgeTurn: { status: "served", lastColumn: new Uint8Array(0), lastRow: new Uint8Array(0) },
  };
}

function flatTerrainWindow() {
  const terrain = flatTerrain();
  const cell: CollisionCell = { cellId: "90_90/chunk-0-0", tileId: "90_90", staticMeshes: [], placements: [], terrain, movers: [] };
  return createTerrainWindowVertices(terrainWindowPlacement("90_90", { x: terrain.location[0], y: terrain.location[1] }, terrain), [cell]);
}

describe("terrain window quad loop (SM-2 R7, Engine.dll 4dd2f63c LineCheck 0x107229db..0x10722e8a)", () => {
  it("tests exactly the one quad under a vertical probe, whatever its radius", () => {
    expect(terrainQuadSteps(flatGrid, { x: 4.5, y: 4.5 }, { x: 4.5, y: 4.5 }, 1.5)).toEqual([{ stepIndex: 4, quads: [{ column: 4, row: 4 }] }]);
  });

  it("truncates and clamps start and end to quads 0 through HX - 2 per axis", () => {
    expect(terrainQuadSteps(flatGrid, { x: -20, y: -0.5 }, { x: -20, y: -0.5 }, 0)).toEqual([{ stepIndex: 0, quads: [{ column: 0, row: 0 }] }]);
    expect(terrainQuadSteps(flatGrid, { x: 30, y: 7.9 }, { x: 30, y: 7.9 }, 0)).toEqual([{ stepIndex: 7, quads: [{ column: 7, row: 7 }] }]);
  });

  it("steps along X from the start quad to the end quad and widens each step's row range by the radius around the ray inside that step", () => {
    expect(terrainQuadSteps(flatGrid, { x: 0.5, y: 0.5 }, { x: 2.5, y: 1.5 }, 0)).toEqual([
      { stepIndex: 0, quads: [{ column: 0, row: 0 }] },
      { stepIndex: 1, quads: [{ column: 1, row: 0 }, { column: 1, row: 1 }] },
      { stepIndex: 2, quads: [{ column: 2, row: 1 }] },
    ]);
    expect(terrainQuadSteps(flatGrid, { x: 3.5, y: 3.5 }, { x: 2.5, y: 3.5 }, 0.6)).toEqual([
      { stepIndex: 3, quads: [{ column: 3, row: 2 }, { column: 3, row: 3 }, { column: 3, row: 4 }] },
      { stepIndex: 2, quads: [{ column: 2, row: 2 }, { column: 2, row: 3 }, { column: 2, row: 4 }] },
    ]);
  });

  it("steps along Y only when the start and end quads share a column", () => {
    expect(terrainQuadSteps(flatGrid, { x: 5.2, y: 6.5 }, { x: 5.4, y: 4.5 }, 0)).toEqual([
      { stepIndex: 6, quads: [{ column: 5, row: 6 }] },
      { stepIndex: 5, quads: [{ column: 5, row: 5 }] },
      { stepIndex: 4, quads: [{ column: 5, row: 4 }] },
    ]);
  });

  it("hits a vertical box sweep in the quad under its centre and not in a neighbour whose widened triangle also holds it", () => {
    const hit = traceTerrainWindow(flatTerrainWindow(), { start: { x: -3.5, y: -3.5, z: 10 }, end: { x: -3.5, y: -3.5, z: -10 }, extent: { x: 1.5, y: 1.5, z: 0 } },
      committedMovementRules());
    expect(hit).toMatchObject({ time: 0.5, normal: { x: 0, y: 0, z: 1 }, quad: { tileId: "90_90", cellId: "90_90/chunk-0-0", cellQuadIndex: 4 * quadsPerSide + 4 } });
  });
});
