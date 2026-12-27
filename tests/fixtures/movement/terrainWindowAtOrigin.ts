import type { CollisionCell, CollisionTerrainPlacement } from "../../../src/scene/world/movement/core/collisionCell";
import type { CollisionHorizontalPosition } from "../../../src/scene/world/movement/core/collisionWorld";
import { terrainWindowPlacement } from "../../../src/scene/world/movement/core/terrainWindowPlacement";
import { createTerrainWindowVertices, type TerrainWindowVertices } from "../../../src/scene/world/movement/core/terrainWindowVertices";

const halfTerrainWindowOf = (terrain: CollisionTerrainPlacement): CollisionHorizontalPosition =>
  ({ x: terrain.terrainScale[0] * Math.floor(terrain.heightmapWidth / 2), y: terrain.terrainScale[1] * Math.floor(terrain.heightmapHeight / 2) });

export function terrainWindowAnchorOfOrigin(mainTerrain: CollisionTerrainPlacement, origin: readonly [number, number]): CollisionHorizontalPosition {
  const halfWindow = halfTerrainWindowOf(mainTerrain);
  return { x: origin[0] + halfWindow.x, y: origin[1] + halfWindow.y };
}

export const terrainWindowAtOrigin = (mainTileId: string, mainTerrain: CollisionTerrainPlacement, origin: readonly [number, number],
  cells: readonly CollisionCell[]): TerrainWindowVertices =>
  createTerrainWindowVertices(terrainWindowPlacement(mainTileId, terrainWindowAnchorOfOrigin(mainTerrain, origin), mainTerrain), cells);
