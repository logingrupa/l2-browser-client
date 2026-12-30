import { existsSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { pawnStateChangeTweenSeconds } from "../../src/animation/pawnMovementAnimationRates";
import { nativeFootstepDefinitionsOf } from "../../src/audio/nativeFootstepDefinitions";
import type { NativeFootstepDefinition } from "../../src/audio/nativeFootstepPreview";
import { frameSecondsCap } from "../../src/runtime/frameSecondsCap";
import type { CollisionPrimitive } from "../../src/scene/world/movement/core/collisionTrace";
import { createCollisionWorld, type CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import { decodeNativeTileCollision, decodeNativeTileCollisionCell } from "../../src/scene/world/movement/core/decodeNativeTileCollision";
import { singleLineCheck } from "../../src/scene/world/movement/core/lineCheck";
import { readTypedPayload } from "../../src/shared/typedPayload";
import { ACIS_HUMAN_FIGHTER_SPEED } from "../../src/world/nativeSliceSpeedProfile";
import type { SourcePosition } from "../../src/world/sourceFrame";
import { committedMovementRules } from "../fixtures/movement/movementCollisionFixtures";
import { servedCharacterZeroPlayerProfile } from "../support/nativeActorCatalogFixtures";
import { readServedModelArchive, servedModelArchivePath } from "../support/servedModelArchive";
import {
  footstepRowsAddedSince, horizontalLegUnits, servedFootstepLegs, woodStairTopWestEdgeOnCaptureRow38, type FootstepLeg,
} from "../browser/support/servedFootstepLegs";

interface ServedRecord { readonly id: string; readonly manifest: string }
interface ServedChunkRecord { readonly chunkId: string; readonly manifest: string }
interface ServedChunkManifest {
  readonly collision: { readonly resource: string } | null;
  readonly models: readonly { readonly placements: readonly { readonly id: string; readonly exportIndex: number }[] }[];
}
interface ServedTileManifest { readonly chunks: readonly ServedChunkRecord[]; readonly resources: readonly { readonly kind: string; readonly manifest: string }[] }

const servedCatalogPath = "public/l2/catalog.json";
const servedTileId = "20_20";
const woodStairCellId = `${servedTileId}/chunk-1-3`;
const woodStairExportIndex = 922;
const woodStairPlacementId = "interlude:20_20.StaticMeshActor1910";
const fighter = servedCharacterZeroPlayerProfile;
const legs = servedFootstepLegs(fighter.collisionRadius);
const fastestServedGroundUnitsPerSecond = ACIS_HUMAN_FIGHTER_SPEED.runUnitsPerSecond * ACIS_HUMAN_FIGHTER_SPEED.moveMultiplier;
const slowestEvidenceFrame = { seconds: 0.789, source: "81-footsteps-bisect/probe-6af20cbc.json, walk wood leg 1: the slowest SwiftShader frame of the bisect runs" };
const captureRows37To38 = { start: { x: 11070.576171875, y: 95368, z: -3059 }, end: { x: 11091.162109375, y: 95368, z: -3059.999267578125 } };
const captureRows61To63 = { start: { x: 8975.33984375, y: 78592, z: -2592.706787109375 }, end: legs.bsp.end };
const rules = committedMovementRules();

const readServedJson = <Value>(path: string) => JSON.parse(readFileSync(`public${path}`, "utf8")) as Value;
const readServedPayload = (assetPath: string) =>
  readTypedPayload(readServedJson(assetPath), readFileSync(`public${assetPath.replace(/asset\.json$/, "payload.bin")}`));

function servedTileManifest(): ServedTileManifest {
  const tile = readServedJson<{ tiles: ServedRecord[] }>("/l2/catalog.json").tiles.find(record => record.id === servedTileId)!;
  return readServedJson<ServedTileManifest>(tile.manifest);
}

function servedTileCollisionWorld(tile: ServedTileManifest): CollisionWorld {
  const world = createCollisionWorld();
  for (const chunk of tile.chunks) {
    const { collision } = readServedJson<ServedChunkManifest>(chunk.manifest);
    if (collision === null) continue;
    const cellId = `${servedTileId}/${chunk.chunkId}`;
    world.requireCell(cellId, null);
    world.addCell(cellId, decodeNativeTileCollisionCell(readServedPayload(collision.resource), { cellId, tileId: servedTileId }));
  }
  const tileCollision = tile.resources.find(resource => resource.kind === "native-tile-collision")!;
  world.setCollisionTile(decodeNativeTileCollision(readServedPayload(tileCollision.manifest), servedTileId));
  return world;
}

function floorUnder(world: CollisionWorld, position: SourcePosition): CollisionPrimitive | null {
  const hit = singleLineCheck(world, { start: position, end: { ...position, z: position.z - 2 * fighter.collisionHeight }, extent: { x: 0, y: 0, z: 0 } }, rules);
  return hit === null || hit.normal.z <= 0 ? null : hit.primitive;
}

function footprintAlongLeg(leg: FootstepLeg): SourcePosition[] {
  const length = horizontalLegUnits(leg);
  const directionX = (leg.end.x - leg.start.x) / length, directionY = (leg.end.y - leg.start.y) / length;
  return Array.from({ length: Math.ceil(length + 2 * fighter.collisionRadius) + 1 }, (_, step) => {
    const along = Math.min(step, length + 2 * fighter.collisionRadius) - fighter.collisionRadius;
    const share = Math.min(Math.max(along / length, 0), 1);
    return { x: leg.start.x + directionX * along, y: leg.start.y + directionY * along, z: leg.start.z + (leg.end.z - leg.start.z) * share };
  });
}

function pawnBoxSweepHit(world: CollisionWorld, leg: FootstepLeg) {
  const z = Math.max(leg.start.z, leg.end.z);
  return singleLineCheck(world, { start: { ...leg.start, z }, end: { ...leg.end, z },
    extent: { x: fighter.collisionRadius, y: fighter.collisionRadius, z: fighter.collisionHeight } }, rules);
}

function firstFootstepNotifySeconds(definition: NativeFootstepDefinition): number {
  return Math.min(...definition.events.filter(event => event.notifyRow.sound === null).map(event => event.timeSeconds));
}

const servedStorePresent = existsSync(servedCatalogPath);

describe.skipIf(!servedStorePresent)("served footstep legs on the served 20_20 collision", () => {
  let world: CollisionWorld;
  let tile: ServedTileManifest;
  let woodStairFootprintFloors: readonly (CollisionPrimitive | null)[];
  let bspFootprintFloors: readonly (CollisionPrimitive | null)[];
  beforeAll(() => {
    tile = servedTileManifest(); world = servedTileCollisionWorld(tile);
    woodStairFootprintFloors = footprintAlongLeg(legs.woodStair).map(position => floorUnder(world, position));
    bspFootprintFloors = footprintAlongLeg(legs.bsp).map(position => floorUnder(world, position));
  });

  it("starts the wood stair leg one served collision radius east of the served west edge of the StaticMeshActor1910 top", () => {
    const woodStairChunk = tile.chunks.find(chunk => `${servedTileId}/${chunk.chunkId}` === woodStairCellId)!;
    const placements = readServedJson<ServedChunkManifest>(woodStairChunk.manifest).models.flatMap(model => model.placements);
    expect(placements.find(placement => placement.exportIndex === woodStairExportIndex)?.id).toBe(woodStairPlacementId);
    const edge = { x: woodStairTopWestEdgeOnCaptureRow38, y: legs.woodStair.start.y, z: legs.woodStair.start.z };
    expect(floorUnder(world, edge)).toMatchObject({ kind: "static-mesh", cellId: woodStairCellId, exportIndex: woodStairExportIndex });
    expect(floorUnder(world, { ...edge, x: edge.x - 1 })).not.toMatchObject({ exportIndex: woodStairExportIndex });
    expect(legs.woodStair.start.x - fighter.collisionRadius).toBe(woodStairTopWestEdgeOnCaptureRow38);
  });

  it("keeps the whole pawn footprint of the wood stair leg on StaticMeshActor1910 and of the BSP leg on the BSP floor", () => {
    const woodStairEndFloor = floorUnder(world, legs.woodStair.end);
    expect(new Set(woodStairFootprintFloors.map(floor => JSON.stringify(floor)))).toEqual(new Set([JSON.stringify(woodStairEndFloor)]));
    expect(woodStairEndFloor).toMatchObject({ kind: "static-mesh", cellId: woodStairCellId, exportIndex: woodStairExportIndex });
    expect(bspFootprintFloors.filter(floor => floor?.kind !== "bsp-tree")).toEqual([]);
  });

  it("sweeps the pawn box along both legs without a served wall", () => {
    expect(pawnBoxSweepHit(world, legs.woodStair)).toBeNull();
    expect(pawnBoxSweepHit(world, legs.bsp)).toBeNull();
  });
});

describe.skipIf(servedModelArchivePath(fighter.catalogId) === null)("served footstep legs against the served first footstep notify", () => {
  let firstNotifySeconds: number;
  beforeAll(async () => {
    const definitions = nativeFootstepDefinitionsOf(await readServedModelArchive(fighter.catalogId),
      { profileWalkFirstWalks: [fighter.clips.walk!], profileRunFirstRuns: [fighter.clips.run] });
    firstNotifySeconds = Math.max(...definitions.map(firstFootstepNotifySeconds));
  });

  const animationTicksToFirstFootstep = (frameSeconds: number) =>
    Math.ceil((pawnStateChangeTweenSeconds + firstNotifySeconds) / Math.min(frameSeconds, frameSecondsCap));
  const movingFramesOfLeg = (leg: Pick<FootstepLeg, "start" | "end">, frameSeconds: number) =>
    Math.floor(horizontalLegUnits(leg) / (fastestServedGroundUnitsPerSecond * frameSeconds));
  const frameSecondsUpToSlowestEvidence = [1 / 60, frameSecondsCap, slowestEvidenceFrame.seconds];

  it(`moves both legs for at least as many frames as the animation needs to reach the first footstep notify, at frames up to ${slowestEvidenceFrame.seconds} s`, () => {
    expect(animationTicksToFirstFootstep(slowestEvidenceFrame.seconds)).toBe(3);
    for (const frameSeconds of frameSecondsUpToSlowestEvidence) {
      expect(movingFramesOfLeg(legs.woodStair, frameSeconds)).toBeGreaterThanOrEqual(animationTicksToFirstFootstep(frameSeconds));
      expect(movingFramesOfLeg(legs.bsp, frameSeconds)).toBeGreaterThanOrEqual(animationTicksToFirstFootstep(frameSeconds));
    }
  });

  it("names the capture row legs that arrive before the first footstep notify", () => {
    expect(movingFramesOfLeg(captureRows37To38, frameSecondsCap)).toBeLessThan(animationTicksToFirstFootstep(frameSecondsCap));
    expect(movingFramesOfLeg(captureRows61To63, slowestEvidenceFrame.seconds)).toBeLessThan(animationTicksToFirstFootstep(slowestEvidenceFrame.seconds));
  });
});

describe("footstep rows added during a leg", () => {
  const openingClickRow = { base: "LevelInfo", gaitSource: "clip", observed: 0.2 };
  const woodRow = { base: "interlude:20_20.StaticMeshActor1910", gaitSource: "movement-state", observed: 0.2 };

  it("drops the opening click row recorded before the leg", () => {
    expect(footstepRowsAddedSince([openingClickRow], [openingClickRow, woodRow])).toEqual([woodRow]);
  });

  it("returns no rows when the leg added none", () => {
    expect(footstepRowsAddedSince([openingClickRow, woodRow], [openingClickRow, woodRow])).toEqual([]);
  });

  it("returns every row when nothing preceded the leg or the bounded list shifted the marker out", () => {
    expect(footstepRowsAddedSince([], [woodRow])).toEqual([woodRow]);
    expect(footstepRowsAddedSince([openingClickRow], [woodRow, woodRow])).toEqual([woodRow, woodRow]);
  });
});
