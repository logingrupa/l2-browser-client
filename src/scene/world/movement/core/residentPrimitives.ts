import type { Vector3 } from "../../../../shared/math/vector3";
import { solidTreeOverlapsBox, tileSolidCollisionTree, traceSolidTree, type SolidCollisionTree } from "./bspCollisionTrace";
import type { CollisionCell, CollisionCrossTileStatics, CollisionTile } from "./collisionCell";
import type { CollisionHitSource, CollisionPrimitive, CollisionSurroundings, CollisionSweep, PrimitiveSweepHit } from "./collisionTrace";
import type { CollisionWorld } from "./collisionWorld";
import { cylinderOverlapsBox, traceCylinder } from "./cylinderTrace";
import type { CollisionBackoffRule, MovementNativeRules } from "./movementRules";
import { staticMeshOverlapsBox, traceStaticMesh } from "./staticMeshTrace";
import { terrainContactUnderBox, traceTerrain } from "./terrainTrace";
import { traceVolume, volumeOverlapsBox, volumeSolidCollisionTree } from "./volumeTrace";

export interface LocatedSweepHit extends PrimitiveSweepHit {
  readonly primitive: CollisionPrimitive;
}

export type ResidentTraceCoverage = "line" | "point";

export interface ResidentPrimitive {
  readonly source: CollisionHitSource;
  readonly rayBackoff: CollisionBackoffRule;
  readonly boxBackoff: CollisionBackoffRule;
  readonly solidTree?: SolidCollisionTree;
  trace(sweep: CollisionSweep): LocatedSweepHit | null;
  overlappedBy(centre: Vector3, extent: Vector3): CollisionPrimitive | null;
}

const locate = (hit: PrimitiveSweepHit | null, primitive: CollisionPrimitive): LocatedSweepHit | null => hit === null ? null : { ...hit, primitive };

interface CellFixedPrimitives {
  readonly placements: readonly ResidentPrimitive[];
  readonly terrain: readonly ResidentPrimitive[];
}

const cellFixedPrimitivesByRules = new WeakMap<MovementNativeRules, WeakMap<CollisionCell, CellFixedPrimitives>>();

const tileFixedPrimitivesByRules = new WeakMap<MovementNativeRules, WeakMap<CollisionTile, readonly ResidentPrimitive[]>>();

function buildTileFixedPrimitives(tile: CollisionTile, rules: MovementNativeRules): ResidentPrimitive[] {
  const { tileId } = tile, bspBackoff = { rayBackoff: rules.backoff.bspRay, boxBackoff: rules.backoff.bspBox };
  const solidTree = tileSolidCollisionTree(tileId, tile.bspTree, rules), treePrimitive: CollisionPrimitive = { kind: "bsp-tree", tileId };
  const tree: ResidentPrimitive = {
    source: "bsp-collision-tree", ...bspBackoff, solidTree,
    trace: sweep => locate(traceSolidTree(solidTree, sweep, rules), treePrimitive),
    overlappedBy: (centre, extent) => solidTreeOverlapsBox(solidTree, centre, extent, rules) ? treePrimitive : null,
  };
  const volumes = tile.volumes.flatMap((volume, volumeIndex): ResidentPrimitive[] => {
    if (volume.decision !== "blocking" || volume.nodes.length === 0) return [];
    const primitive: CollisionPrimitive = { kind: "volume", tileId, volumeIndex, exportIndex: volume.exportIndex }, owner = `tile ${tileId} volume ${volumeIndex}`;
    return [{
      source: "blocking-volume", ...bspBackoff, solidTree: volumeSolidCollisionTree(volume, owner, rules),
      trace: sweep => locate(traceVolume(volume, owner, sweep, rules), primitive),
      overlappedBy: (centre, extent) => volumeOverlapsBox(volume, owner, centre, extent, rules) ? primitive : null,
    }];
  });
  const crossTileStatics = placementPrimitives(tile.crossTileStatics, rules,
    (placementIndex, exportIndex): CollisionPrimitive => ({ kind: "cross-tile-static", tileId, placementIndex, exportIndex }));
  return [tree, ...volumes, ...crossTileStatics];
}

function tileFixedPrimitives(tile: CollisionTile, rules: MovementNativeRules): readonly ResidentPrimitive[] {
  const fixedPrimitivesByTile = tileFixedPrimitivesByRules.get(rules) ?? new WeakMap<CollisionTile, readonly ResidentPrimitive[]>();
  tileFixedPrimitivesByRules.set(rules, fixedPrimitivesByTile);
  const cached = fixedPrimitivesByTile.get(tile);
  if (cached !== undefined) return cached;
  const fixedPrimitives = buildTileFixedPrimitives(tile, rules);
  fixedPrimitivesByTile.set(tile, fixedPrimitives);
  return fixedPrimitives;
}

function placementPrimitives(statics: CollisionCrossTileStatics, rules: MovementNativeRules,
  primitiveOf: (placementIndex: number, exportIndex: number) => CollisionPrimitive): ResidentPrimitive[] {
  const meshBackoff = { rayBackoff: rules.backoff.staticMesh, boxBackoff: rules.backoff.staticMesh };
  return statics.placements.flatMap((placement, placementIndex): ResidentPrimitive[] => {
    if (placement.decision !== "slots" || placement.staticMeshIndex === null) return [];
    const mesh = statics.staticMeshes[placement.staticMeshIndex]!;
    const primitive = primitiveOf(placementIndex, placement.exportIndex);
    return [{
      source: "static-mesh-slots", ...meshBackoff,
      trace: sweep => locate(traceStaticMesh(mesh, placement.matrix, sweep, rules), primitive),
      overlappedBy: (centre, extent) => staticMeshOverlapsBox(mesh, placement.matrix, centre, extent) ? primitive : null,
    }];
  });
}

function buildCellFixedPrimitives(cell: CollisionCell, rules: MovementNativeRules): CellFixedPrimitives {
  const { cellId, tileId } = cell;
  const placements = placementPrimitives(cell, rules,
    (placementIndex, exportIndex): CollisionPrimitive => ({ kind: "static-mesh", tileId, cellId, placementIndex, exportIndex }));
  const terrain = cell.terrain;
  const terrains: ResidentPrimitive[] = terrain === null ? [] : [{
    source: "terrain-heightmap", rayBackoff: rules.backoff.terrain, boxBackoff: rules.backoff.terrain,
    trace: sweep => {
      const hit = traceTerrain(terrain, sweep, rules);
      return hit === null ? null : { time: hit.time, normal: hit.normal, primitive: { kind: "terrain", tileId, cellId, quadIndex: hit.quadIndex } };
    },
    overlappedBy: (centre, extent) => {
      const contact = terrainContactUnderBox(terrain, centre, extent, rules);
      return contact === null ? null : { kind: "terrain", tileId, cellId, quadIndex: contact.quadIndex };
    },
  }];
  return { placements, terrain: terrains };
}

function cellFixedPrimitives(cell: CollisionCell, rules: MovementNativeRules): CellFixedPrimitives {
  const fixedPrimitivesByCell = cellFixedPrimitivesByRules.get(rules) ?? new WeakMap<CollisionCell, CellFixedPrimitives>();
  cellFixedPrimitivesByRules.set(rules, fixedPrimitivesByCell);
  const cached = fixedPrimitivesByCell.get(cell);
  if (cached !== undefined) return cached;
  const fixedPrimitives = buildCellFixedPrimitives(cell, rules);
  fixedPrimitivesByCell.set(cell, fixedPrimitives);
  return fixedPrimitives;
}

function moverPrimitives(cell: CollisionCell, surroundings: CollisionSurroundings, rules: MovementNativeRules): ResidentPrimitive[] {
  const { cellId, tileId } = cell;
  return cell.movers.map((mover, moverIndex): ResidentPrimitive => {
    const mesh = cell.staticMeshes[mover.staticMeshIndex]!;
    const matrix = surroundings.moverStates?.get(mover.exportIndex) === "open" ? mover.openMatrix : mover.closedMatrix;
    const primitive: CollisionPrimitive = { kind: "mover", tileId, cellId, moverIndex, exportIndex: mover.exportIndex };
    return {
      source: mover.collisionSource, rayBackoff: rules.backoff.staticMesh, boxBackoff: rules.backoff.staticMesh,
      trace: sweep => locate(traceStaticMesh(mesh, matrix, sweep, rules), primitive),
      overlappedBy: (centre, extent) => staticMeshOverlapsBox(mesh, matrix, centre, extent) ? primitive : null,
    };
  });
}

function cellPrimitives(cell: CollisionCell, surroundings: CollisionSurroundings, rules: MovementNativeRules, levelTraced: boolean): ResidentPrimitive[] {
  const fixedPrimitives = cellFixedPrimitives(cell, rules);
  if (!levelTraced) return [...fixedPrimitives.terrain];
  return [...fixedPrimitives.placements, ...moverPrimitives(cell, surroundings, rules), ...fixedPrimitives.terrain];
}

function tracedLevelTileIds(world: CollisionWorld, coverage: ResidentTraceCoverage): ReadonlySet<string> | null {
  return coverage === "line" ? world.levelScopeTileIds() : world.levelOwnerTileIds();
}

export function residentPrimitives(world: CollisionWorld, surroundings: CollisionSurroundings, rules: MovementNativeRules,
  coverage: ResidentTraceCoverage): ResidentPrimitive[] {
  const tracedTileIds = tracedLevelTileIds(world, coverage);
  const levelTraced = (tileId: string) => tracedTileIds === null || tracedTileIds.has(tileId);
  const tiles = world.residentTiles().filter(tile => levelTraced(tile.tileId)).flatMap(tile => tileFixedPrimitives(tile, rules));
  const pawns = (surroundings.pawns ?? []).map((pawn, pawnIndex): ResidentPrimitive => {
    const primitive: CollisionPrimitive = { kind: "pawn", pawnIndex };
    return {
      source: "pawn-cylinder", rayBackoff: rules.backoff.pawnCylinder, boxBackoff: rules.backoff.pawnCylinder,
      trace: sweep => locate(traceCylinder(pawn, sweep, rules), primitive),
      overlappedBy: (centre, extent) => cylinderOverlapsBox(pawn, centre, extent) ? primitive : null,
    };
  });
  return [...tiles, ...world.residentCells().flatMap(cell => cellPrimitives(cell, surroundings, rules, levelTraced(cell.tileId))), ...pawns];
}
