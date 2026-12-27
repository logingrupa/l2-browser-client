import type { Vector3 } from "../../../../shared/math/vector3";
import { solidTreeOverlapsBox, tileSolidCollisionTree, traceSolidTree, type SolidCollisionTree } from "./bspCollisionTrace";
import type { CollisionCell, CollisionCrossTileStatics, CollisionTile } from "./collisionCell";
import type { CollisionHitSource, CollisionPrimitive, CollisionSurroundings, CollisionSweep, PrimitiveSweepHit } from "./collisionTrace";
import type { CollisionWorld } from "./collisionWorld";
import { cylinderOverlapsBox, traceCylinder } from "./cylinderTrace";
import type { CollisionBackoffRule, MovementNativeRules } from "./movementRules";
import { staticMeshOverlapsBox, traceStaticMesh } from "./staticMeshTrace";
import { terrainWindowContactUnderBox, traceTerrainWindow, type TerrainWindowSweepHit } from "./terrainWindow";
import { createTerrainWindowVertices, type TerrainWindowVertices } from "./terrainWindowVertices";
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

interface WorldTerrainWindow {
  readonly revision: number;
  readonly vertices: TerrainWindowVertices | null;
  readonly primitiveByRules: WeakMap<MovementNativeRules, ResidentPrimitive>;
}

const cellFixedPrimitivesByRules = new WeakMap<MovementNativeRules, WeakMap<CollisionCell, readonly ResidentPrimitive[]>>();
const terrainWindowByWorld = new WeakMap<CollisionWorld, WorldTerrainWindow>();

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

function cellFixedPrimitives(cell: CollisionCell, rules: MovementNativeRules): readonly ResidentPrimitive[] {
  const fixedPrimitivesByCell = cellFixedPrimitivesByRules.get(rules) ?? new WeakMap<CollisionCell, readonly ResidentPrimitive[]>();
  cellFixedPrimitivesByRules.set(rules, fixedPrimitivesByCell);
  const cached = fixedPrimitivesByCell.get(cell);
  if (cached !== undefined) return cached;
  const { cellId, tileId } = cell;
  const fixedPrimitives = placementPrimitives(cell, rules,
    (placementIndex, exportIndex): CollisionPrimitive => ({ kind: "static-mesh", tileId, cellId, placementIndex, exportIndex }));
  fixedPrimitivesByCell.set(cell, fixedPrimitives);
  return fixedPrimitives;
}

function worldTerrainWindow(world: CollisionWorld): WorldTerrainWindow {
  const revision = world.revision(), cached = terrainWindowByWorld.get(world);
  if (cached !== undefined && cached.revision === revision) return cached;
  const placement = world.terrainWindowPlacement(), scopeTileIds = world.levelScopeTileIds();
  const vertices = placement === null || scopeTileIds === null ? null
    : createTerrainWindowVertices(placement, world.residentCells().filter(cell => scopeTileIds.has(cell.tileId)));
  const terrainWindow = { revision, vertices, primitiveByRules: new WeakMap<MovementNativeRules, ResidentPrimitive>() };
  terrainWindowByWorld.set(world, terrainWindow);
  return terrainWindow;
}

const terrainPrimitiveOf = (hit: TerrainWindowSweepHit): CollisionPrimitive =>
  ({ kind: "terrain", tileId: hit.quad.tileId, cellId: hit.quad.cellId, quadIndex: hit.quad.cellQuadIndex });

function terrainWindowPrimitive(world: CollisionWorld, rules: MovementNativeRules): ResidentPrimitive | null {
  const { vertices, primitiveByRules } = worldTerrainWindow(world);
  if (vertices === null) return null;
  const cached = primitiveByRules.get(rules);
  if (cached !== undefined) return cached;
  const primitive: ResidentPrimitive = {
    source: "terrain-heightmap", rayBackoff: rules.backoff.terrain, boxBackoff: rules.backoff.terrain,
    trace: sweep => {
      const hit = traceTerrainWindow(vertices, sweep, rules);
      return hit === null ? null : { time: hit.time, normal: hit.normal, primitive: terrainPrimitiveOf(hit) };
    },
    overlappedBy: (centre, extent) => {
      const contact = terrainWindowContactUnderBox(vertices, centre, extent, rules);
      return contact === null ? null : terrainPrimitiveOf(contact);
    },
  };
  primitiveByRules.set(rules, primitive);
  return primitive;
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

function cellPrimitives(cell: CollisionCell, surroundings: CollisionSurroundings, rules: MovementNativeRules): ResidentPrimitive[] {
  return [...cellFixedPrimitives(cell, rules), ...moverPrimitives(cell, surroundings, rules)];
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
  const cells = world.residentCells().filter(cell => levelTraced(cell.tileId)).flatMap(cell => cellPrimitives(cell, surroundings, rules));
  const terrain = terrainWindowPrimitive(world, rules);
  return [...tiles, ...cells, ...(terrain === null ? [] : [terrain]), ...pawns];
}
