import type { Vector3 } from "../../../../shared/math/vector3";
import { seamlessTileIdOf } from "../../../../shared/seamlessMapIndex";
import type { CollisionBspTree, CollisionCell, CollisionTile } from "./collisionCell";
import { chunkOwnsPosition, type ChunkOwnershipRectangle } from "./collisionCellOwnership";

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

export type CollisionReadiness = "ready" | "cell-not-resident" | "no-collision-cell";

export interface CollisionLevelScope {
  readonly ownerTileId: string;
  readonly attachedTileIds: readonly string[];
  readonly anchor: CollisionHorizontalPosition;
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
  collisionReadiness(position: CollisionHorizontalPosition): CollisionReadiness;
  setCollisionTile(tile: CollisionTile): void;
  collisionTile(tileId: string): CollisionTile | null;
  bspPointBounds(): CollisionPointBounds | null;
  residentCells(): readonly CollisionCell[];
  residentTiles(): readonly CollisionTile[];
  inspection(): CollisionWorldInspection;
  clear(): void;
}

export const terrainTraceSlidingTerrainGap = "terrain-trace-sliding-terrain-unported";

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

const sameOwnership = (left: ChunkOwnershipRectangle | null, right: ChunkOwnershipRectangle | null) => left === null || right === null ? left === right
  : left.minimumX === right.minimumX && left.minimumY === right.minimumY && left.maximumX === right.maximumX && left.maximumY === right.maximumY;

export function createCollisionWorld(): CollisionWorld {
  const ownershipsByCellId = new Map<string, ChunkOwnershipRectangle | null>();
  const cellsByCellId = new Map<string, CollisionCell>();
  const tilesByTileId = new Map<string, CollisionTile>();
  let revision = 0, scope: CollisionLevelScope | null = null;
  let scopeTileIds: ReadonlySet<string> | null = null, ownerTileIds: ReadonlySet<string> | null = null;

  const tileHasResidentCell = (tileId: string) => [...cellsByCellId.values()].some(cell => cell.tileId === tileId);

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
      scope = nextScope === null ? null
        : { ownerTileId: nextScope.ownerTileId, attachedTileIds: [...nextScope.attachedTileIds], anchor: { x: nextScope.anchor.x, y: nextScope.anchor.y } };
      scopeTileIds = scope === null ? null : new Set([scope.ownerTileId, ...scope.attachedTileIds]);
      ownerTileIds = scope === null ? null : new Set([scope.ownerTileId]);
      revision += 1;
    },
    levelScope: () => scope,
    levelScopeTileIds: () => scopeTileIds,
    levelOwnerTileIds: () => ownerTileIds,
    collisionReadiness(position) {
      if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) throw new CollisionWorldError("collisionReadiness needs a finite source-unit position.");
      for (const [cellId, ownership] of ownershipsByCellId) {
        if (chunkOwnsPosition(ownership, position.x, position.y)) return cellsByCellId.has(cellId) ? "ready" : "cell-not-resident";
      }
      return scopeTileIds !== null && scopeTileIds.has(seamlessTileIdOf(position.x, position.y)) ? "cell-not-resident" : "no-collision-cell";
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
      return { requiredCellCount: ownershipsByCellId.size, residentCellCount: cellsByCellId.size, missingCellIds, revision, levelScope: scope,
        gaps: scope === null ? [] : [terrainTraceSlidingTerrainGap] };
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
