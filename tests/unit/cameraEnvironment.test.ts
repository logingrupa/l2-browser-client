import { describe, expect, it, vi } from "vitest";
import type { NativeMaterial } from "../../src/materials/ue2/babylon/material";
import { FOG_CONSTANTS } from "../../src/materials/ue2/model/constants/fogConstants";
import { FOG_DISABLED, FOG_UNRESOLVED, FOG_ZONE_WITHOUT_FOG } from "../../src/materials/ue2/model/fog";
import { cameraEnvironmentGaps, createCameraEnvironmentEvaluator, type CameraEnvironmentFrameSources } from "../../src/scene/world/cameraEnvironment";
import { createCameraFogTransition } from "../../src/scene/world/cameraFogTransition";
import type { TileVisibilityFrame } from "../../src/scene/world/bspVisibility/core/tileVisibilityFrame";
import { decodeTileLighting } from "../../src/scene/world/lighting/decodeTileLighting";
import type { TileLightingRecords } from "../../src/scene/world/lighting/tileLightingRecords";
import { bindSkyEnvironmentColours } from "../../src/scene/world/skyEnvironmentColours";
import { buildViewFogScene, viewClearWithoutFogColourReason, zoneTupleUnstagedReasonPrefix } from "../../src/scene/world/viewFogScene";
import {
  createViewPhysicsVolumeSelection, viewPhysicsVolumeGaps, viewTilePhysicsVolumesOf, type ViewPhysicsVolume, type ViewPhysicsVolumeSelection,
} from "../../src/scene/world/viewPhysicsVolumes";
import { emptyPartitionNodes } from "../support/emptyPartitionNodes";
import { heldViewLevels } from "../support/heldViewLevels";
import { fogWorkedCaseLevelActorSlot, frameInZone } from "../support/fogWorkedCaseFixture";
import { fieldRecord, tileLightingArrays, tileLightingModel, tileLightingPayload, tileLightingRecordsDocument } from "../support/tileLightingFixture";
import { shippedSkyBindings, shippedWaterVolumeFogTuple } from "../support/worldTimeOfDayFixture";

const records = tileLightingModel().records;
const preset = { slot: 4, startSourceUnits: 8192, endSourceUnits: 20480 };
const fogInfoLocation = { x: 28491.390625, y: 110465.5, z: -1361.5125732421875 };
const pawnOutsideFogInfo = { ...fogInfoLocation, x: fogInfoLocation.x + 10000 };
const hazeBytes = [188, 203, 224] as const;
const tileVolumes = viewTilePhysicsVolumesOf("20_21", records.physicsVolumes);
const waterVolume = tileVolumes.volumesByExportIndex.get(8)!, dryVolume = tileVolumes.volumesByExportIndex.get(9)!;
const selectionOf = (volume: ViewPhysicsVolume | null, unresolvedReasons: readonly string[] = [], octreeTieOrderUnproven = false): ViewPhysicsVolumeSelection =>
  ({ volume, unresolvedReasons, octreeTieOrderUnproven });

function recordsOf(document: ReturnType<typeof tileLightingRecordsDocument>): TileLightingRecords {
  const payload = tileLightingPayload(tileLightingArrays(document));
  return decodeTileLighting(payload.assetRecord, payload.payloadBytes).records;
}

function evaluatorOn(tileRecords: TileLightingRecords, frame: TileVisibilityFrame | null, entryMapMode = 0) {
  return transitionEvaluatorOn(tileRecords, frame, entryMapMode).advance;
}

function transitionEvaluatorOn(tileRecords: TileLightingRecords, frame: TileVisibilityFrame | null, entryMapMode = 0) {
  const transition = createCameraFogTransition(preset, 1);
  const evaluator = createCameraEnvironmentEvaluator(transition, { preset, fogInfoRangeSlot: preset.slot, entryMapMode, viewportFogFlag: true,
    waterVolumeFog: shippedWaterVolumeFogTuple });
  const scene = buildViewFogScene([{ tileId: "20_21", role: "view-tile", records: tileRecords,
    visibility: { frame: () => frame, partitionNodes: emptyPartitionNodes, nodeRangeVisible: () => true, nodeRangeListed: () => true } }]);
  const advance = (change: Partial<CameraEnvironmentFrameSources> = {}) => evaluator.advance(scene, { hour: 12, referencePawnSourcePosition: pawnOutsideFogInfo,
    hazeColour: () => ({ status: "resolved", value: hazeBytes }), deltaSeconds: 1, rootVolume: createViewPhysicsVolumeSelection(), levels: heldViewLevels("20_21"),
    ...change });
  return { transition, evaluator, advance };
}

describe("camera environment evaluator", () => {
  it("takes the camera zone from the view tile frame and, with the local list empty, settles on its ZoneInfo distance fog", () => {
    const environment = evaluatorOn(records, frameInZone(1))();
    expect(environment).toMatchObject({ cameraZone: 1, route: "empty-list" });
    expect(environment.fog).toEqual({ enabled: true, source: "camera-zone", colour: [95 / 255, 112 / 255, 116 / 255], startSourceUnits: 100, endSourceUnits: 20000 });
    expect(environment.gaps).toEqual([]);
    expect(environment.rootVolume).toBeNull();
  });

  it("routes an empty list in a terrain zone to the haze colour over the Env.int preset", () => {
    const advance = evaluatorOn(records, frameInZone(3));
    advance();
    expect(advance().fog).toEqual({ enabled: true, source: "terrain-zone-environment", colour: [188 / 255, 203 / 255, 224 / 255], startSourceUnits: 8192,
      endSourceUnits: 20480 });
  });

  it("keeps fog off in a zone without distance fog and names an unresolved, unknown or unlisted zone", () => {
    expect(evaluatorOn(records, frameInZone(2))().fog).toBe(FOG_ZONE_WITHOUT_FOG);
    const unresolved = evaluatorOn(records, frameInZone(0))();
    expect(unresolved.fog).toBe(FOG_UNRESOLVED);
    expect(unresolved.gaps).toContain("lighting-zone-fog-unresolved:0:bDistanceFog");
    const unknown = evaluatorOn(records, null)();
    expect(unknown).toMatchObject({ cameraZone: -1, fog: FOG_DISABLED, clearColour: { status: "unresolved", reason: cameraEnvironmentGaps.cameraZoneUnknown } });
    expect(unknown.gaps).toContain(cameraEnvironmentGaps.cameraZoneUnknown);
    expect(evaluatorOn(records, frameInZone(9))().gaps).toContain("lighting-zone-unlisted:9");
  });

  it("names a decoded zone fog range whose end does not pass its start as a gap instead of throwing in the frame loop", () => {
    const document = tileLightingRecordsDocument();
    document.zones[1]!.distanceFog.find(record => record.field === "DistanceFogEnd")!.value = 100;
    const environment = evaluatorOn(recordsOf(document), frameInZone(1))();
    expect(environment.fog).toBe(FOG_UNRESOLVED);
    expect(environment.gaps).toContain("lighting-zone-fog-range-not-increasing:1:100:100");
  });

  it("clears to the authored zone DistanceFogColor under bClearToFogColor and names the clear of every other zone, with no ShowFlags test", () => {
    const document = tileLightingRecordsDocument();
    document.zones[1]!.distanceFog.push(fieldRecord("bClearToFogColor", true));
    document.zones[2]!.distanceFog.push(fieldRecord("bClearToFogColor", null, "ue-zero"));
    const clearRecords = recordsOf(document);
    expect(clearRecords.zones[1]).toMatchObject({ distanceFogAlpha: 0, clearToFogColour: { status: "clears-to-fog-colour", rgbBytes: [95, 112, 116] } });
    const noFlagEvaluator = createCameraEnvironmentEvaluator(createCameraFogTransition(preset, 1), { preset, fogInfoRangeSlot: preset.slot, entryMapMode: 0, viewportFogFlag: false,
      waterVolumeFog: shippedWaterVolumeFogTuple });
    const scene = buildViewFogScene([{ tileId: "20_21", role: "view-tile", records: clearRecords,
      visibility: { frame: () => frameInZone(1), partitionNodes: emptyPartitionNodes, nodeRangeVisible: () => true, nodeRangeListed: () => true } }]);
    const withoutShowFlag = noFlagEvaluator.advance(scene, { hour: 12, referencePawnSourcePosition: pawnOutsideFogInfo, hazeColour: () => ({ status: "resolved", value: hazeBytes }),
      deltaSeconds: 1, rootVolume: createViewPhysicsVolumeSelection(), levels: heldViewLevels("20_21") });
    expect(withoutShowFlag.fog).toBe(FOG_ZONE_WITHOUT_FOG);
    expect(withoutShowFlag.clearColour).toEqual({ status: "zone-fog-colour", zoneIndex: 1, rgbBytes: [95, 112, 116] });
    expect(evaluatorOn(clearRecords, frameInZone(2))().clearColour).toEqual({ status: "unresolved", reason: viewClearWithoutFogColourReason });
    expect(evaluatorOn(records, frameInZone(1))().clearColour).toEqual({ status: "unresolved", reason: "lighting-zone-fog-unresolved:1:bClearToFogColor" });
  });

  it("hands the sky the retained L2FogInfo list with its weights and hour, or the missing reference pawn, or the first unresolved record", () => {
    const [fogInfo] = records.fogInfos;
    expect(evaluatorOn(records, frameInZone(1))({ referencePawnSourcePosition: fogInfoLocation }).retainedFogInfos)
      .toEqual({ status: "listed", hour: 12, fogInfos: [{ fogInfo: fogInfo!.record, weight: 1 }] });
    expect(evaluatorOn(records, frameInZone(1))().retainedFogInfos).toEqual({ status: "listed", hour: 12, fogInfos: [] });
    const pawnAbsent = evaluatorOn(records, frameInZone(1))({ referencePawnSourcePosition: null });
    expect(pawnAbsent.retainedFogInfos).toEqual({ status: "unresolved", reason: cameraEnvironmentGaps.fogInfoReferencePawnAbsent });
    expect(pawnAbsent.fog).toBe(FOG_UNRESOLVED);
    const unresolvedReason = "lighting-fog-info-unresolved:9237:FogRange3";
    const withUnresolved = { ...records, fogInfos: [...records.fogInfos, { exportIndex: 9237, levelActorSlot: fogWorkedCaseLevelActorSlot("20_21", 9237), tickFlags: null, record: null, unresolvedReason }] };
    const environment = evaluatorOn(withUnresolved, frameInZone(1))({ referencePawnSourcePosition: fogInfoLocation });
    expect(environment.retainedFogInfos).toEqual({ status: "unresolved", reason: unresolvedReason });
    expect(environment.gaps).toContain(unresolvedReason);
  });

  it("keeps the published fog and sky fog objects on a frame whose tuple is unchanged and replaces them only on a change", () => {
    const advance = evaluatorOn(records, frameInZone(1));
    const settled = advance();
    const { fog, skyFog } = settled;
    expect(advance()).toMatchObject({ fog, skyFog });
    expect(settled.skyFog).toEqual({ route: "inherit-level", fog: settled.fog });
    const moved = advance({ referencePawnSourcePosition: fogInfoLocation });
    expect(moved.fog).not.toBe(fog);
    expect(moved).toMatchObject({ route: "local-list", fog: { source: "local-fog-list" } });
  });

  it("returns the zone tuple without stepping the manager while the entry map mode is set and the local list is empty", () => {
    const environment = evaluatorOn(records, frameInZone(1), 1)({ deltaSeconds: Math.fround(1 / 60) });
    expect(environment.route).toBe("entry-map-bypass");
    expect(environment.fog).toEqual({ enabled: true, source: "camera-zone", colour: [95 / 255, 112 / 255, 116 / 255], startSourceUnits: 100, endSourceUnits: 20000 });
  });

  it("keeps fog off in a zone without distance fog on the entry map bypass and names the unstaged tuple of a terrain zone", () => {
    const fogOff = evaluatorOn(records, frameInZone(2), 1)();
    expect(fogOff).toMatchObject({ route: "entry-map-bypass", fog: FOG_ZONE_WITHOUT_FOG });
    expect(fogOff.gaps).not.toContain(`${zoneTupleUnstagedReasonPrefix}2`);
    const terrain = evaluatorOn(records, frameInZone(3), 1)();
    expect(terrain).toMatchObject({ route: "entry-map-bypass", fog: FOG_UNRESOLVED });
    expect(terrain.gaps).toContain(`${zoneTupleUnstagedReasonPrefix}3`);
  });

  it("takes a selected volume with bDistanceFog outright, in a zone without bDistanceFog and with the entry map mode set, and needs no reference pawn", () => {
    const environment = evaluatorOn(records, frameInZone(2), 1)({ referencePawnSourcePosition: null, rootVolume: selectionOf(waterVolume) });
    expect(environment).toMatchObject({ route: "volume-direct", rootVolume: waterVolume,
      fog: { enabled: true, source: "volume", colour: [32 / 255, 64 / 255, 128 / 255], startSourceUnits: 8, endSourceUnits: 2000 } });
    expect(environment.gaps).toEqual([]);
    expect(environment.retainedFogInfos).toEqual({ status: "listed", hour: 12, fogInfos: [] });
  });

  it("colours the sky materials from the hourly environment on a volume frame, not the L2FogInfo list the pawn stands in, and keeps the volume fog on the sky pass", () => {
    expect(FOG_CONSTANTS.volumeSkyMaterialColour).toMatchObject({ status: "confirmed-interlude", runtimeDefault: "hourly-environment" });
    expect(FOG_CONSTANTS.volumeSkyMaterialColour.provenance).toMatch(/0x1065f9c7 with \(scene, 0, 0, 0, 0\).*GetSkyBoxColor 0x105171c0, GetHazeColor 0x1051c3c0 and GetCloudColor 0x1051c9c0.*0x1065f474/);
    const skyRgbOn = (rootVolume: ViewPhysicsVolumeSelection) => {
      const environment = evaluatorOn(records, frameInZone(1))({ referencePawnSourcePosition: fogInfoLocation, rootVolume });
      const overrideColourSourceRgb = vi.fn<NativeMaterial["overrideColourSourceRgb"]>();
      const writer = bindSkyEnvironmentColours([{ nativeMaterial: { overrideColourSourceRgb } as unknown as NativeMaterial,
        colorModifierNodes: ["L2_Skies.Shaders.SkybackgroundColor"] }], { retainedFogInfos: () => environment.retainedFogInfos,
        tableColours: () => shippedSkyBindings.map(binding => ({ ...binding, colour: { status: "resolved", value: [66, 124, 176] } })) });
      writer.write();
      return { environment, sky: writer.inspection().find(entry => entry.setupKey === "SKYBOX")! };
    };
    const listFrame = skyRgbOn(createViewPhysicsVolumeSelection());
    expect(listFrame.environment.route).toBe("local-list");
    expect(listFrame.sky.localFogInfoCount).toBe(1);
    expect(listFrame.sky.writtenRgb).not.toEqual([66, 124, 176]);
    const volumeFrame = skyRgbOn(selectionOf(waterVolume));
    expect(volumeFrame.environment).toMatchObject({ route: "volume-direct", gaps: [], skyFog: { route: "inherit-level", fog: volumeFrame.environment.fog } });
    expect(volumeFrame.environment.fog).toMatchObject({ source: "volume", startSourceUnits: 8, endSourceUnits: 2000 });
    expect(volumeFrame.sky).toMatchObject({ tableRgb: [66, 124, 176], localFogInfoCount: 0, writtenRgb: [66, 124, 176], materialColourSource: "environment-write",
      reason: null });
  });

  it("leaves the manager untouched through the water frames and restores the dry fog on the first frame back in a volume without fog", () => {
    const { transition, advance } = transitionEvaluatorOn({ ...records, fogInfos: [] }, frameInZone(1));
    const dryFog = advance({ rootVolume: selectionOf(dryVolume) }).fog;
    expect(dryFog).toMatchObject({ source: "camera-zone", startSourceUnits: 100, endSourceUnits: 20000 });
    const managerBefore = transition.inspection();
    expect(advance({ rootVolume: selectionOf(waterVolume) }).route).toBe("volume-direct");
    const settled = advance({ rootVolume: selectionOf(waterVolume) });
    expect(settled).toMatchObject({ route: "volume-history", fog: { source: "volume", colour: [39 / 255, 87 / 255, 126 / 255], startSourceUnits: 200, endSourceUnits: 3000 } });
    expect(advance({ rootVolume: selectionOf(waterVolume) }).fog).toBe(settled.fog);
    expect(transition.inspection()).toEqual(managerBefore);
    const back = advance({ rootVolume: selectionOf(dryVolume) });
    expect(back.route).toBe("empty-list");
    expect(back.fog).toEqual(dryFog);
  });

  it("lists the selection's unresolved reasons and the unproven octree tie order every frame", () => {
    const environment = evaluatorOn(records, frameInZone(1))({ rootVolume: selectionOf(waterVolume, ["fog-volume-candidate-unresolved:20_21:77:record-missing"], true) });
    expect(environment.gaps).toEqual(["fog-volume-candidate-unresolved:20_21:77:record-missing", "fog-volume-octree-tie-order-unproven"]);
    expect(viewPhysicsVolumeGaps.octreeTieOrderUnproven).toBe("fog-volume-octree-tie-order-unproven");
  });
});
