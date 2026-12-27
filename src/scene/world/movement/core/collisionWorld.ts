import type { Vector3 } from "../../../../shared/math/vector3";
import { seamlessTileIdOf } from "../../../../shared/seamlessMapIndex";
import type { CollisionBspTree, CollisionCell, CollisionTerrainPlacement, CollisionTile } from "./collisionCell";
import { chunkOwnsPosition, type ChunkOwnershipRectangle } from "./collisionCellOwnership";
import {
  terrainWindowBorderQuadEdgeBitUnservedGap, terrainWindowPlacement, terrainWindowQuadCentreAt, terrainWindowQuadCornersAt, terrainWindowVertexTile,
  tileSeamNamedGaps, type TerrainWindowPlacement,
} from "./terrainWindowPlacement";
import { terrainWindowVertexHasResidentCell } from "./terrainWindowVertices";

export class CollisionWorldError extends Error {
  constructor(message: string) {
    super(`Collision world: ${message}`);
    this.name = "CollisionWorldError";
  }
}

export interface CollisionCellFootprint {
  readonly minimumX: number;
  readonly minimumY: number;
  readonly maximumX: number;
  readonly maximumY: number;
}

export interface CollisionHorizontalPosition {
  readonly x: number;
  readonly y: number;
}

export const terrainWindowNeighbourPendingPrefix = "terrain-window-neighbour-pending:";
export const terrainWindowNeighbourUnavailablePrefix = "terrain-window-neighbour-unavailable:";
export const terrainWindowNeighbourDetachedPrefix = "terrain-window-neighbour-detached:";
export const terrainWindowCellNotRequiredPrefix = "terrain-window-cell-not-required:";

export type CollisionHoldReadiness = "cell-not-resident" | "no-collision-cell"
  | `${typeof terrainWindowNeighbourPendingPrefix}${string}` | `${typeof terrainWindowCellNotRequiredPrefix}${string}`;

export type CollisionReadiness = "ready" | CollisionHoldReadiness
  | `${typeof terrainWindowNeighbourUnavailablePrefix}${string}` | `${typeof terrainWindowNeighbourDetachedPrefix}${string}`;

export interface CollisionLevelCell {
  readonly cellId: string;
  readonly tileId: string;
  readonly ownership: ChunkOwnershipRectangle | null;
}

export interface CollisionLevelScope {
  readonly ownerTileId: string;
  readonly attachedTileIds: readonly string[];
  readonly anchor: CollisionHorizontalPosition;
  readonly mainTerrain: CollisionTerrainPlacement;
  readonly pendingTileIds: readonly string[];
  readonly unavailableTileIds: readonly string[];
  readonly detachedTileIds: readonly string[];
  readonly terrainOutsideTileIds: readonly string[];
  readonly levelCells: readonly CollisionLevelCell[];
}

export interface CollisionPointBounds {
  readonly minimum: Vector3;
  readonly maximum: Vector3;
}

export interface CollisionWorldInspection {
  readonly requiredCellCount: number;
  readonly residentCellCount: number;
  readonly missingCellIds: readonly string[];
  readonly revision: number;
  readonly levelScope: CollisionLevelScope | null;
  readonly gaps: readonly string[];
}

export interface CollisionWorld {
  requireCell(cellId: string, ownership: ChunkOwnershipRectangle | null): void;
  addCell(cellId: string, cell: CollisionCell): void;
  removeCell(cellId: string): void;
  setLevelScope(scope: CollisionLevelScope | null): void;
  levelScope(): CollisionLevelScope | null;
  levelScopeTileIds(): ReadonlySet<string> | null;
  levelOwnerTileIds(): ReadonlySet<string> | null;
  terrainWindowPlacement(): TerrainWindowPlacement | null;
  revision(): number;
  collisionReadiness(position: CollisionHorizontalPosition): CollisionReadiness;
  setCollisionTile(tile: CollisionTile): void;
  collisionTile(tileId: string): CollisionTile | null;
  bspPointBounds(): CollisionPointBounds | null;
  residentCells(): readonly CollisionCell[];
  residentTiles(): readonly CollisionTile[];
  inspection(): CollisionWorldInspection;
  clear(): void;
}

export function singleTileLevelScope(tileId: string, mainTerrain: CollisionTerrainPlacement, anchor: CollisionHorizontalPosition,
  levelCells: readonly CollisionLevelCell[]): CollisionLevelScope {
  return { ownerTileId: tileId, attachedTileIds: [], anchor, mainTerrain, pendingTileIds: [], unavailableTileIds: [], detachedTileIds: [],
    terrainOutsideTileIds: levelCells.some(cell => cell.ownership === null) ? [tileId] : [], levelCells };
}

const compareIdentifiers = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
const pointBoundsByBspTree = new WeakMap<CollisionBspTree, CollisionPointBounds | null>();

function pointBoundsOfBspTree(tree: CollisionBspTree): CollisionPointBounds | null {
  const cached = pointBoundsByBspTree.get(tree);
  if (cached !== undefined) return cached;
  const minimum = { x: Infinity, y: Infinity, z: Infinity }, maximum = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (let pointStart = 0; pointStart + 2 < tree.points.length; pointStart += 3) {
    const x = tree.points[pointStart]!, y = tree.points[pointStart + 1]!, z = tree.points[pointStart + 2]!;
    minimum.x = Math.min(minimum.x, x); minimum.y = Math.min(minimum.y, y); minimum.z = Math.min(minimum.z, z);
    maximum.x = Math.max(maximum.x, x); maximum.y = Math.max(maximum.y, y); maximum.z = Math.max(maximum.z, z);
  }
  const bounds = tree.points.length < 3 ? null : { minimum, maximum };
  pointBoundsByBspTree.set(tree, bounds);
  return bounds;
}

export function enclosingPointBounds(boundsList: readonly CollisionPointBounds[]): CollisionPointBounds | null {
  if (boundsList.length === 0) return null;
  const extremeCorner = (side: keyof CollisionPointBounds, extreme: (...values: number[]) => number): Vector3 => ({
    x: extreme(...boundsList.map(bounds => bounds[side].x)), y: extreme(...boundsList.map(bounds => bounds[side].y)), z: extreme(...boundsList.map(bounds => bounds[side].z)),
  });
  return { minimum: extremeCorner("minimum", Math.min), maximum: extremeCorner("maximum", Math.max) };
}

function requireCellId(cellId: unknown, operation: string): asserts cellId is string {
  if (typeof cellId !== "string" || cellId.length === 0) throw new CollisionWorldError(`${operation} needs a non-empty cell id, not ${JSON.stringify(cellId)}.`);
}

function validOwnership(cellId: string, ownership: ChunkOwnershipRectangle | null): ChunkOwnershipRectangle | null {
  if (ownership === null) return null;
  const { minimumX, minimumY, maximumX, maximumY } = ownership;
  if (![minimumX, minimumY, maximumX, maximumY].every(Number.isSafeInteger)) {
    throw new CollisionWorldError(`cell ${cellId} ownership must hold integer source units.`);
  }
  if (!(minimumX < maximumX && minimumY < maximumY)) throw new CollisionWorldError(`cell ${cellId} ownership is empty or inverted.`);
  return { minimumX, minimumY, maximumX, maximumY };
}

const copiedLevelScope = (scope: CollisionLevelScope): CollisionLevelScope => ({
  ownerTileId: scope.ownerTileId, attachedTileIds: [...scope.attachedTileIds], anchor: { x: scope.anchor.x, y: scope.anchor.y }, mainTerrain: scope.mainTerrain,
  pendingTileIds: [...scope.pendingTileIds], unavailableTileIds: [...scope.unavailableTileIds], detachedTileIds: [...scope.detachedTileIds],
  terrainOutsideTileIds: [...scope.terrainOutsideTileIds], levelCells: [...scope.levelCells],
});

const sameOwnership = (left: ChunkOwnershipRectangle | null, right: ChunkOwnershipRectangle | null) => left === null || right === null ? left === right
  : left.minimumX === right.minimumX && left.minimumY === right.minimumY && left.maximumX === right.maximumX && left.maximumY === right.maximumY;

export function createCollisionWorld(): CollisionWorld {
  const ownershipsByCellId = new Map<string, ChunkOwnershipRectangle | null>();
  const cellsByCellId = new Map<string, CollisionCell>();
  const tilesByTileId = new Map<string, CollisionTile>();
  let revision = 0, scope: CollisionLevelScope | null = null, placement: TerrainWindowPlacement | null = null;
  let scopeTileIds: ReadonlySet<string> | null = null, ownerTileIds: ReadonlySet<string> | null = null;

  const tileHasResidentCell = (tileId: string) => [...cellsByCellId.values()].some(cell => cell.tileId === tileId);
  const requiredCellReadiness = (position: CollisionHorizontalPosition): CollisionReadiness | null => {
    for (const [cellId, ownership] of ownershipsByCellId) {
      if (chunkOwnsPosition(ownership, position.x, position.y)) return cellsByCellId.has(cellId) ? "ready" : "cell-not-resident";
    }
    return null;
  };
  const neighbourReadiness = (levelScope: CollisionLevelScope, tileId: string): CollisionReadiness | null => {
    if (levelScope.unavailableTileIds.includes(tileId)) return `${terrainWindowNeighbourUnavailablePrefix}${tileId}`;
    if (levelScope.pendingTileIds.includes(tileId)) return `${terrainWindowNeighbourPendingPrefix}${tileId}`;
    if (levelScope.detachedTileIds.includes(tileId)) return `${terrainWindowNeighbourDetachedPrefix}${tileId}`;
    return null;
  };
  const levelReadiness = (levelScope: CollisionLevelScope, admittedTileIds: ReadonlySet<string>, windowPlacement: TerrainWindowPlacement,
    position: CollisionHorizontalPosition): CollisionReadiness => {
    const positionTileId = seamlessTileIdOf(position.x, position.y);
    if (admittedTileIds.has(positionTileId) && levelScope.terrainOutsideTileIds.includes(positionTileId)) {
      return tilesByTileId.has(positionTileId) ? "ready" : "cell-not-resident";
    }
    const quadCorners = terrainWindowQuadCornersAt(windowPlacement, position.x, position.y);
    for (const corner of quadCorners) {
      const vertexTileId = terrainWindowVertexTile(windowPlacement, corner.windowColumn, corner.windowRow)?.tileId;
      const neighbour = vertexTileId === undefined || admittedTileIds.has(vertexTileId) ? null : neighbourReadiness(levelScope, vertexTileId);
      if (neighbour !== null) return neighbour;
    }
    if (requiredCellReadiness(terrainWindowQuadCentreAt(windowPlacement, position.x, position.y)) === "cell-not-resident") return "cell-not-resident";
    const cornerAwaitsRequiredCell = quadCorners.some(corner => requiredCellReadiness(corner) === "cell-not-resident"
      && !terrainWindowVertexHasResidentCell(windowPlacement, cellsByCellId.values(), admittedTileIds, corner.windowColumn, corner.windowRow));
    if (cornerAwaitsRequiredCell) return "cell-not-resident";
    const required = requiredCellReadiness(position);
    if (required !== null) return required;
    const levelCell = levelScope.levelCells.find(cell => chunkOwnsPosition(cell.ownership, position.x, position.y));
    return levelCell === undefined ? "no-collision-cell" : `${terrainWindowCellNotRequiredPrefix}${levelCell.cellId}`;
  };

  return {
    requireCell(cellId, ownership) {
      requireCellId(cellId, "requireCell");
      const requiredOwnership = validOwnership(cellId, ownership);
      if (ownershipsByCellId.has(cellId)) {
        if (!sameOwnership(ownershipsByCellId.get(cellId)!, requiredOwnership)) throw new CollisionWorldError(`cell ${cellId} is already required with a different ownership.`);
        return;
      }
      ownershipsByCellId.set(cellId, requiredOwnership);
      revision += 1;
    },
    addCell(cellId, cell) {
      requireCellId(cellId, "addCell");
      if (!ownershipsByCellId.has(cellId)) throw new CollisionWorldError(`cell ${cellId} was never required.`);
      if (cellsByCellId.has(cellId)) throw new CollisionWorldError(`cell ${cellId} is already resident.`);
      if (cell.cellId !== cellId) throw new CollisionWorldError(`cell ${cellId} was given the decoded cell ${cell.cellId}.`);
      cellsByCellId.set(cellId, cell);
      revision += 1;
    },
    removeCell(cellId) {
      requireCellId(cellId, "removeCell");
      if (!ownershipsByCellId.has(cellId)) throw new CollisionWorldError(`cell ${cellId} is not known.`);
      const removedCell = cellsByCellId.get(cellId);
      ownershipsByCellId.delete(cellId);
      cellsByCellId.delete(cellId);
      if (removedCell !== undefined && !tileHasResidentCell(removedCell.tileId)) tilesByTileId.delete(removedCell.tileId);
      revision += 1;
    },
    setLevelScope(nextScope) {
      scope = nextScope === null ? null : copiedLevelScope(nextScope);
      placement = scope === null ? null : terrainWindowPlacement(scope.ownerTileId, scope.anchor, scope.mainTerrain);
      scopeTileIds = scope === null ? null : new Set([scope.ownerTileId, ...scope.attachedTileIds]);
      ownerTileIds = scope === null ? null : new Set([scope.ownerTileId]);
      revision += 1;
    },
    levelScope: () => scope,
    levelScopeTileIds: () => scopeTileIds,
    levelOwnerTileIds: () => ownerTileIds,
    terrainWindowPlacement: () => placement,
    revision: () => revision,
    collisionReadiness(position) {
      if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) throw new CollisionWorldError("collisionReadiness needs a finite source-unit position.");
      if (scope === null || scopeTileIds === null || placement === null) return requiredCellReadiness(position) ?? "no-collision-cell";
      return levelReadiness(scope, scopeTileIds, placement, position);
    },
    setCollisionTile(tile) {
      const { tileId } = tile;
      if (typeof tileId !== "string" || tileId.length === 0) throw new CollisionWorldError("setCollisionTile needs a non-empty tile id.");
      if (tilesByTileId.has(tileId)) throw new CollisionWorldError(`tile ${tileId} already holds its collision tile.`);
      if (!tileHasResidentCell(tileId)) throw new CollisionWorldError(`tile ${tileId} has no resident cell to hold its collision tile.`);
      tilesByTileId.set(tileId, tile);
      revision += 1;
    },
    collisionTile(tileId) {
      return tilesByTileId.get(tileId) ?? null;
    },
    bspPointBounds() {
      return enclosingPointBounds([...tilesByTileId.values()].flatMap(tile => pointBoundsOfBspTree(tile.bspTree) ?? []));
    },
    residentCells() {
      return [...cellsByCellId.keys()].sort(compareIdentifiers).map(cellId => cellsByCellId.get(cellId)!);
    },
    residentTiles() {
      return [...tilesByTileId.keys()].sort(compareIdentifiers).map(tileId => tilesByTileId.get(tileId)!);
    },
    inspection() {
      const missingCellIds = [...ownershipsByCellId.keys()].filter(cellId => !cellsByCellId.has(cellId)).sort(compareIdentifiers);
      const windowBorderUnservedGaps = [...cellsByCellId.keys()].sort(compareIdentifiers)
        .filter(cellId => cellsByCellId.get(cellId)!.terrain?.windowBorderEdgeTurn.status === "unserved")
        .map(cellId => `${terrainWindowBorderQuadEdgeBitUnservedGap}:${cellId}`);
      return { requiredCellCount: ownershipsByCellId.size, residentCellCount: cellsByCellId.size, missingCellIds, revision, levelScope: scope,
        gaps: [...(scope === null ? [] : [...tileSeamNamedGaps, ...scope.detachedTileIds.map(tileId => `${terrainWindowNeighbourDetachedPrefix}${tileId}`)]),
          ...windowBorderUnservedGaps] };
    },
    clear() {
      if (ownershipsByCellId.size === 0) return;
      ownershipsByCellId.clear();
      cellsByCellId.clear();
      tilesByTileId.clear();
      revision += 1;
    },
  };
}
