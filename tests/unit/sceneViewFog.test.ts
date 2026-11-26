import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FOG_CONSTANTS } from "../../src/materials/ue2/model/constants/fogConstants";
import type { FogState } from "../../src/materials/ue2/model/fog";
import { committedMovementRules } from "../../src/runtime/committedMovementRules";
import { cameraEnvironmentGaps } from "../../src/scene/world/cameraEnvironment";
import { decodeTileLighting } from "../../src/scene/world/lighting/decodeTileLighting";
import type { TileLightingRecords } from "../../src/scene/world/lighting/tileLightingRecords";
import { provideCollisionCellContext } from "../../src/scene/world/movement/collisionCellContext";
import type { CollisionBspTree, CollisionTile } from "../../src/scene/world/movement/core/collisionCell";
import type { CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import { createSceneViewFog, nativeViewFogSettings, provideSceneViewFog, sceneViewFogFor, type ViewFogNativeSettings } from "../../src/scene/world/sceneViewFog";
import type { ViewClearColour, ViewFogTileRegistration, ViewFogTileRole } from "../../src/scene/world/viewFogScene";
import { viewPhysicsVolumeGaps } from "../../src/scene/world/viewPhysicsVolumes";
import { startWorldTimeOfDay } from "../../src/scene/world/worldTimeOfDay";
import { emptyPartitionNodes } from "../support/emptyPartitionNodes";
import { decodedFogWorkedCaseRecords, fogWorkedCaseTileRecords, frameInZone, levelInfoRecord, physicsVolumeRecord } from "../support/fogWorkedCaseFixture";
import { fieldRecord, tileLightingArrays, tileLightingModel, tileLightingPayload, tileLightingRecordsDocument } from "../support/tileLightingFixture";
import { dayNightTimeTables } from "../support/worldTimeOfDayFixture";

interface Db25Fixtures {
  readonly source: { readonly commit: string; readonly manifestSha256: string; readonly files: Record<string, string> };
  readonly fogSlots: readonly { readonly name: string; readonly terrainClipRange: number; readonly keepMinFrameRate: boolean; readonly slot: number;
    readonly startSourceUnits: number; readonly endSourceUnits: number }[];
  readonly envIntFog: { readonly startRanges: readonly number[]; readonly endRanges: readonly number[] };
  readonly entryMapMode: Record<string, readonly [string, string]>;
  readonly fogInfoOrder: readonly { readonly viewLevel: string; readonly otherLevel: string; readonly order: readonly string[] }[];
}

const db25 = JSON.parse(readFileSync(new URL("../fixtures/environment/main-view-fog-db25-fixtures.json", import.meta.url), "utf8")) as Db25Fixtures;
const scenes: Scene[] = [];
afterEach(() => { for (const scene of scenes.splice(0)) { const engine = scene.getEngine(); scene.dispose(); engine.dispose(); } });

function viewFogOn(settings: ViewFogNativeSettings = nativeViewFogSettings, collisionTile: CollisionTile | null = null) {
  const scene = new Scene(new NullEngine());
  scenes.push(scene);
  if (collisionTile !== null) provideCollisionCellContext(scene, { world: { collisionTile: (tileId: string) => tileId === collisionTile.tileId ? collisionTile : null, levelScope: () => null, levelScopeTileIds: () => null } as unknown as CollisionWorld,
    rules: committedMovementRules, focusPosition: () => null });
  const timeOfDay = startWorldTimeOfDay(scene, { ...dayNightTimeTables(), fogRanges: db25.envIntFog }, () => 0);
  return { scene, viewFog: createSceneViewFog(scene, timeOfDay, { position: () => null }, settings) };
}

function tileIn(tileId: string, records: TileLightingRecords, cameraZone: () => number, role: ViewFogTileRole = "view-tile"): ViewFogTileRegistration {
  return { tileId, role, records, visibility: { frame: () => frameInZone(cameraZone()), partitionNodes: emptyPartitionNodes, nodeRangeVisible: () => true,
    nodeRangeListed: () => true } };
}

const recordsWithoutFogInfos = { ...tileLightingModel().records, fogInfos: [] };
const waterVolumeExportIndex = 8;

function waterTileRecords(): TileLightingRecords {
  const document = { ...tileLightingRecordsDocument(), fogInfos: [], levelInfos: [levelInfoRecord(null)],
    physicsVolumes: [physicsVolumeRecord(waterVolumeExportIndex, "20_21.WaterVolume8", { Brush: null, Location: { X: 0, Y: 0, Z: 0 } })] };
  const payload = tileLightingPayload(tileLightingArrays(document));
  return decodeTileLighting(payload.assetRecord, payload.payloadBytes).records;
}

const waterCollisionTileWithoutBrushVolumes: CollisionTile = { tileId: "20_21", bspTree: {} as CollisionBspTree, volumes: [], crossTileStatics: { staticMeshes: [], placements: [] } };

describe("one scene view fog per scene", () => {
  it("pins the DB-25 fixtures by sha256", () => {
    expect(db25.source).toMatchObject({ commit: "98e227efe5a927ee223dd82986ba8d1a37bbeb4a",
      manifestSha256: "173203f1b0a34bfebda3ea1fa98cc2d5e19674400944492260575e5d0b042216" });
    expect(db25.source.files).toEqual({ "db25.json": "fa3bf771ce3cd87f1cae9993863e962740bf20d1e96296fd88ba9e073c47209d",
      "fog-slots.json": "7ae341d8f9b542e0fa6df257a8c9efdc2d9ee12030e5b0f1ec4dca8bd8f0e66d", "fog-manager.json": "a8268b096a6d000767b66f2f7eb860f015128f9f26c8c047896a11406c0d17c0",
      "fog-switches.json": "987852762a750432e63fc70d7b903301b225fc028927e18825369420a88973dc",
      "volume-selection.json": "bc96ecd31f8b504e7f3d87cbea3e7e40cdc784a01404127e187a176400d5a7fc",
      "water-history.json": "3ea5d71bf5f9e2b421510295d7353bcced4bd4d97a5bf56b5e333741cf659dfb",
      "live-20_20.json": "85134520eaa7b73af9a0673664a67f19e8b5c2ed2a6d7f703803686ac6e12c5e" });
  });

  it("drives every registered tile from one manager and, with no level scope published, seeds both held levels from the view tile even when a resident tile registers first", () => {
    const { viewFog } = viewFogOn();
    viewFog.registerTile(tileIn("20_20", recordsWithoutFogInfos, () => 2, "resident-tile"));
    const unregisterView = viewFog.registerTile(tileIn("20_21", recordsWithoutFogInfos, () => 1));
    viewFog.advance(1);
    expect(viewFog.inspection()).toMatchObject({ viewTileId: "20_21", registeredTileIds: ["20_20", "20_21"],
      levels: { controllerLevelTileId: "20_21", pawnLevelTileId: "20_21", dryFogOverrideTrigger: "unported", dryFogOverrideLatched: false },
      cameraEnvironment: { rootLevelTileId: "20_21", cameraZone: 1, dryFogLevelTileId: "20_21", dryFogZone: 1, fog: { source: "camera-zone" } } });
    expect(viewFog.environment().gaps).toEqual([]);
    expect(viewFog.inspection().fogTransition.state).toMatchObject({ targetStart: 100, targetEnd: 20000, start: 100, end: 20000, remaining: 0 });
    unregisterView();
    viewFog.advance(1);
    expect(viewFog.inspection()).toMatchObject({ viewTileId: null, registeredTileIds: ["20_20"], levels: { controllerLevelTileId: null, pawnLevelTileId: null },
      cameraEnvironment: { rootLevelTileId: null, cameraZone: -1, dryFogLevelTileId: null } });
    expect(viewFog.environment().gaps).toEqual([cameraEnvironmentGaps.cameraZoneUnknown]);
  });

  it("lists the controller level tile's L2FogInfo actors first, then each other tile's in registration order, each record once (DB-25 Q6)", () => {
    const viewLevel = decodedFogWorkedCaseRecords(fogWorkedCaseTileRecords("20_21"));
    const [first, second, third] = viewLevel.fogInfos;
    const otherLevel = { ...recordsWithoutFogInfos, fogInfos: [first!, second!, third!].map(fogInfo => ({ ...fogInfo, record: { ...fogInfo.record!, exportIndex: fogInfo.exportIndex + 1 } })) };
    const twoLevel = db25.fogInfoOrder.find(entry => entry.viewLevel === "20_21" && entry.otherLevel === "19_22")!;
    const reversed = db25.fogInfoOrder.find(entry => entry.viewLevel === "19_22" && entry.otherLevel === "20_21")!;
    const levelsOf = (order: readonly { readonly tileId: string }[]) => order.map(entry => entry.tileId);
    const viewFirst = viewFogOn().viewFog;
    viewFirst.registerTile(tileIn("20_21", viewLevel, () => 1));
    viewFirst.registerTile(tileIn("19_22", otherLevel, () => 1, "resident-tile"));
    viewFirst.registerTile(tileIn("20_21-again", { ...recordsWithoutFogInfos, fogInfos: viewLevel.fogInfos.slice(0, 2) }, () => 1, "resident-tile"));
    expect(levelsOf(viewFirst.inspection().fogInfoOrder)).toEqual(twoLevel.order.map(name => name.slice(0, 5)));
    const residentFirst = viewFogOn().viewFog;
    residentFirst.registerTile(tileIn("19_22", otherLevel, () => 1, "resident-tile"));
    residentFirst.registerTile(tileIn("20_21", viewLevel, () => 1));
    expect(levelsOf(residentFirst.inspection().fogInfoOrder)).toEqual(twoLevel.order.map(name => name.slice(0, 5)));
    const otherView = viewFogOn().viewFog;
    otherView.registerTile(tileIn("19_22", otherLevel, () => 1));
    otherView.registerTile(tileIn("20_21", viewLevel, () => 1, "resident-tile"));
    expect(levelsOf(otherView.inspection().fogInfoOrder)).toEqual(reversed.order.map(name => name.slice(0, 5)));
    expect(FOG_CONSTANTS.localListOrder.runtimeDefault).toBe("view-level-then-resident-levels");
  });

  it("notifies a fog observer at once, then exactly once per changed tuple and never on an unchanged frame, and frames only while a tile is registered", async () => {
    const { scene, viewFog } = viewFogOn();
    const observed: FogState[] = [];
    const release = viewFog.observeFog(fog => observed.push(fog));
    expect(observed).toHaveLength(1);
    const observersBefore = scene.onBeforeRenderObservable.observers.length;
    let cameraZone = 1;
    const unregister = viewFog.registerTile(tileIn("20_21", recordsWithoutFogInfos, () => cameraZone));
    expect(scene.onBeforeRenderObservable.observers.length).toBe(observersBefore + 1);
    viewFog.advance(1);
    viewFog.advance(1);
    viewFog.advance(1);
    expect(observed).toHaveLength(2);
    expect(viewFog.inspection().fogRevision).toBe(1);
    cameraZone = 2;
    viewFog.advance(1);
    viewFog.advance(1);
    expect(observed.map(fog => fog.source)).toEqual(["none", "camera-zone", "zone-without-fog"]);
    release();
    cameraZone = 1;
    viewFog.advance(1);
    expect(observed).toHaveLength(3);
    unregister();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(scene.onBeforeRenderObservable.observers.length).toBe(observersBefore);
  });

  it("keeps the view zones when a resident tile registers or leaves, so no clear colour or zone tuple fog listener fires on an unchanged view", () => {
    const document = tileLightingRecordsDocument();
    document.zones[1]!.distanceFog.push(fieldRecord("bClearToFogColor", true));
    const payload = tileLightingPayload(tileLightingArrays(document));
    const records = { ...decodeTileLighting(payload.assetRecord, payload.payloadBytes).records, fogInfos: [] };
    const { viewFog } = viewFogOn({ ...nativeViewFogSettings, entryMapMode: 1 });
    viewFog.registerTile(tileIn("20_21", records, () => 1));
    const fogs: FogState[] = [], clears: ViewClearColour[] = [];
    viewFog.observeFog(fog => fogs.push(fog));
    viewFog.observeClearColour(clearColour => clears.push(clearColour));
    viewFog.advance(1);
    expect(fogs.at(-1)).toMatchObject({ enabled: true, source: "camera-zone" });
    expect(clears.at(-1)).toMatchObject({ status: "zone-fog-colour", zoneIndex: 1 });
    const [fogCount, clearCount] = [fogs.length, clears.length];
    const unregisterResident = viewFog.registerTile(tileIn("20_20", recordsWithoutFogInfos, () => 1, "resident-tile"));
    viewFog.advance(1);
    unregisterResident();
    viewFog.advance(1);
    expect([fogs.length, clears.length]).toEqual([fogCount, clearCount]);
  });

  it("picks the Env.int fog preset by TerrainCR and Lower Detail as DB-25 Q4 replays: CR 6 slot 3, stock CR 8 slot 5, Lower Detail slot 1, and the actor FogRange by the live GL2TerrainCR", () => {
    expect(db25.fogSlots.map(slot => slot.name)).toEqual(["terrainCR_6_normal", "terrainCR_8_normal", "terrainCR_8_keepMinFrameRate_1"]);
    for (const slot of db25.fogSlots) {
      const { viewFog } = viewFogOn({ ...nativeViewFogSettings, terrainClipRange: slot.terrainClipRange, keepMinFrameRate: slot.keepMinFrameRate });
      expect(viewFog.inspection().settings.preset).toEqual({ slot: slot.slot - 1, startSourceUnits: slot.startSourceUnits, endSourceUnits: slot.endSourceUnits });
      expect(viewFog.inspection().fogTransition.state).toMatchObject({ targetStart: slot.startSourceUnits, targetEnd: slot.endSourceUnits });
    }
    expect(db25.fogSlots.map(slot => viewFogOn({ ...nativeViewFogSettings, terrainClipRange: slot.terrainClipRange, keepMinFrameRate: slot.keepMinFrameRate })
      .viewFog.inspection().settings.fogInfoRangeSlot)).toEqual([2, 4, 0]);
    expect(viewFogOn({ ...nativeViewFogSettings, keepMinFrameRate: true, netLogin: false }).viewFog.inspection().settings.fogInfoRangeSlot).toBe(4);
    expect([FOG_CONSTANTS.terrainClipRange.runtimeDefault, FOG_CONSTANTS.keepMinFrameRate.runtimeDefault, FOG_CONSTANTS.netLogin.runtimeDefault]).toEqual([8, false, true]);
  });

  it("bypasses the empty-list manager updates while the entry map flag 0x10c51050 is set, which the world captures read as 0 (DB-25 Q5)", () => {
    expect(db25.entryMapMode).toEqual({ stockLobby: ["0x03041050", "0x00000001"], "20_20": ["0x03051050", "0x00000000"], "20_21": ["0x03021050", "0x00000000"] });
    expect(FOG_CONSTANTS.entryMapMode.runtimeDefault).toBe(0);
    const { viewFog } = viewFogOn({ ...nativeViewFogSettings, entryMapMode: 1 });
    viewFog.registerTile(tileIn("20_21", recordsWithoutFogInfos, () => 1));
    const before = structuredClone(viewFog.inspection().fogTransition.state);
    viewFog.advance(1);
    expect(viewFog.inspection().fogTransition).toMatchObject({ route: "entry-map-bypass", state: before });
    expect(viewFog.environment().fog).toMatchObject({ enabled: true, source: "camera-zone", startSourceUnits: 100, endSourceUnits: 20000 });
  });

  it("queries the camera position against the view tile's water volume: direct entry, the Env.int blend, a settled frame without a new revision, and the dry fog back", () => {
    const { scene, viewFog } = viewFogOn(nativeViewFogSettings, waterCollisionTileWithoutBrushVolumes);
    const camera = new FreeCamera("view", new Vector3(0, 0, 0), scene);
    camera.getViewMatrix(true);
    viewFog.registerTile(tileIn("20_21", waterTileRecords(), () => 1));
    viewFog.advance(1);
    expect(viewFog.environment()).toMatchObject({ route: "volume-direct", fog: { source: "volume", startSourceUnits: 8, endSourceUnits: 2000 } });
    viewFog.advance(1);
    expect(viewFog.environment()).toMatchObject({ route: "volume-history", fog: { source: "volume", colour: [39 / 255, 87 / 255, 126 / 255], startSourceUnits: 200,
      endSourceUnits: 3000 } });
    const settledRevision = viewFog.inspection().fogRevision;
    viewFog.advance(1);
    expect(viewFog.inspection()).toMatchObject({ fogRevision: settledRevision, volume: { selected: { tileId: "20_21", exportIndex: waterVolumeExportIndex,
      object: "20_21.WaterVolume8", priority: 0 }, route: "volume-history", ratio: 1, timer: 1000000, previous: "20_21.WaterVolume8" } });
    expect(viewFog.environment().gaps).toEqual([]);
    camera.position.x = 10;
    camera.getViewMatrix(true);
    viewFog.advance(1);
    expect(viewFog.environment()).toMatchObject({ route: "empty-list", rootVolume: { exportIndex: "spawned-default", priority: -1000000 },
      fog: { source: "camera-zone", startSourceUnits: 100, endSourceUnits: 20000 } });
    expect(viewFog.inspection().volume).toMatchObject({ previous: "20_21.spawned-default", ratio: 1 });
  });

  it("skips the volume query with fog-volume-collision-world-absent when the scene has no collision cell context", () => {
    const { scene, viewFog } = viewFogOn();
    new FreeCamera("view", new Vector3(0, 0, 0), scene).getViewMatrix(true);
    viewFog.registerTile(tileIn("20_21", waterTileRecords(), () => 1));
    viewFog.advance(1);
    expect(viewFog.environment()).toMatchObject({ route: "empty-list", rootVolume: null, fog: { source: "camera-zone" } });
    expect(viewFog.environment().gaps).toEqual([viewPhysicsVolumeGaps.collisionWorldAbsent]);
  });

  it("is provided once per scene and disposed with its provider", () => {
    const { scene, viewFog } = viewFogOn();
    const withdraw = provideSceneViewFog(scene, viewFog);
    expect(sceneViewFogFor(scene)).toBe(viewFog);
    expect(() => provideSceneViewFog(scene, viewFog)).toThrow("already has a scene view fog provider");
    const listener = vi.fn();
    viewFog.observeFog(listener);
    withdraw();
    expect(sceneViewFogFor(scene)).toBeNull();
    expect(() => viewFog.registerTile(tileIn("20_21", recordsWithoutFogInfos, () => 1))).toThrow("disposed");
  });
});
