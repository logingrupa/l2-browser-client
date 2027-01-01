import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { describe, expect, it } from "vitest";
import { sourcePositionToWorld, worldPositionToSource, type SourcePosition } from "../../src/world/sourceFrame";
import type { WorldEvent } from "../../src/world/worldTypes";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import type { CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import type { NativeTileManifest } from "../../src/scene/world/nativeTileManifest";
import { createMovementPresenter } from "../../src/scene/world/movement/movementPresenter";
import { collisionLevelSourceBounds } from "../../src/scene/world/collisionLevelBounds";
import {
  anchorOnChunkFloor, collisionFloorBelow, tileAnchorHasNoFloor, tileAnchorOutsideChunkFootprints, type TileAnchorCandidate,
} from "../../src/scene/world/nativeTileChunkContents";
import { replaceFixtureArray } from "../support/nativeTileCollisionFixture";
import { rm12FloorFixture } from "../fixtures/movement/pawnFloorPlacementRm12";
import {
  collisionWorldFromFixtures, emptyChunkArrays, wallTreeArrays,
} from "../fixtures/movement/movementCollisionFixtures";
import {
  boxVolumeWorld, blockingBox, committedMoveTypes, floorSlab, pawnRules, sourcedHumanFighterSpeed, standingPawnValidateLocationGate, syntheticPawnHalfHeight, waterBox,
} from "../fixtures/movement/pawnWorldFixtures";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";

const frameSeconds = 1 / 60;
const localPlayerId = "local-player";
const feetZ = 3;

function presenterOn(world: CollisionWorld) {
  const presenter = createMovementPresenter({
    collisionWorld: world, rules: pawnRules, reportIntent: () => {},
    validateLocationGateOf: standingPawnValidateLocationGate, pawnTraits: entityId => ({ isLocalPlayer: entityId === localPlayerId, runStart: npcRunsFromFirstTick, flies: false }),
  });
  const advanceFrames = (frameCount: number) => {
    for (let index = 0; index < frameCount; index += 1) presenter.advance(frameSeconds);
  };
  return { presenter, advanceFrames };
}

const groundMoveEvent = (origin: SourcePosition, destination: SourcePosition): WorldEvent => ({
  type: "move", entityId: localPlayerId, origin, destination, moveType: 0, speeds: { walk: 80, run: 115, nonAttackSpeedRate: 1 }, collision: { radius: 9, height: syntheticPawnHalfHeight },
});

describe("movement presenter walk trace", () => {
  it("holds no trace for an entity it never received", () => {
    const { presenter } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    expect(presenter.walkTrace(localPlayerId, null)).toBeNull();
  });

  it("traces a walk on a volume floor with its physics mode, floor hit, move result, end position and resident cells", () => {
    const world = boxVolumeWorld([floorSlab(0)]);
    const { presenter, advanceFrames } = presenterOn(world);
    presenter.applyEvent(groundMoveEvent({ x: 0, y: 0, z: feetZ }, { x: 200, y: 0, z: feetZ }));
    expect(presenter.walkTrace(localPlayerId, null)).toMatchObject({ physicsMode: "walking", floorHit: null, lastMoveResult: null, fallStartPosition: null });
    advanceFrames(30);
    const trace = presenter.walkTrace(localPlayerId, null)!;
    const residentCellIds = world.residentCells().map(cell => cell.cellId);
    expect(trace).toMatchObject({ physicsMode: "walking", floorHit: { primitiveKind: "volume", cellId: null }, residentCellIds });
    expect(trace.lastMoveResult).toMatchObject({ kind: "advanced", hasGoal: true });
    expect(trace.lastMoveResult!.kind === "advanced" && trace.lastMoveResult!.movedSourceUnits).toBeGreaterThan(0);
    expect(trace.endPosition).toEqual(presenter.inspection().pawns[0]!.feetPosition);
  });

  it("names the held reason as the last move result when the pawn swims with no swim speed", () => {
    const { presenter, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(-512), waterBox([0, 0, 0], [1024, 1024, 256])]));
    presenter.applyEvent(groundMoveEvent({ x: 0, y: 0, z: feetZ }, { x: 200, y: 0, z: feetZ }));
    advanceFrames(10);
    expect(presenter.walkTrace(localPlayerId, null)).toMatchObject({ lastMoveResult: { kind: "held", heldReason: "speed-unresolved" } });
  });

  it("names cannot-move as the last move result once the stuck report ends the move", () => {
    const { presenter, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0), blockingBox([40, 0, 256], [16, 512, 256])]));
    presenter.applyEvent(groundMoveEvent({ x: 0, y: 0, z: feetZ }, { x: 300, y: 0, z: feetZ }));
    advanceFrames(4 * 60);
    const trace = presenter.walkTrace(localPlayerId, null)!;
    expect(trace).toMatchObject({ physicsMode: "walking", lastMoveResult: { kind: "cannot-move", blockingHit: { primitiveKind: "volume", cellId: null } } });
    expect(trace.lastMoveResult!.kind === "cannot-move" && trace.lastMoveResult!.blockingHit!.distanceSourceUnits).toBeLessThan(pawnRules.pawn.arrivalSlack + 9);
  });

  it("traces a fall with no floor hit when no collision lies below the pawn", () => {
    const { presenter, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0, 2048, 4096)]));
    presenter.applyEvent(groundMoveEvent({ x: 0, y: 0, z: feetZ }, { x: 200, y: 0, z: feetZ }));
    advanceFrames(30);
    const trace = presenter.walkTrace(localPlayerId, null)!;
    expect(trace).toMatchObject({ physicsMode: "falling", floorHit: null, fallStartPosition: { y: 0 } });
    expect(trace.fallStartPosition!.z).toBeCloseTo(feetZ, 3);
    expect(trace.endPosition.z).toBeLessThan(feetZ);
  });

  it("names the collision readiness hold when the pawn stands outside every required cell", () => {
    const world = boxVolumeWorld([floorSlab(0)]);
    const { presenter, advanceFrames } = presenterOn(world);
    world.requireCell("fixture/pending", { minimumX: 5000, minimumY: 5000, maximumX: 6000, maximumY: 6000 });
    presenter.applyEvent(groundMoveEvent({ x: 5500, y: 5500, z: feetZ }, { x: 5700, y: 5500, z: feetZ }));
    advanceFrames(2);
    expect(presenter.walkTrace(localPlayerId, null)).toMatchObject({ lastMoveResult: { kind: "held", heldReason: "collision-not-ready" } });
  });
});

const flatTerrainHeightOfSourceZeroZ = 32767;

function flatTerrainWorld(): CollisionWorld {
  const terrainArrays: readonly [string, readonly number[]][] = [
    ["TERR.location", [2048, 2048, 0]], ["TERR.terrainScale", [1024, 1024, 256]], ["TERR.heightmapSize", [8, 8]], ["TERR.vertexRectangle", [0, 0, 4, 4]],
    ["TERR.heights", Array.from({ length: 16 }, () => flatTerrainHeightOfSourceZeroZ)], ["TERR.quadVisibility", Array.from({ length: 9 }, () => 1)],
    ["TERR.edgeTurn", Array.from({ length: 9 }, () => 0)], ["TERR.lastColumnEdgeTurn", []], ["TERR.lastRowEdgeTurn", []],
  ];
  return collisionWorldFromFixtures(terrainArrays.reduce((arrays, [name, values]) => replaceFixtureArray(arrays, name, values), emptyChunkArrays()), null);
}

const worldVector = (source: SourcePosition) => {
  const world = sourcePositionToWorld(source);
  return new Vector3(world.x, world.y, world.z);
};

const fixtureCandidate = (chunkId: string, minimumX: number, maximumX: number): TileAnchorCandidate =>
  ({ tileId: "90_90", chunkId, ownership: { minimumX, minimumY: -1000, maximumX, maximumY: 1000 } });
const flatTerrainBoundsAt = (heightMetres: number) => ({ minimum: { x: -1, y: heightMetres, z: -1 }, maximum: { x: 1, y: heightMetres, z: 1 } });
const authoredAtOrigin = { anchor: { location: [0, 0, 200] } } as unknown as NativeTileManifest;

describe("tile walk failure classes at their root cause", () => {
  it("held-speed-unresolved: the sandbox move record carries the aCis swim speed, so a pawn that starts in water swims to its goal", () => {
    const { presenter, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(-512), waterBox([0, 0, 0], [1024, 1024, 256])]));
    const adapter = new NativeSliceAdapter(sourcePositionToWorld({ x: 0, y: 0, z: feetZ }), servedCharacterZeroPresentation,
      { walkSupported: true, speed: sourcedHumanFighterSpeed, collision: { radius: 9, height: syntheticPawnHalfHeight }, moveTypes: committedMoveTypes });
    adapter.subscribe(event => presenter.applyEvent(event));
    adapter.dispatch({ type: "move-local", position: sourcePositionToWorld({ x: 200, y: 0, z: feetZ }) });
    advanceFrames(6 * 60);
    const trace = presenter.walkTrace(localPlayerId, null)!;
    expect(trace).toMatchObject({ physicsMode: "swimming", lastMoveResult: { kind: "advanced" } });
    expect(trace.endPosition.x).toBeGreaterThan(100);
    adapter.dispose();
  });

  it("fell-to-level-bottom: feet half a unit under the collision terrain fall through it, and the collision floor anchor stands the pawn on it", () => {
    const authored = worldVector({ x: -500, y: 0, z: 200 });
    const floor = collisionFloorBelow(flatTerrainWorld(), authored, flatTerrainBoundsAt(-1))!;
    expect(floor.primitiveKind).toBe("terrain");
    const floorFeet = worldPositionToSource(floor.position);
    expect(floorFeet.z).toBeGreaterThanOrEqual(0);
    const walkFrom = (feet: SourcePosition) => {
      const { presenter, advanceFrames } = presenterOn(flatTerrainWorld());
      presenter.applyEvent(groundMoveEvent(feet, { ...feet, x: feet.x + 200 }));
      advanceFrames(4 * 60);
      return presenter.walkTrace(localPlayerId, null)!;
    };
    const anchored = walkFrom(floorFeet);
    expect(anchored).toMatchObject({ physicsMode: "walking", floorHit: { primitiveKind: "terrain" }, fallStartPosition: null });
    expect(anchored.endPosition.z).toBeCloseTo(rm12FloorFixture("Terrain", "close-floor-upward").geometricBottomGapNominal, 4);
    const belowSurface = walkFrom({ ...floorFeet, z: -0.5 });
    expect(belowSurface.fallStartPosition).toMatchObject({ x: floorFeet.x, z: -0.5 });
    expect(belowSurface.endPosition.z).toBeLessThan(-100);
  });

  it("tile-did-not-start: the anchor takes the chunk that owns the authored XY and the first collision hit below it", () => {
    const authored = worldVector({ x: 0, y: 0, z: 200 });
    const placement = anchorOnChunkFloor([fixtureCandidate("chunk-0-0", -2000, 0), fixtureCandidate("chunk-1-0", 0, 2000)], authoredAtOrigin, authored,
      position => collisionFloorBelow(boxVolumeWorld([floorSlab(0)]), position, flatTerrainBoundsAt(-1)));
    expect(placement.chunk.chunkId).toBe("chunk-1-0");
    expect(placement.floor.primitiveKind).toBe("volume");
    expect(placement.floor.position.y).toBeGreaterThanOrEqual(0);
    expect(placement.floor.position.y).toBeLessThan(0.01);
    expect(() => anchorOnChunkFloor([fixtureCandidate("chunk-0-0", -2000, 0)], authoredAtOrigin, authored, () => null)).toThrow(tileAnchorOutsideChunkFootprints);
    expect(() => anchorOnChunkFloor([fixtureCandidate("chunk-1-0", 0, 2000)], authoredAtOrigin, authored, () => null))
      .toThrow(`${tileAnchorHasNoFloor}: no collision lies below the authored PlayerStart in 90_90/chunk-1-0.`);
  });

  it("tile-did-not-start: a floor probe ends maxStepHeight below the lowest loaded terrain and finds nothing for an authored location below it", () => {
    const world = boxVolumeWorld([floorSlab(0)]);
    expect(collisionFloorBelow(world, worldVector({ x: 0, y: 0, z: 200 }), flatTerrainBoundsAt(1 + pawnRules.pawn.maxStepHeight / 100))).toBeNull();
    expect(collisionFloorBelow(world, worldVector({ x: 0, y: 0, z: 200 }), flatTerrainBoundsAt(pawnRules.pawn.maxStepHeight / 100 - 0.01))).toMatchObject({ primitiveKind: "volume" });
    expect(collisionFloorBelow(world, worldVector({ x: 0, y: 0, z: -300 }), flatTerrainBoundsAt(-1))).toBeNull();
  });

  it("fell-to-level-bottom: the walk trace marks a pawn resting off terrain within maxStepHeight of the loaded terrain joined with the resident BSP points", () => {
    const wallLevelBottomZ = -1024;
    const walkTraceOnFloor = (world: CollisionWorld, floorTopZ: number, terrainHeightMetres: number | null) => {
      const { presenter, advanceFrames } = presenterOn(world);
      presenter.applyEvent(groundMoveEvent({ x: 0, y: 0, z: floorTopZ + feetZ }, { x: 100, y: 0, z: floorTopZ + feetZ }));
      advanceFrames(2 * 60);
      const levelBounds = terrainHeightMetres === null ? null : collisionLevelSourceBounds(world, flatTerrainBoundsAt(terrainHeightMetres));
      return presenter.walkTrace(localPlayerId, levelBounds)!;
    };
    const wallLevelWalk = (floorTopZ: number, terrainHeightMetres: number | null) =>
      walkTraceOnFloor(collisionWorldFromFixtures(emptyChunkArrays(), wallTreeArrays(), [floorSlab(floorTopZ)]), floorTopZ, terrainHeightMetres);
    expect(wallLevelWalk(wallLevelBottomZ, 0)).toMatchObject({ physicsMode: "walking", restsOnLevelBottom: true });
    expect(wallLevelWalk(0, 0)).toMatchObject({ physicsMode: "walking", restsOnLevelBottom: false });
    expect(wallLevelWalk(wallLevelBottomZ, wallLevelBottomZ / 100 - 10)).toMatchObject({ physicsMode: "walking", restsOnLevelBottom: false });
    expect(wallLevelWalk(wallLevelBottomZ, null)).toMatchObject({ physicsMode: "walking", restsOnLevelBottom: false });
    expect(walkTraceOnFloor(flatTerrainWorld(), 0, 0)).toMatchObject({ physicsMode: "walking", floorHit: { primitiveKind: "terrain" }, restsOnLevelBottom: false });
    expect(presenterOn(boxVolumeWorld([floorSlab(0)])).presenter.walkTrace(localPlayerId, null)).toBeNull();
  });

  it("tile-did-not-start: a floor probe reaches a floor below the loaded terrain when a resident BSP tree reaches lower", () => {
    const world = collisionWorldFromFixtures(emptyChunkArrays(), wallTreeArrays(), [floorSlab(-500)]);
    expect(collisionFloorBelow(boxVolumeWorld([floorSlab(-500)]), worldVector({ x: 0, y: 0, z: 200 }), flatTerrainBoundsAt(0))).toBeNull();
    expect(collisionFloorBelow(world, worldVector({ x: 0, y: 0, z: 200 }), flatTerrainBoundsAt(0))).toMatchObject({ primitiveKind: "volume" });
  });
});
