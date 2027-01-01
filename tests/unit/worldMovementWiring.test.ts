import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import type { WorldCommand, WorldEvent } from "../../src/world/worldTypes";
import { sourceHeadingToWorldYaw } from "../../src/world/sourceFrame";
import { createCollisionWorld, type CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import { decodeNativeTileCollision, decodeNativeTileCollisionCell } from "../../src/scene/world/movement/core/decodeNativeTileCollision";
import { placementIdOfFloor, wireWorldMovement, type WorldMovement } from "../../src/runtime/worldMovementWiring";
import type { TileCollisionLoad } from "../../src/runtime/tileCollisionCells";
import { noStaticPlacementIds, staticPlacementIdOfTiles } from "../../src/scene/world/nativeTileStaticPlacements";
import type { WorldBounds } from "../../src/scene/world/collisionLevelBounds";
import { createCollisionWorldNavigation } from "../../src/runtime/collisionWorldNavigation";
import { readCollisionFixturePayload } from "../support/nativeTileCollisionFixture";
import {
  collisionTileArrays, emptyChunkArrays, fixtureCellId, fixtureTileId, floorTreeArrays, subtractiveHallSpan, subtractiveHallTreeArrays, type BoxVolumeDeclaration,
} from "../fixtures/movement/movementCollisionFixtures";
import type { TypedPayloadFixtureArray } from "../support/typedPayloadFixture";
import { blockingBox, committedMoveTypes, floorSlab, pawnRules, sourcedHumanFighterSpeed, standingPawnValidateLocationGate } from "../fixtures/movement/pawnWorldFixtures";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";

const localPlayerId = "local-player";
const frameSeconds = 1 / 60;
const fixtureFootprint = { minimumX: -4096, minimumY: -4096, maximumX: 4096, maximumY: 4096 };
const loadedBounds = { minimum: { x: -20, y: -5, z: -20 }, maximum: { x: 20, y: 5, z: 20 } };
const releases: (() => void)[] = [];
const fixturePlacementIds = new Map([[922, "interlude:90_90.StaticMeshActor1910"]]);
const fixturePlacementJoin = staticPlacementIdOfTiles(tileId => tileId === fixtureTileId ? fixturePlacementIds : undefined);
afterEach(() => { for (const release of releases.splice(0).reverse()) release(); });

function boxCellLoader(boxes: readonly BoxVolumeDeclaration[], bspTreeArrays?: readonly TypedPayloadFixtureArray[]) {
  let resolveLoad!: () => void;
  const gate = new Promise<void>(resolve => { resolveLoad = resolve; });
  const load = async (world: CollisionWorld): Promise<TileCollisionLoad> => {
    await gate;
    world.requireCell(fixtureCellId, fixtureFootprint);
    world.addCell(fixtureCellId, decodeNativeTileCollisionCell(readCollisionFixturePayload(emptyChunkArrays()), { cellId: fixtureCellId, tileId: fixtureTileId }));
    world.setCollisionTile(decodeNativeTileCollision(readCollisionFixturePayload(collisionTileArrays(bspTreeArrays, boxes)), fixtureTileId));
    return { tileId: fixtureTileId, residentCellIds: [fixtureCellId], chunkGaps: [], placementIdByExportIndex: fixturePlacementIds };
  };
  return { load, resolveLoad };
}

interface WiredLevel {
  readonly boxes?: readonly BoxVolumeDeclaration[];
  readonly loadedTerrainBounds?: WorldBounds;
  readonly bspTreeArrays?: readonly TypedPayloadFixtureArray[];
}

async function wiredWorld({ boxes = [floorSlab(0)], loadedTerrainBounds = loadedBounds, bspTreeArrays }: WiredLevel = {}) {
  const engine = new NullEngine(), scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const camera = new ArcRotateCamera("follow", Math.PI / 2, Math.PI / 3, 4, new Vector3(0, 1, 0), scene);
  const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation, {
    walkSupported: true, specialAttackPreviewSupported: true, speed: sourcedHumanFighterSpeed, collision: { radius: 9, height: 23 }, moveTypes: committedMoveTypes,
  });
  const commands: WorldCommand[] = [];
  adapter.subscribeCommands(command => commands.push(command));
  const loader = boxCellLoader(boxes, bspTreeArrays);
  const movement = wireWorldMovement({ adapter, initialSpawns: adapter.initialSpawnEvents(), camera, rules: pawnRules, collisionWorld: createCollisionWorld(), loadCollisionCells: loader.load,
    staticPlacementIdOf: fixturePlacementJoin, loadedBounds: loadedTerrainBounds, localPlayerId, runStartOf: () => npcRunsFromFirstTick, validateLocationGateOf: standingPawnValidateLocationGate, signal: new AbortController().signal });
  releases.push(() => { movement.release(); adapter.dispose(); scene.dispose(); engine.dispose(); });
  const advanceFrames = (count: number) => { for (let frame = 0; frame < count; frame += 1) movement.advance(frameSeconds); };
  const settle = async () => { loader.resolveLoad(); await new Promise(resolve => setTimeout(resolve, 0)); };
  return { scene, camera, adapter, commands, movement, advanceFrames, settle };
}

async function settledMovement(level: WiredLevel) {
  const { movement, settle } = await wiredWorld(level);
  await settle();
  return movement;
}

async function wiredRemotePawnWorld() {
  const engine = new NullEngine(), scene = new Scene(engine);
  const camera = new ArcRotateCamera("follow", Math.PI / 2, Math.PI / 3, 4, new Vector3(0, 1, 0), scene);
  const listeners = new Set<(event: WorldEvent) => void>();
  const adapter = { subscribe: (listener: (event: WorldEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, dispatch: () => {} };
  const remoteSpawn: Extract<WorldEvent, { readonly type: "spawn" }> = { type: "spawn", collision: { radius: 9, height: 23 },
    entity: { id: "remote", kind: "monster", displayName: "remote", position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, health: 100, maximumHealth: 100, animation: "idle" } };
  const loader = boxCellLoader([floorSlab(0)]);
  const movement = wireWorldMovement({ adapter, initialSpawns: [remoteSpawn], camera, rules: pawnRules, collisionWorld: createCollisionWorld(), loadCollisionCells: loader.load,
    staticPlacementIdOf: noStaticPlacementIds, loadedBounds, localPlayerId, runStartOf: () => npcRunsFromFirstTick, validateLocationGateOf: standingPawnValidateLocationGate, signal: new AbortController().signal });
  releases.push(() => { movement.release(); scene.dispose(); engine.dispose(); });
  loader.resolveLoad();
  await new Promise(resolve => setTimeout(resolve, 0));
  for (let frame = 0; frame < 30; frame += 1) movement.advance(frameSeconds);
  const emit = (event: WorldEvent) => { for (const listener of listeners) listener(event); };
  const remoteFeet = () => movement.inspection().presenter.pawns.find(pawn => pawn.entityId === "remote")!.feetPosition;
  return { movement, emit, remoteFeet };
}

const terrainAtFloorZero = { minimum: { x: -1, y: 0, z: -1 }, maximum: { x: 1, y: 0, z: 1 } };

const playerOf = (adapter: NativeSliceAdapter) => adapter.getInitialState().find(entity => entity.id === localPlayerId)!;
const reportsIn = (commands: readonly WorldCommand[]) => commands.filter(command => command.type === "report-position" || command.type === "cannot-move");

describe("world movement wiring", () => {
  it("holds every pawn until the tile cells are resident and reports the cell counts in the snapshot field", async () => {
    const { adapter, movement, advanceFrames, settle } = await wiredWorld();
    expect(movement.inspection().collisionCells).toMatchObject({ status: "loading", requiredCellCount: 0, residentCellCount: 0, missingCellIds: [] });
    adapter.dispatch({ type: "move-local", position: { x: 2, y: 0, z: 0 } });
    advanceFrames(30);
    expect(movement.pose(localPlayerId)).toMatchObject({ feetPosition: { x: 0, y: 0, z: 0 }, movementAnimationBranch: "standing", hasMoveGoal: true });
    await settle();
    expect(movement.inspection().collisionCells).toMatchObject({ status: "resident", failure: null, requiredCellCount: 1, residentCellCount: 1, missingCellIds: [],
      load: { tileId: fixtureTileId, residentCellIds: [fixtureCellId], chunkGaps: [] } });
    expect(movement.inspection().collisionCells.revision).toBeGreaterThan(0);
  });

  it("exposes the local pawn floor primitive once it stands, and joins only a static mesh floor to its placement id through the world's join", async () => {
    const { movement, advanceFrames, settle } = await wiredWorld();
    expect(movement.standingFloor(localPlayerId)).toBeNull();
    await settle();
    advanceFrames(2);
    const floor = movement.inspection().presenter.pawns.find(pawn => pawn.entityId === localPlayerId)!.floor;
    expect(floor).not.toBeNull();
    expect(movement.standingFloor(localPlayerId)).toEqual({ primitive: floor, placementId: null });
    expect(movement.standingFloor("absent")).toBeNull();
    expect(placementIdOfFloor({ kind: "static-mesh", tileId: fixtureTileId, cellId: fixtureCellId, placementIndex: 4, exportIndex: 922 }, fixturePlacementJoin))
      .toBe("interlude:90_90.StaticMeshActor1910");
    expect(placementIdOfFloor({ kind: "cross-tile-static", tileId: fixtureTileId, placementIndex: 4, exportIndex: 922 }, fixturePlacementJoin))
      .toBe("interlude:90_90.StaticMeshActor1910");
    expect(placementIdOfFloor({ kind: "static-mesh", tileId: "20_20", cellId: fixtureCellId, placementIndex: 4, exportIndex: 922 }, fixturePlacementJoin)).toBeNull();
    expect(placementIdOfFloor({ kind: "static-mesh", tileId: fixtureTileId, cellId: fixtureCellId, placementIndex: 4, exportIndex: 923 }, fixturePlacementJoin)).toBeNull();
    expect(placementIdOfFloor({ kind: "volume", tileId: fixtureTileId, volumeIndex: 0, exportIndex: 922 }, fixturePlacementJoin)).toBeNull();
    expect(placementIdOfFloor({ kind: "bsp-tree", tileId: fixtureTileId }, fixturePlacementJoin)).toBeNull();
    expect(placementIdOfFloor({ kind: "static-mesh", tileId: fixtureTileId, cellId: fixtureCellId, placementIndex: 4, exportIndex: 922 }, noStaticPlacementIds)).toBeNull();
  });

  it("poses the initial local pawn and a spawned NPC at their simulated cylinder centre without any move record", async () => {
    const { adapter, movement, advanceFrames, settle } = await wiredWorld();
    const unplaced = movement.pose(localPlayerId)!;
    expect(unplaced).toMatchObject({ feetPosition: { x: 0, y: 0, z: 0 }, location: { x: 0, z: 0 }, movementAnimationBranch: "standing" });
    expect(unplaced.location.y).toBeCloseTo(.23, 6);
    await settle();
    advanceFrames(2);
    const settled = movement.pose(localPlayerId)!;
    const centreHeightAboveFloor = settled.location.y * 100;
    expect(centreHeightAboveFloor).toBeGreaterThan(23 + pawnRules.pawn.floorBand.minimum);
    expect(settled.feetPosition.y).toBeCloseTo(settled.location.y - .23, 6);
    adapter.dispatch({ type: "spawn-npc", npcId: 20001 });
    expect(movement.pose("npc-20001-1")).toBeNull();
  });

  it("reads the pawn cylinder and yaw in source units straight from the simulated body", async () => {
    const { adapter, movement, advanceFrames, settle } = await wiredWorld();
    await settle();
    advanceFrames(2);
    const pawn = movement.inspection().presenter.pawns.find(entry => entry.entityId === localPlayerId)!;
    expect(pawn.collisionRadius).toBeGreaterThan(0);
    expect(movement.sourceCylinder(localPlayerId)).toEqual({ location: { x: pawn.location.x, y: pawn.location.y, z: pawn.location.z },
      collisionRadiusUnits: pawn.collisionRadius, yawUnits: pawn.heading });
    adapter.dispatch({ type: "spawn-npc", npcId: 20001 });
    expect(movement.sourceCylinder("npc-20001-1")).toBeNull();
  });

  it("faces the local pawn pose toward a spawned target after a special-attack preview", async () => {
    const { adapter, movement, advanceFrames, settle } = await wiredWorld();
    await settle();
    advanceFrames(2);
    adapter.dispatch({ type: "spawn-npc", npcId: 20001 });
    const target = adapter.getInitialState().find(entity => entity.npcId === 20001)!, player = playerOf(adapter);
    const towardTarget = Math.atan2(target.position.x - player.position.x, target.position.z - player.position.z);
    expect(movement.pose(localPlayerId)!.orientationRadians).not.toBeCloseTo(towardTarget, 4);
    adapter.dispatch({ type: "preview-action", action: "special-attack", targetId: target.id });
    advanceFrames(2);
    expect(movement.pose(localPlayerId)!.orientationRadians).toBeCloseTo(towardTarget, 4);
    expect(movement.inspection().rejectedRecordCount).toBe(0);
  });

  it("moves the local pawn pose on a local teleport while a report-position leaves the simulated pose in place", async () => {
    const { adapter, movement, advanceFrames, settle } = await wiredWorld();
    await settle();
    advanceFrames(2);
    const settled = movement.pose(localPlayerId)!;
    adapter.dispatch({ type: "report-position", position: { x: 300, y: 100, z: 0 }, heading: 16384 });
    advanceFrames(2);
    expect(movement.pose(localPlayerId)!.feetPosition).toEqual(settled.feetPosition);
    adapter.dispatch({ type: "teleport-local", position: { x: 300, y: 100, z: 0 }, heading: 16384 });
    advanceFrames(120);
    const teleported = movement.pose(localPlayerId)!;
    expect(teleported.feetPosition.x).toBeCloseTo(3, 5);
    expect(teleported.feetPosition.z).toBeCloseTo(1, 5);
    expect(teleported.feetPosition.y).toBeCloseTo(settled.feetPosition.y, 2);
    expect(teleported.orientationRadians).toBeCloseTo(sourceHeadingToWorldYaw(16384), 6);
    expect(movement.inspection().rejectedRecordCount).toBe(0);
  });

  it("walks the local pawn on an adapter move record through the port and sends its positions back as intents", async () => {
    const { adapter, commands, movement, advanceFrames, settle } = await wiredWorld();
    await settle();
    adapter.dispatch({ type: "move-local", position: { x: 2, y: 0, z: 0 } });
    advanceFrames(90);
    const midway = movement.pose(localPlayerId)!;
    expect(midway).toMatchObject({ movementAnimationBranch: "moving", hasMoveGoal: true });
    expect(midway.feetPosition.x).toBeGreaterThan(.3);
    expect(reportsIn(commands).map(command => command.type)).toContain("report-position");
    expect(playerOf(adapter).position.x).toBeGreaterThan(0);
    advanceFrames(60 * 6);
    const arrived = movement.pose(localPlayerId)!;
    expect(arrived).toMatchObject({ movementAnimationBranch: "standing", hasMoveGoal: false });
    expect(arrived.feetPosition.x).toBeCloseTo(2, 1);
    expect(arrived.feetPosition.y).toBeCloseTo(0, 1);
    expect(playerOf(adapter).position.x).toBeCloseTo(arrived.feetPosition.x, 5);
    const inspection = movement.inspection();
    expect(inspection.lastLocalDestination).toEqual({ x: 2, y: 0, z: 0 });
    expect(inspection.dispatchedIntentCounts["report-position"]).toBe(reportsIn(commands).filter(command => command.type === "report-position").length);
    expect(inspection.dispatchedIntentCounts["cannot-move"]).toBe(0);
  });

  it("RW13-9: movement.stopMove on the local player dispatches one report-position on the next advance and no cadence report after it (q9.json cb42b4bc)", async () => {
    const { adapter, commands, movement, advanceFrames, settle } = await wiredWorld();
    await settle();
    adapter.dispatch({ type: "move-local", position: { x: 2, y: 0, z: 0 } });
    advanceFrames(90);
    const reportsBeforeStop = reportsIn(commands).length, countBeforeStop = movement.inspection().dispatchedIntentCounts["report-position"];
    movement.stopMove(localPlayerId);
    expect(reportsIn(commands)).toHaveLength(reportsBeforeStop);
    advanceFrames(1);
    expect(reportsIn(commands)).toHaveLength(reportsBeforeStop + 1);
    const stopped = movement.inspection().presenter.pawns.find(pawn => pawn.entityId === localPlayerId)!;
    advanceFrames(120);
    expect(reportsIn(commands).slice(reportsBeforeStop)).toEqual([{ type: "report-position", position: stopped.feetPosition, heading: stopped.heading }]);
    expect(movement.inspection().dispatchedIntentCounts["report-position"]).toBe(countBeforeStop + 1);
  });

  it("RW13-9: holds a local stop report queued while the cells load until the first resident advance (events.json 399213bf case a)", async () => {
    const { commands, movement, advanceFrames, settle } = await wiredWorld();
    movement.stopMove(localPlayerId);
    const queuedPawn = movement.inspection().presenter.pawns.find(pawn => pawn.entityId === localPlayerId)!;
    advanceFrames(3);
    expect(reportsIn(commands)).toEqual([]);
    await settle();
    advanceFrames(1);
    expect(reportsIn(commands)).toEqual([{ type: "report-position", position: queuedPawn.feetPosition, heading: queuedPawn.heading }]);
  });

  it("stops the pawn at a wall and reports cannot-move instead of routing around it", async () => {
    const { adapter, commands, movement, advanceFrames, settle } = await wiredWorld({ boxes: [floorSlab(0), blockingBox([100, 0, 64], [16, 512, 64])] });
    await settle();
    adapter.dispatch({ type: "move-local", position: { x: 3, y: 0, z: 0 } });
    advanceFrames(60 * 6);
    expect(movement.pose(localPlayerId)!.feetPosition.x).toBeLessThan(.84);
    expect(reportsIn(commands).some(command => command.type === "cannot-move")).toBe(true);
  });

  it("does not advance any pawn or send a queued stop report when the cell load fails, and names the failure", async () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new ArcRotateCamera("follow", 0, 1, 4, Vector3.Zero(), scene);
    const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation, { walkSupported: true, speed: sourcedHumanFighterSpeed, collision: { radius: 9, height: 23 }, moveTypes: committedMoveTypes });
    const movement: WorldMovement = wireWorldMovement({ adapter, initialSpawns: adapter.initialSpawnEvents(), camera, rules: pawnRules, collisionWorld: createCollisionWorld(),
      loadCollisionCells: () => Promise.reject(new Error("tile 90_90 collision is not staged")), staticPlacementIdOf: noStaticPlacementIds, loadedBounds, localPlayerId,
      runStartOf: () => npcRunsFromFirstTick, validateLocationGateOf: standingPawnValidateLocationGate, signal: new AbortController().signal });
    releases.push(() => { movement.release(); adapter.dispose(); scene.dispose(); engine.dispose(); });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(movement.inspection().collisionCells).toMatchObject({ status: "failed", failure: "tile 90_90 collision is not staged" });
    adapter.dispatch({ type: "move-local", position: { x: 2, y: 0, z: 0 } });
    movement.advance(1);
    expect(movement.pose(localPlayerId)!.feetPosition.x).toBe(0);
    movement.stopMove(localPlayerId);
    movement.advance(1);
    expect(movement.inspection().dispatchedIntentCounts["report-position"]).toBe(0);
  });

  it("treats a loader that leaves the cells to a streaming section as resident with no whole-tile load", async () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new ArcRotateCamera("follow", 0, 1, 4, Vector3.Zero(), scene);
    const adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation, { walkSupported: true, speed: sourcedHumanFighterSpeed, collision: { radius: 9, height: 23 }, moveTypes: committedMoveTypes });
    const movement = wireWorldMovement({ adapter, initialSpawns: adapter.initialSpawnEvents(), camera, rules: pawnRules, collisionWorld: createCollisionWorld(), loadCollisionCells: () => Promise.resolve(null),
      staticPlacementIdOf: noStaticPlacementIds, loadedBounds, localPlayerId, runStartOf: () => npcRunsFromFirstTick, validateLocationGateOf: standingPawnValidateLocationGate, signal: new AbortController().signal });
    releases.push(() => { movement.release(); adapter.dispose(); scene.dispose(); engine.dispose(); });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(movement.inspection().collisionCells).toMatchObject({ status: "resident", failure: null, load: null });
  });

  it("answers a click ray and the vertical probe with zero-extent traces through the collision world", async () => {
    const { movement, settle } = await wiredWorld();
    expect(movement.destinationAlongRay({ x: 1, y: 3, z: 0 }, { x: 0, y: -1, z: 0 })).toBeNull();
    expect(movement.collisionSurfaceHeightsAt(1, 0)).toEqual([]);
    await settle();
    const destination = movement.destinationAlongRay({ x: 1, y: 3, z: .5 }, { x: 0, y: -1, z: 0 })!;
    expect(destination.x).toBeCloseTo(1, 4); expect(destination.y).toBeCloseTo(0, 1); expect(destination.z).toBeCloseTo(.5, 4);
    expect(movement.destinationAlongRay({ x: 1, y: 3, z: 0 }, { x: 0, y: 1, z: 0 })).toBeNull();
    const [height] = movement.collisionSurfaceHeightsAt(1, .5);
    expect(height).toBeCloseTo(0, 1);
    expect(movement.collisionSurfaceHeightsAt(30, 30)).toEqual([]);
    expect(() => movement.collisionSurfaceHeightsAt(Number.NaN, 0)).toThrow(RangeError);
  });

  it("finds the floor under a vertical probe when the loaded bounds are flat at the floor height", async () => {
    const movement = await settledMovement({ loadedTerrainBounds: { minimum: { x: -20, y: 0, z: -20 }, maximum: { x: 20, y: 0, z: 20 } } });
    const [height] = movement.collisionSurfaceHeightsAt(1, .5);
    expect(height).toBeCloseTo(0, 1);
  });

  it("finds a hall floor below the loaded terrain bounds inside a subtractive BSP level, starting the column probe in open level space", async () => {
    const hallFloorTopZ = -800, hallCeilingZ = 1000, hallFloorY = hallFloorTopZ / 100, rootAboveHallFloor = { x: 0, y: hallFloorY + .23, z: 0 };
    const hall = await settledMovement({ loadedTerrainBounds: terrainAtFloorZero, boxes: [], bspTreeArrays: subtractiveHallTreeArrays(hallFloorTopZ, hallCeilingZ) });
    expect(hall.groundBelow(rootAboveHallFloor)!.y).toBeCloseTo(hallFloorY, 1);
    expect(hall.collisionSurfaceHeightsAt(0, 0)[0]).toBeCloseTo(hallFloorY, 1);
    expect(hall.destinationAlongRay({ x: 0, y: -1, z: 0 }, { x: 0, y: -1, z: 0 })!.y).toBeCloseTo(hallFloorY, 1);
    const terrainOnly = await settledMovement({ loadedTerrainBounds: terrainAtFloorZero, boxes: [floorSlab(hallFloorTopZ)] });
    expect(terrainOnly.groundBelow(rootAboveHallFloor)).toBeNull();
    expect(terrainOnly.collisionSurfaceHeightsAt(0, 0)).toEqual([]);
    expect(terrainOnly.destinationAlongRay({ x: 0, y: -1, z: 0 }, { x: 0, y: -1, z: 0 })).toBeNull();
  });

  it("starts the column probe at the first open point below the joined level top on a subtractive BSP level", async () => {
    const hallFloorTopZ = -800, hallCeilingZ = 1000, hallFloorY = hallFloorTopZ / 100;
    const terrainAboveCeiling = { minimum: { x: -1, y: 0, z: -1 }, maximum: { x: 1, y: hallCeilingZ / 100 + 2, z: 1 } };
    const hall = await settledMovement({ loadedTerrainBounds: terrainAboveCeiling, boxes: [], bspTreeArrays: subtractiveHallTreeArrays(hallFloorTopZ, hallCeilingZ) });
    expect(hall.collisionSurfaceHeightsAt(0, 0)[0]).toBeCloseTo(hallFloorY, 1);
    const sealed = await settledMovement({ loadedTerrainBounds: terrainAtFloorZero, boxes: [], bspTreeArrays: subtractiveHallTreeArrays(-hallFloorTopZ, hallFloorTopZ) });
    expect(sealed.collisionSurfaceHeightsAt(0, 0)).toEqual([]);
  });

  it("answers the top of an additive BSP brush that rises through the loaded terrain top plus maxStepHeight", async () => {
    const brushTopZ = pawnRules.pawn.maxStepHeight + 32;
    const brush = await settledMovement({ loadedTerrainBounds: terrainAtFloorZero, boxes: [], bspTreeArrays: floorTreeArrays(brushTopZ) });
    expect(brush.collisionSurfaceHeightsAt(0, 0)[0]).toBeCloseTo(brushTopZ / 100, 1);
  });

  it("reaches a walking click ray as far as the diagonal of the loaded terrain bounds joined with the BSP point bounds", async () => {
    const hallFloorTopZ = -800, hallCeilingZ = 1000, terrainHalfWidthMetres = 15;
    const wideTerrain = { minimum: { x: -terrainHalfWidthMetres, y: 0, z: -1 }, maximum: { x: terrainHalfWidthMetres, y: 0, z: 1 } };
    const hall = await settledMovement({ loadedTerrainBounds: wideTerrain, boxes: [], bspTreeArrays: subtractiveHallTreeArrays(hallFloorTopZ, hallCeilingZ) });
    const joinedDiagonal = Math.hypot(2 * terrainHalfWidthMetres * 100, subtractiveHallSpan.maximumY - subtractiveHallSpan.minimumY, hallCeilingZ - hallFloorTopZ);
    const rayReachingFloorAt = (distance: number) => {
      const descent = -hallFloorTopZ / distance;
      return hall.destinationAlongRay({ x: 0, y: 0, z: 0 }, { x: Math.sqrt(1 - descent * descent), y: -descent, z: 0 });
    };
    expect(rayReachingFloorAt(joinedDiagonal - 10)!.y).toBeCloseTo(hallFloorTopZ / 100, 1);
    expect(rayReachingFloorAt(joinedDiagonal + 10)).toBeNull();
  });

  it("counts a malformed or unknown-entity movement record instead of throwing out of the adapter", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const camera = new ArcRotateCamera("follow", 0, 1, 4, Vector3.Zero(), scene);
    let emit!: (event: WorldEvent) => void;
    const movement = wireWorldMovement({ initialSpawns: [], camera, rules: pawnRules, collisionWorld: createCollisionWorld(),
      adapter: { subscribe(listener) { emit = listener; return () => {}; }, dispatch() {} },
      loadCollisionCells: boxCellLoader([floorSlab(0)]).load, staticPlacementIdOf: noStaticPlacementIds, loadedBounds, localPlayerId, runStartOf: () => npcRunsFromFirstTick, validateLocationGateOf: standingPawnValidateLocationGate, signal: new AbortController().signal });
    releases.push(() => { movement.release(); scene.dispose(); engine.dispose(); });
    expect(() => emit({ type: "stop", entityId: "nobody", position: { x: 0, y: 0, z: 0 }, heading: 0 })).not.toThrow();
    expect(() => emit({ type: "move", entityId: "remote", origin: { x: Number.NaN, y: 0, z: 0 }, destination: { x: 0, y: 0, z: 0 }, moveType: 1,
      speeds: { walk: 80, run: 115 }, collision: { radius: 9, height: 23 } })).not.toThrow();
    emit({ type: "skill-cast", casterId: "remote", skillId: 3, level: 1, hitTimeMilliseconds: 1080, magicSkillUseFirstShortList: [] });
    expect(movement.inspection()).toMatchObject({ rejectedRecordCount: 2, lastRejectedRecord: expect.stringContaining("remote move origin") });
    expect(movement.inspection().presenter.pawns).toEqual([]);
  });

  it("pulls the follow camera in front of a wall behind the pivot and restores the zoom when the wall is gone", async () => {
    const { camera, movement, settle } = await wiredWorld({ boxes: [floorSlab(0), blockingBox([0, 200, 100], [512, 16, 128])] });
    await settle();
    camera.alpha = Math.PI / 2; camera.beta = Math.PI / 2; camera.radius = 4; camera.setTarget(new Vector3(0, 1, 0));
    movement.constrainFollowCamera();
    const blocked = movement.inspection().followCamera;
    expect(blocked.desiredRadius).toBe(4);
    expect(blocked.hitDistance).not.toBeNull();
    expect(camera.radius).toBeLessThan(2);
    camera.alpha = -Math.PI / 2;
    movement.constrainFollowCamera();
    expect(movement.inspection().followCamera).toMatchObject({ desiredRadius: 4, hitDistance: null });
    expect(camera.radius).toBeCloseTo(4, 5);
    camera.radius = 6;
    movement.constrainFollowCamera();
    expect(movement.inspection().followCamera.desiredRadius).toBe(6);
  });

  it("keeps the follow camera zoom across camera updates when the wall-clamped radius falls below the camera lower radius limit", async () => {
    const { camera, movement, settle } = await wiredWorld({ boxes: [floorSlab(0), blockingBox([0, 40, 100], [512, 16, 128])] });
    await settle();
    camera.lowerRadiusLimit = .4;
    camera.alpha = Math.PI / 2; camera.beta = Math.PI / 2; camera.radius = 4; camera.setTarget(new Vector3(0, 1, 0));
    movement.constrainFollowCamera();
    camera.update();
    movement.constrainFollowCamera();
    camera.update();
    expect(camera.radius).toBe(.4);
    expect(movement.inspection().followCamera).toMatchObject({ desiredRadius: 4, appliedRadius: .4 });
    camera.alpha = -Math.PI / 2;
    movement.constrainFollowCamera();
    camera.update();
    expect(movement.inspection().followCamera).toMatchObject({ desiredRadius: 4, hitDistance: null });
    expect(camera.radius).toBeCloseTo(4, 5);
  });

  it("RW13-6 hands change-wait-type, die and revive records to the presenter, which snaps only a living remote pawn beyond 200 units (rw13 q6.json f3608ac2)", async () => {
    const { movement, emit, remoteFeet } = await wiredRemotePawnWorld();
    const standing = remoteFeet();
    emit({ type: "die", entityId: "remote" });
    emit({ type: "change-wait-type", entityId: "remote", waitType: "sit", position: { x: 250, y: 0, z: 0 } });
    expect(remoteFeet()).toEqual(standing);
    emit({ type: "revive", entityId: "remote" });
    emit({ type: "change-wait-type", entityId: "remote", waitType: "sit", position: { x: 250, y: 0, z: 0 } });
    expect(remoteFeet()).toMatchObject({ x: 250, y: 0 });
    expect(movement.inspection().rejectedRecordCount).toBe(0);
  });

  it("grounds a presented position on the collision surface below its step height and answers straight walks for the door approach", async () => {
    const { movement, settle } = await wiredWorld({ boxes: [floorSlab(0), blockingBox([100, 0, 64], [16, 512, 64])] });
    expect(movement.groundBelow({ x: 0, y: .5, z: 0 })).toBeNull();
    expect(movement.isStraightWalkBlocked({ x: 0, y: 0, z: 0 }, { x: .5, y: 0, z: 0 }, { radius: 9, height: 23 })).toBe(true);
    await settle();
    const grounded = movement.groundBelow({ x: .4, y: pawnRules.pawn.maxStepHeight / 200, z: .2 })!;
    expect(grounded.x).toBeCloseTo(.4, 4); expect(grounded.z).toBeCloseTo(.2, 4); expect(grounded.y).toBeCloseTo(0, 1);
    expect(movement.groundBelow({ x: 30, y: .1, z: 30 })).toBeNull();
    expect(movement.groundBelow({ x: Number.NaN, y: 0, z: 0 })).toBeNull();
    expect(movement.isStraightWalkBlocked({ x: 0, y: 0, z: 0 }, { x: .5, y: 0, z: 0 }, { radius: 9, height: 23 })).toBe(false);
    expect(movement.isStraightWalkBlocked({ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { radius: 9, height: 23 })).toBe(true);
    const navigation = createCollisionWorldNavigation(movement, { radius: 9, height: 23 });
    expect(navigation.move({ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 })).toEqual({ position: { x: 0, y: 0, z: 0 }, blocked: true });
    expect(navigation.move({ x: 0, y: 0, z: 0 }, { x: .5, y: 0, z: 0 })).toEqual({ position: { x: .5, y: 0, z: 0 }, blocked: false });
    expect(navigation.destination({ x: .3, y: .05, z: 0 })!.y).toBeCloseTo(0, 1);
  });
});
