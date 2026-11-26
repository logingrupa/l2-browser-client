import type { Vector3 } from "../../shared/math/vector3";
import type { PhysicsVolumeFog, PhysicsVolumeQueryFields, TilePhysicsVolumeRecords } from "./lighting/tilePhysicsVolumeRecords";
import { solidTreeHoldsPoint } from "./movement/core/bspCollisionTrace";
import type { CollisionTile, CollisionVolume } from "./movement/core/collisionCell";
import type { CollisionWorld } from "./movement/core/collisionWorld";
import type { MovementNativeRules } from "./movement/core/movementRules";
import { volumeSolidCollisionTree } from "./movement/core/volumeTrace";

export interface ViewPhysicsVolume {
  readonly tileId: string;
  readonly exportIndex: number | "spawned-default";
  readonly object: string | null;
  readonly priority: number;
  readonly fog: PhysicsVolumeFog;
}

interface ViewVolumeCandidate {
  readonly volume: ViewPhysicsVolume;
  readonly holdsPoint: (point: Vector3) => boolean;
}

interface ViewVolumeCandidates {
  readonly members: readonly ViewVolumeCandidate[];
  readonly unresolvedReasons: readonly string[];
}

export interface ViewTilePhysicsVolumes {
  readonly tileId: string;
  readonly seed: ViewPhysicsVolume | null;
  readonly seedUnresolvedReasons: readonly string[];
  readonly collisionTileAbsentReasons: readonly string[];
  readonly records: TilePhysicsVolumeRecords;
  readonly volumesByExportIndex: ReadonlyMap<number, ViewPhysicsVolume>;
  readonly candidatesByCollisionTile: WeakMap<CollisionTile, ViewVolumeCandidates>;
}

export interface ViewVolumeCollision {
  readonly world: Pick<CollisionWorld, "collisionTile">;
  readonly rules: MovementNativeRules;
}

export interface ViewPhysicsVolumeSelection {
  volume: ViewPhysicsVolume | null;
  unresolvedReasons: readonly string[];
  equalPriorityOrderAssumed: boolean;
}

export const viewPhysicsVolumeGaps = {
  collisionWorldAbsent: "fog-volume-collision-world-absent",
  collisionTileAbsentPrefix: "fog-volume-collision-tile-absent:",
  defaultUnresolvedPrefix: "fog-volume-default-unresolved:",
  candidateUnresolvedPrefix: "fog-volume-candidate-unresolved:",
  equalPriorityOrderAssumed: "fog-volume-equal-priority-order-assumed",
} as const;

const noReasons: readonly string[] = [];
const collisionWorldAbsentReasons: readonly string[] = [viewPhysicsVolumeGaps.collisionWorldAbsent];
const tileVolumesByRecords = new WeakMap<TilePhysicsVolumeRecords, Map<string, ViewTilePhysicsVolumes>>();

export function createViewPhysicsVolumeSelection(): ViewPhysicsVolumeSelection {
  return { volume: null, unresolvedReasons: noReasons, equalPriorityOrderAssumed: false };
}

function isCollisionMember(query: PhysicsVolumeQueryFields): boolean {
  return query.collideActors && query.blockNonZeroExtentTraces && !query.deleteMe;
}

function cylinderHoldsPoint(query: PhysicsVolumeQueryFields): (point: Vector3) => boolean {
  const { location, collisionRadius, collisionHeight } = query;
  const radiusSquared = collisionRadius * collisionRadius, heightSquared = collisionHeight * collisionHeight;
  return point => {
    const deltaX = Math.fround(point.x - location.x), deltaY = Math.fround(point.y - location.y), deltaZ = Math.fround(point.z - location.z);
    return deltaZ * deltaZ < heightSquared && deltaX * deltaX + deltaY * deltaY < radiusSquared;
  };
}

function seedOf(tileId: string, records: TilePhysicsVolumeRecords, volumesByExportIndex: ReadonlyMap<number, ViewPhysicsVolume>): ViewPhysicsVolume | string {
  const { levelDefault, spawnedDefault } = records;
  if (levelDefault.status === "cached") return volumesByExportIndex.get(levelDefault.exportIndex)!;
  if (levelDefault.status === "unresolved") return levelDefault.cause;
  if (spawnedDefault.status === "unresolved") return `spawned-field:${spawnedDefault.unresolvedField}`;
  return { tileId, exportIndex: "spawned-default", object: null, priority: spawnedDefault.priority, fog: spawnedDefault.fog };
}

function buildViewTilePhysicsVolumes(tileId: string, records: TilePhysicsVolumeRecords): ViewTilePhysicsVolumes {
  const volumesByExportIndex = new Map<number, ViewPhysicsVolume>();
  for (const volume of records.volumes) {
    if (volume.status === "resolved") volumesByExportIndex.set(volume.exportIndex,
      { tileId, exportIndex: volume.exportIndex, object: volume.object, priority: volume.query.priority, fog: volume.fog });
  }
  const seed = seedOf(tileId, records, volumesByExportIndex);
  const seedUnresolved = typeof seed === "string";
  return { tileId, records, volumesByExportIndex, candidatesByCollisionTile: new WeakMap(), seed: seedUnresolved ? null : seed,
    seedUnresolvedReasons: seedUnresolved ? [`${viewPhysicsVolumeGaps.defaultUnresolvedPrefix}${tileId}:${seed}`] : noReasons,
    collisionTileAbsentReasons: [`${viewPhysicsVolumeGaps.collisionTileAbsentPrefix}${tileId}`] };
}

export function viewTilePhysicsVolumesOf(tileId: string, records: TilePhysicsVolumeRecords): ViewTilePhysicsVolumes {
  const byTileId = tileVolumesByRecords.get(records) ?? new Map<string, ViewTilePhysicsVolumes>();
  tileVolumesByRecords.set(records, byTileId);
  const known = byTileId.get(tileId);
  if (known !== undefined) return known;
  const built = buildViewTilePhysicsVolumes(tileId, records);
  byTileId.set(tileId, built);
  return built;
}

interface TileVolumeEntry {
  readonly exportIndex: number;
  readonly collisionVolume: CollisionVolume | null;
  readonly collisionVolumeIndex: number;
}

function candidateHoldsPoint(entry: TileVolumeEntry, tileId: string, query: PhysicsVolumeQueryFields,
  rules: MovementNativeRules): ((point: Vector3) => boolean) | null {
  if (!query.hasBrush) return cylinderHoldsPoint(query);
  const { collisionVolume, collisionVolumeIndex } = entry;
  if (collisionVolume === null || collisionVolume.nodes.length === 0) return null;
  const tree = volumeSolidCollisionTree(collisionVolume, `tile ${tileId} volume ${collisionVolumeIndex}`, rules);
  return point => solidTreeHoldsPoint(tree, point);
}

function tileVolumeEntriesInExportOrder(records: TilePhysicsVolumeRecords, tile: CollisionTile): TileVolumeEntry[] {
  const collisionEntries: TileVolumeEntry[] = [];
  tile.volumes.forEach((collisionVolume, collisionVolumeIndex) => {
    if (collisionVolume.kind === "physics") collisionEntries.push({ exportIndex: collisionVolume.exportIndex, collisionVolume, collisionVolumeIndex });
  });
  const collisionExportIndices = new Set(collisionEntries.map(entry => entry.exportIndex));
  const recordOnlyEntries = records.volumes.filter(record => !collisionExportIndices.has(record.exportIndex))
    .map(record => ({ exportIndex: record.exportIndex, collisionVolume: null, collisionVolumeIndex: -1 }))
    .sort((left, right) => left.exportIndex - right.exportIndex);
  const merged: TileVolumeEntry[] = [];
  let collisionPosition = 0, recordOnlyPosition = 0;
  while (collisionPosition < collisionEntries.length || recordOnlyPosition < recordOnlyEntries.length) {
    const collisionEntry = collisionEntries[collisionPosition], recordOnlyEntry = recordOnlyEntries[recordOnlyPosition];
    const takeRecordOnly = recordOnlyEntry !== undefined && (collisionEntry === undefined || recordOnlyEntry.exportIndex < collisionEntry.exportIndex);
    if (takeRecordOnly) { merged.push(recordOnlyEntry); recordOnlyPosition += 1; }
    else { merged.push(collisionEntry!); collisionPosition += 1; }
  }
  return merged;
}

function buildCandidates(tileVolumes: ViewTilePhysicsVolumes, tile: CollisionTile, rules: MovementNativeRules): ViewVolumeCandidates {
  const { tileId, records, volumesByExportIndex } = tileVolumes;
  const recordsByExportIndex = new Map(records.volumes.map(record => [record.exportIndex, record]));
  const members: ViewVolumeCandidate[] = [], unresolvedReasons: string[] = [];
  const unresolved = (exportIndex: number, cause: string) => unresolvedReasons.push(`${viewPhysicsVolumeGaps.candidateUnresolvedPrefix}${tileId}:${exportIndex}:${cause}`);
  for (const entry of tileVolumeEntriesInExportOrder(records, tile)) {
    const record = recordsByExportIndex.get(entry.exportIndex);
    if (record === undefined) { unresolved(entry.exportIndex, "record-missing"); continue; }
    if (!record.levelActor) continue;
    if (record.status === "unresolved") { unresolved(entry.exportIndex, `field:${record.unresolvedField}`); continue; }
    if (!isCollisionMember(record.query)) continue;
    const holdsPoint = candidateHoldsPoint(entry, tileId, record.query, rules);
    if (holdsPoint === null) { unresolved(entry.exportIndex, "brush-unlinked"); continue; }
    members.push({ volume: volumesByExportIndex.get(entry.exportIndex)!, holdsPoint });
  }
  return { members, unresolvedReasons };
}

function candidatesOf(tileVolumes: ViewTilePhysicsVolumes, tile: CollisionTile, rules: MovementNativeRules): ViewVolumeCandidates {
  const known = tileVolumes.candidatesByCollisionTile.get(tile);
  if (known !== undefined) return known;
  const built = buildCandidates(tileVolumes, tile, rules);
  tileVolumes.candidatesByCollisionTile.set(tile, built);
  return built;
}

export function selectViewPhysicsVolume(tileVolumes: ViewTilePhysicsVolumes | null, collision: ViewVolumeCollision | null, point: Vector3 | null,
  selection: ViewPhysicsVolumeSelection): ViewPhysicsVolumeSelection {
  selection.equalPriorityOrderAssumed = false;
  selection.volume = null;
  selection.unresolvedReasons = noReasons;
  if (tileVolumes === null || point === null) return selection;
  if (collision === null) { selection.unresolvedReasons = collisionWorldAbsentReasons; return selection; }
  const seed = tileVolumes.seed;
  if (seed === null) { selection.unresolvedReasons = tileVolumes.seedUnresolvedReasons; return selection; }
  selection.volume = seed;
  const tile = collision.world.collisionTile(tileVolumes.tileId);
  if (tile === null) { selection.unresolvedReasons = tileVolumes.collisionTileAbsentReasons; return selection; }
  const candidates = candidatesOf(tileVolumes, tile, collision.rules);
  let best = seed, tied = false;
  for (const candidate of candidates.members) {
    if (!candidate.holdsPoint(point)) continue;
    const priority = candidate.volume.priority;
    if (priority > best.priority) { best = candidate.volume; tied = false; }
    else if (priority === best.priority && best !== seed) tied = true;
  }
  selection.volume = best;
  selection.unresolvedReasons = candidates.unresolvedReasons;
  selection.equalPriorityOrderAssumed = tied;
  return selection;
}
