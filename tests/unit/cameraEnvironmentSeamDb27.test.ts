import { readFileSync } from "node:fs";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it } from "vitest";
import { committedMovementRules } from "../../src/runtime/committedMovementRules";
import { indexNone, type BspNodeArrays } from "../../src/scene/world/bspVisibility/core/bspNodeArrays";
import { locateZone, nodePlaneDot } from "../../src/scene/world/bspVisibility/core/locateZone";
import type { TileVisibilityFrame } from "../../src/scene/world/bspVisibility/core/tileVisibilityFrame";
import { cameraEnvironmentGaps } from "../../src/scene/world/cameraEnvironment";
import { decodeTileLighting } from "../../src/scene/world/lighting/decodeTileLighting";
import type { TileLightingRecords } from "../../src/scene/world/lighting/tileLightingRecords";
import { provideCollisionCellContext } from "../../src/scene/world/movement/collisionCellContext";
import type { CollisionBspTree, CollisionTile } from "../../src/scene/world/movement/core/collisionCell";
import type { CollisionLevelScope, CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import { createSceneViewFog } from "../../src/scene/world/sceneViewFog";
import { buildViewFogScene, type ViewFogTileRegistration, type ViewFogTileRole } from "../../src/scene/world/viewFogScene";
import { startWorldTimeOfDay } from "../../src/scene/world/worldTimeOfDay";
import { sourcePositionToWorld, writeWorldPositionAsSource, type SourcePosition } from "../../src/world/sourceFrame";
import { offPathLeaf, pathNodeArrays, type BspPathNode } from "../support/bspPathNodeArrays";
import { db27LiveSamples, db27ModelReplay, float32BitsOf, float32OfBits, hexNumber, sourcePositionOfBits, type Db27ModelPath } from "../support/db27Fixtures";
import { emptyPartitionNodes } from "../support/emptyPartitionNodes";
import { convertedEnvironmentFogRanges, decodedFogWorkedCaseRecords, fogWorkedCaseTileRecords, frameInZone } from "../support/fogWorkedCaseFixture";
import { fieldRecord, tileLightingArrays, tileLightingPayload, tileLightingRecordsDocument } from "../support/tileLightingFixture";
import { dayNightTimeTables } from "../support/worldTimeOfDayFixture";

interface PointRegionDocument {
  readonly package: { readonly sha256: string; readonly nodeCount: number };
  readonly nodes: readonly BspPathNode[];
}

const frontSide = 1;
const authoredClearFlags = 0x18;
const [liveSample] = db27LiveSamples;
const eyeBits = db27ModelReplay.eyeBinary32, eye = sourcePositionOfBits(eyeBits), livePawn = sourcePositionOfBits(liveSample!.scenePawnXYZ);
const pointRegionDb8 = JSON.parse(readFileSync(new URL("../fixtures/world/point-region-db8-fixtures.json", import.meta.url), "utf8")) as PointRegionDocument;
const pathStepsOf = (path: Db27ModelPath) => path.atCapturedEye.tests.map(test => ({ node: hexNumber(test.index), side: hexNumber(test.side) }));
const scenes: Scene[] = [];
afterEach(() => { for (const scene of scenes.splice(0)) { const engine = scene.getEngine(); scene.dispose(); engine.dispose(); } });

function recordedSideReplayNodeArrays(path: Db27ModelPath): BspNodeArrays {
  const steps = pathStepsOf(path), leaf = hexNumber(path.atCapturedEye.iLeaf), zone = hexNumber(path.atCapturedEye.zoneNumber);
  const nodes = steps.map((step, position): BspPathNode => {
    const next = steps[position + 1]?.node ?? indexNone, onFront = step.side === frontSide, last = next === indexNone;
    const sideLeaf = last ? leaf : offPathLeaf, sideZone = last ? zone : 0;
    return { node: step.node, plane: [0, 0, 0, onFront ? -1 : 1], front: onFront ? next : indexNone, back: onFront ? indexNone : next,
      leaf: onFront ? [offPathLeaf, sideLeaf] : [sideLeaf, offPathLeaf], zone: onFront ? [0, sideZone] : [sideZone, 0] };
  });
  return pathNodeArrays(Math.max(...steps.map(step => step.node)) + 1, nodes);
}

function replayedFrameAtEye(path: Db27ModelPath): TileVisibilityFrame {
  const location = locateZone(recordedSideReplayNodeArrays(path), eye);
  return { ...frameInZone(location.zone), cameraLeaf: location.leaf };
}

const ownRecords = decodedFogWorkedCaseRecords(fogWorkedCaseTileRecords("20_21"));

function neighbourRecordsClearingZoneOne(): TileLightingRecords {
  const document = tileLightingRecordsDocument();
  document.zones[1]!.distanceFog.push(fieldRecord("bClearToFogColor", true));
  const payload = tileLightingPayload(tileLightingArrays(document));
  const fogInfos = ownRecords.fogInfos.slice(0, 3).map(fogInfo => ({ ...fogInfo, record: { ...fogInfo.record!, exportIndex: fogInfo.exportIndex + 1 } }));
  return { ...decodeTileLighting(payload.assetRecord, payload.payloadBytes).records, fogInfos };
}

function seamTile(tileId: "20_20" | "20_21", role: ViewFogTileRole): ViewFogTileRegistration {
  const frame = replayedFrameAtEye(db27ModelReplay.maps[tileId]);
  return { tileId, role, records: tileId === "20_21" ? ownRecords : neighbourRecordsClearingZoneOne(),
    visibility: { frame: () => frame, partitionNodes: emptyPartitionNodes, nodeRangeVisible: () => true, nodeRangeListed: () => true } };
}

function seamViewFog(camera: SourcePosition, pawn: () => SourcePosition, levelScope: () => CollisionLevelScope | null = () => null) {
  const levelScopeTileIds = () => {
    const scope = levelScope();
    return scope === null ? null : new Set([scope.ownerTileId, ...scope.attachedTileIds]);
  };
  const scene = new Scene(new NullEngine());
  scenes.push(scene);
  provideCollisionCellContext(scene, { world: { collisionTile: (tileId: string): CollisionTile => ({ tileId, bspTree: {} as CollisionBspTree, volumes: [], crossTileStatics: { staticMeshes: [], placements: [] } }), levelScope, levelScopeTileIds } as unknown as CollisionWorld,
    rules: committedMovementRules, focusPosition: () => null });
  const cameraWorld = sourcePositionToWorld(camera);
  const view = new FreeCamera("view", new Vector3(cameraWorld.x, cameraWorld.y, cameraWorld.z), scene);
  view.getViewMatrix(true);
  const timeOfDay = startWorldTimeOfDay(scene, { ...dayNightTimeTables(), fogRanges: convertedEnvironmentFogRanges() }, () => 0);
  return { view, viewFog: createSceneViewFog(scene, timeOfDay, { position: () => sourcePositionToWorld(pawn()) }) };
}

describe("DB-27 camera zone at the 20_20 / 20_21 seam, path level", () => {
  it("walks the DB-8 20_21 planes at the eye on the 5 of 10 REA path nodes they list: the eye side and the child on it", () => {
    const path = db27ModelReplay.maps["20_21"];
    expect(pointRegionDb8.package.sha256).toBe(path.mapSha256);
    const model = pathNodeArrays(pointRegionDb8.package.nodeCount, pointRegionDb8.nodes), listed = new Set(pointRegionDb8.nodes.map(node => node.node));
    const steps = pathStepsOf(path), checked: number[] = [];
    steps.forEach((step, position) => {
      if (!listed.has(step.node)) return;
      const side = Math.fround(nodePlaneDot(model, step.node, eye)) >= 0 ? frontSide : 0;
      expect(side, `node ${step.node}`).toBe(step.side);
      expect(side === frontSide ? model.nodeFront[step.node] : model.nodeBack[step.node]).toBe(steps[position + 1]!.node);
      checked.push(step.node);
    });
    expect(checked).toEqual([0x0, 0x4, 0x45e, 0x45f, 0x525]);
  });

  it("replays REA's recorded node and side lists, not client planes, to REA's recorded 20_20 leaf 0x329 zone 1 and 20_21 leaf 0x455 zone 1", () => {
    expect(eyeBits).toEqual(liveSample!.cameraXYZ);
    expect([pathStepsOf(db27ModelReplay.maps["20_20"]).length, pathStepsOf(db27ModelReplay.maps["20_21"]).length]).toEqual([14, 10]);
    expect(locateZone(recordedSideReplayNodeArrays(db27ModelReplay.maps["20_20"]), eye)).toEqual({ leaf: 0x329, zone: 1 });
    expect(locateZone(recordedSideReplayNodeArrays(db27ModelReplay.maps["20_21"]), eye)).toEqual({ leaf: 0x455, zone: 1 });
    expect([db27ModelReplay.maps["20_20"].atCapturedEye.resolvedActor, db27ModelReplay.maps["20_21"].atCapturedEye.resolvedActor])
      .toEqual(["20_20.ZoneInfo1", "20_21.ZoneInfo40"]);
  });
});

describe("DB-27 camera zone at the 20_20 / 20_21 seam, environment level", () => {
  it("takes the root zone, clear, dry fog zone, root volume and L2FogInfo order from 20_21 with the camera on 20_20, on REA's recorded leaves, as the live frames do", () => {
    expect(liveSample).toMatchObject({ main: { name: "20_21.myLevel" }, controller: { xLevel: { name: "20_21.myLevel" } }, pawn: { cachedLevel: { name: "20_21.myLevel" } },
      zoneActor: { name: "20_21.ZoneInfo40" } });
    expect(liveSample!.controller.xyz).toEqual(liveSample!.cameraXYZ);
    expect(hexNumber(liveSample!.zoneFlags) & authoredClearFlags).not.toBe(authoredClearFlags);
    const { viewFog } = seamViewFog(eye, () => livePawn);
    viewFog.registerTile(seamTile("20_20", "resident-tile"));
    viewFog.registerTile(seamTile("20_21", "view-tile"));
    viewFog.advance(1);
    const environment = viewFog.environment(), inspection = viewFog.inspection();
    expect(environment).toMatchObject({ rootLevelTileId: "20_21", cameraZone: hexNumber(liveSample!.zoneNumber), cameraLeaf: 0x455, dryFogLevelTileId: "20_21",
      dryFogZone: 1, rootVolume: { tileId: "20_21", exportIndex: "spawned-default" } });
    expect(environment.cameraLeaf).not.toBe(0x329);
    expect(ownRecords.zones.find(zone => zone.zoneIndex === 1)!.clearToFogColour.status, "stop and ask REA for the 0x08 and 0x10 field mapping")
      .not.toBe("clears-to-fog-colour");
    expect(environment.clearColour).toBe(buildViewFogScene([seamTile("20_21", "view-tile")]).tileViews.get("20_21")!.zonesByIndex.get(1)!.clearColour);
    expect(environment.clearColour.status).not.toBe("zone-fog-colour");
    expect(inspection.levels).toEqual({ controllerLevelTileId: "20_21", pawnLevelTileId: "20_21", dryFogOverrideTrigger: "unported", dryFogOverrideLatched: false });
    expect(inspection.fogInfoOrder[0]!.tileId).toBe("20_21");
    expect(inspection.fogInfoOrder.at(-1)!.tileId).toBe("20_20");
    expect(environment.gaps).not.toContain(cameraEnvironmentGaps.pawnRenderLevelFlagUnresolved);
    expect(environment.gaps).toContain(cameraEnvironmentGaps.volumeLevelSetUnresolved);
    expect(environment.gaps).toContain(cameraEnvironmentGaps.fogInfoResidentLevelOrderUnproven);
  });

  it("holds a 20_20 spawn level after the pawn walks into 20_21 and names fog-view-pawn-render-level-flag-unresolved", () => {
    const { viewFog } = seamViewFog(eye, () => livePawn);
    viewFog.registerTile(seamTile("20_20", "view-tile"));
    viewFog.registerTile(seamTile("20_21", "resident-tile"));
    viewFog.advance(1);
    expect(viewFog.environment()).toMatchObject({ rootLevelTileId: "20_20", cameraLeaf: 0x329, dryFogLevelTileId: "20_20", clearColour: { status: "zone-fog-colour" } });
    expect(viewFog.inspection().levels).toMatchObject({ controllerLevelTileId: "20_20", pawnLevelTileId: "20_20" });
    expect(viewFog.environment().gaps).toContain(cameraEnvironmentGaps.pawnRenderLevelFlagUnresolved);
    expect(viewFog.environment().gaps).not.toContain(cameraEnvironmentGaps.volumeLevelSetUnresolved);
  });

  it("reads the pawn tile against the collision level scope, not the registered tiles, once the stream publishes a scope", () => {
    let scope: CollisionLevelScope = { ownerTileId: "20_20", attachedTileIds: [] };
    const { viewFog } = seamViewFog(eye, () => livePawn, () => scope);
    viewFog.registerTile(seamTile("20_20", "view-tile"));
    viewFog.registerTile(seamTile("20_21", "resident-tile"));
    viewFog.advance(1);
    expect(viewFog.inspection().levels).toMatchObject({ controllerLevelTileId: "20_20", pawnLevelTileId: "20_20" });
    expect(viewFog.environment().gaps).not.toContain(cameraEnvironmentGaps.pawnRenderLevelFlagUnresolved);
    scope = { ownerTileId: "20_20", attachedTileIds: ["20_21"] };
    viewFog.advance(1);
    expect(viewFog.environment().gaps).toContain(cameraEnvironmentGaps.pawnRenderLevelFlagUnresolved);
  });

  it("seeds both held levels from the level set main, not the view-tile role, and keeps that seed across later tile registers and unregisters", () => {
    const { viewFog } = seamViewFog(eye, () => livePawn, () => ({ ownerTileId: "20_20", attachedTileIds: ["20_21"] }));
    const heldLevels = () => viewFog.inspection().levels;
    const unregisterOtherView = viewFog.registerTile(seamTile("20_21", "view-tile"));
    expect(viewFog.inspection().viewTileId).toBe("20_21");
    expect(heldLevels()).toMatchObject({ controllerLevelTileId: "20_20", pawnLevelTileId: "20_20" });
    const unregisterMain = viewFog.registerTile(seamTile("20_20", "resident-tile"));
    expect(heldLevels()).toMatchObject({ controllerLevelTileId: "20_20", pawnLevelTileId: "20_20" });
    unregisterOtherView();
    expect(viewFog.inspection().viewTileId).toBeNull();
    expect(heldLevels()).toMatchObject({ controllerLevelTileId: "20_20", pawnLevelTileId: "20_20" });
    viewFog.advance(1);
    expect(viewFog.environment()).toMatchObject({ rootLevelTileId: "20_20", cameraLeaf: 0x329, dryFogLevelTileId: "20_20" });
    unregisterMain();
    viewFog.registerTile(seamTile("20_21", "resident-tile"));
    expect(heldLevels()).toMatchObject({ controllerLevelTileId: "20_20", pawnLevelTileId: "20_20" });
  });
});

describe("DB-27 binary32 positions in the scene view fog", () => {
  it("round-trips the Babylon camera at the fixture eye to the exact eye bits", () => {
    const { view } = seamViewFog(eye, () => livePawn);
    const source = writeWorldPositionAsSource(view.globalPosition, { x: 0, y: 0, z: 0 });
    expect([source.x, source.y, source.z].map(coordinate => float32BitsOf(Math.fround(coordinate)))).toEqual([...eyeBits]);
  });

  it("lets the tile index round the pawn to binary32, so a pawn under half a ulp below Y 98304 already stands in 20_21", () => {
    const seamY = float32OfBits("0x47c00000"), underHalfUlp = (seamY - float32OfBits("0x47bfffff")) / 4;
    let pawnY = seamY - underHalfUlp;
    const { viewFog } = seamViewFog(eye, () => ({ ...livePawn, y: pawnY }));
    viewFog.registerTile(seamTile("20_20", "view-tile"));
    viewFog.registerTile(seamTile("20_21", "resident-tile"));
    expect(Math.trunc(pawnY)).toBeLessThan(seamY);
    viewFog.advance(1);
    expect(viewFog.environment().gaps).toContain(cameraEnvironmentGaps.pawnRenderLevelFlagUnresolved);
    pawnY = float32OfBits("0x47bfffff");
    viewFog.advance(1);
    expect(viewFog.environment().gaps).not.toContain(cameraEnvironmentGaps.pawnRenderLevelFlagUnresolved);
  });
});
