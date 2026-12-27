import { seamlessIndexInTable, seamlessIndexOfTileId, seamlessIndexTileId, type SeamlessMapIndex } from "../../../../shared/seamlessMapIndex";
import type { CollisionTerrainPlacement } from "./collisionCell";

export interface TerrainWindowHorizontalPosition {
  readonly x: number;
  readonly y: number;
}

export interface TerrainWindowPlacement {
  readonly mainTileId: string;
  readonly mainTileIndex: Readonly<SeamlessMapIndex>;
  readonly mainTerrain: CollisionTerrainPlacement;
  readonly origin: TerrainWindowHorizontalPosition;
  readonly originMainColumn: number;
  readonly originMainRow: number;
}

export interface TerrainWindowVertexTile {
  readonly tileId: string;
  readonly tileColumn: number;
  readonly tileRow: number;
}

export class TerrainWindowError extends Error {
  constructor(message: string) {
    super(`Terrain window: ${message}`);
    this.name = "TerrainWindowError";
  }
}

export const terrainWindowBorderQuadEdgeBitUnservedGap = "terrain-window-border-quad-edge-bit-unserved";
export const pawnCanJumpClassDefaultUnservedGap = "pawn-bcanjump-class-default-unserved";

export const tileSeamNamedGaps = [
  "terrain-window-neighbour-attach-timing-unmeasured",
  "native-adjust-terrain-corner-stall-not-reproduced",
  "native-purge-detaches-by-terrain-tile-not-reproduced",
  "seamless-slide-settle-one-call-earlier",
  "seamless-slide-corner-x-step-positive-phase-y-untested-live",
  "seamless-slide-corner-y-minus-negative-phase-x-untested-live",
  "seamless-slide-corner-y-plus-positive-phase-x-untested-live",
  "seamless-slide-anchor-tile-miss-untested-live",
  "terrain-window-absent-neighbour-other-sides-unverified",
  "terrain-window-multi-quad-loop-static-only",
  "terrain-trace-authored-bitmap-flag-callers-unstudied",
  "terrain-zero-extent-sector-test-unstudied",
  "terrain-window-teleport-reseed-unported",
  "terrain-trace-native-rounding-edge-turn-one-unverified",
  "terrain-trace-native-rounding-non-vertical-unverified",
  "terrain-trace-second-triangle-accept-path-unverified",
  pawnCanJumpClassDefaultUnservedGap,
] as const;

const heightmapColumnOfTerrainOrigin = (location: number, scale: number, size: number) => Math.fround(-location / scale) + Math.floor(size / 2);

export function terrainWindowPlacement(mainTileId: string, anchor: TerrainWindowHorizontalPosition, mainTerrain: CollisionTerrainPlacement): TerrainWindowPlacement {
  const [locationX, locationY] = mainTerrain.location, [scaleX, scaleY] = mainTerrain.terrainScale;
  const { heightmapWidth, heightmapHeight } = mainTerrain;
  const origin = {
    x: Math.fround(anchor.x - scaleX * Math.floor(heightmapWidth / 2)),
    y: Math.fround(anchor.y - scaleY * Math.floor(heightmapHeight / 2)),
  };
  const originMainColumn = origin.x / scaleX + heightmapColumnOfTerrainOrigin(locationX, scaleX, heightmapWidth);
  const originMainRow = origin.y / scaleY + heightmapColumnOfTerrainOrigin(locationY, scaleY, heightmapHeight);
  if (!Number.isSafeInteger(originMainColumn) || !Number.isSafeInteger(originMainRow)) {
    throw new TerrainWindowError(`origin ${origin.x}, ${origin.y} from anchor ${anchor.x}, ${anchor.y} does not lie on a ${mainTileId} heightmap vertex.`);
  }
  return { mainTileId, mainTileIndex: seamlessIndexOfTileId(mainTileId), mainTerrain, origin, originMainColumn, originMainRow };
}

export function terrainWindowVertexTile(placement: TerrainWindowPlacement, windowColumn: number, windowRow: number): TerrainWindowVertexTile | null {
  const { heightmapWidth, heightmapHeight } = placement.mainTerrain;
  const mainColumn = placement.originMainColumn + windowColumn, mainRow = placement.originMainRow + windowRow;
  const tileOffsetX = Math.floor(mainColumn / heightmapWidth), tileOffsetY = Math.floor(mainRow / heightmapHeight);
  const tileIndex = { x: placement.mainTileIndex.x + tileOffsetX, y: placement.mainTileIndex.y + tileOffsetY };
  if (!seamlessIndexInTable(tileIndex)) return null;
  return { tileId: seamlessIndexTileId(tileIndex), tileColumn: mainColumn - tileOffsetX * heightmapWidth, tileRow: mainRow - tileOffsetY * heightmapHeight };
}

interface TerrainWindowQuadIndex {
  readonly windowColumn: number;
  readonly windowRow: number;
}

function terrainWindowQuadIndexAt(placement: TerrainWindowPlacement, sourceX: number, sourceY: number): TerrainWindowQuadIndex {
  const [scaleX, scaleY] = placement.mainTerrain.terrainScale;
  return { windowColumn: Math.floor((sourceX - placement.origin.x) / scaleX), windowRow: Math.floor((sourceY - placement.origin.y) / scaleY) };
}

export function terrainWindowTileIdAt(placement: TerrainWindowPlacement, sourceX: number, sourceY: number): string | null {
  const { windowColumn, windowRow } = terrainWindowQuadIndexAt(placement, sourceX, sourceY);
  return terrainWindowVertexTile(placement, windowColumn, windowRow)?.tileId ?? null;
}

export function terrainWindowQuadCentreAt(placement: TerrainWindowPlacement, sourceX: number, sourceY: number): TerrainWindowHorizontalPosition {
  const [scaleX, scaleY] = placement.mainTerrain.terrainScale;
  const { windowColumn, windowRow } = terrainWindowQuadIndexAt(placement, sourceX, sourceY);
  return { x: placement.origin.x + (windowColumn + 0.5) * scaleX, y: placement.origin.y + (windowRow + 0.5) * scaleY };
}

export interface TerrainWindowQuadCorner extends TerrainWindowQuadIndex, TerrainWindowHorizontalPosition {}

export function terrainWindowQuadCornersAt(placement: TerrainWindowPlacement, sourceX: number, sourceY: number): readonly TerrainWindowQuadCorner[] {
  const [scaleX, scaleY] = placement.mainTerrain.terrainScale;
  const { windowColumn, windowRow } = terrainWindowQuadIndexAt(placement, sourceX, sourceY);
  return ([[0, 0], [1, 0], [0, 1], [1, 1]] as const).map(([columnStep, rowStep]) => {
    const cornerColumn = windowColumn + columnStep, cornerRow = windowRow + rowStep;
    return { windowColumn: cornerColumn, windowRow: cornerRow, x: placement.origin.x + cornerColumn * scaleX, y: placement.origin.y + cornerRow * scaleY };
  });
}
