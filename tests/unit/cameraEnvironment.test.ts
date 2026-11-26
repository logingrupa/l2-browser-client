import { describe, expect, it } from "vitest";
import { FOG_DISABLED, FOG_UNRESOLVED, FOG_ZONE_WITHOUT_FOG } from "../../src/materials/ue2/model/fog";
import { cameraEnvironmentGaps, createCameraEnvironmentEvaluator, type CameraEnvironmentFrameSources } from "../../src/scene/world/cameraEnvironment";
import { createCameraFogTransition } from "../../src/scene/world/cameraFogTransition";
import type { TileVisibilityFrame } from "../../src/scene/world/bspVisibility/core/tileVisibilityFrame";
import { decodeTileLighting } from "../../src/scene/world/lighting/decodeTileLighting";
import type { TileLightingRecords } from "../../src/scene/world/lighting/tileLightingRecords";
import { buildViewFogScene, viewClearWithoutFogColourReason, zoneTupleUnstagedReasonPrefix } from "../../src/scene/world/viewFogScene";
import { emptyPartitionNodes } from "../support/emptyPartitionNodes";
import { fogWorkedCaseLevelActorSlot, frameInZone } from "../support/fogWorkedCaseFixture";
import { fieldRecord, tileLightingArrays, tileLightingModel, tileLightingPayload, tileLightingRecordsDocument } from "../support/tileLightingFixture";

const records = tileLightingModel().records;
const preset = { slot: 4, startSourceUnits: 8192, endSourceUnits: 20480 };
const fogInfoLocation = { x: 28491.390625, y: 110465.5, z: -1361.5125732421875 };
const pawnOutsideFogInfo = { ...fogInfoLocation, x: fogInfoLocation.x + 10000 };
const hazeBytes = [188, 203, 224] as const;

function recordsOf(document: ReturnType<typeof tileLightingRecordsDocument>): TileLightingRecords {
  const payload = tileLightingPayload(tileLightingArrays(document));
  return decodeTileLighting(payload.assetRecord, payload.payloadBytes).records;
}

function evaluatorOn(tileRecords: TileLightingRecords, frame: TileVisibilityFrame | null, entryMapMode = 0) {
  const evaluator = createCameraEnvironmentEvaluator(createCameraFogTransition(preset, 1), { preset, fogInfoRangeSlot: preset.slot, entryMapMode, viewportFogFlag: true });
  const scene = buildViewFogScene([{ tileId: "20_21", role: "view-tile", records: tileRecords,
    visibility: { frame: () => frame, partitionNodes: emptyPartitionNodes, nodeRangeVisible: () => true, nodeRangeListed: () => true } }]);
  return (change: Partial<CameraEnvironmentFrameSources> = {}) => evaluator.advance(scene, { hour: 12, referencePawnSourcePosition: pawnOutsideFogInfo,
    hazeColour: () => ({ status: "resolved", value: hazeBytes }), deltaSeconds: 1, ...change });
}

describe("camera environment evaluator", () => {
  it("takes the camera zone from the view tile frame and, with the local list empty, settles on its ZoneInfo distance fog", () => {
    const environment = evaluatorOn(records, frameInZone(1))();
    expect(environment).toMatchObject({ cameraZone: 1, route: "empty-list" });
    expect(environment.fog).toEqual({ enabled: true, source: "camera-zone", colour: [95 / 255, 112 / 255, 116 / 255], startSourceUnits: 100, endSourceUnits: 20000 });
    expect(environment.gaps).toEqual([cameraEnvironmentGaps.volumeQueryUnbound, cameraEnvironmentGaps.waterVolumeUnlinked]);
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
    const noFlagEvaluator = createCameraEnvironmentEvaluator(createCameraFogTransition(preset, 1), { preset, fogInfoRangeSlot: preset.slot, entryMapMode: 0, viewportFogFlag: false });
    const scene = buildViewFogScene([{ tileId: "20_21", role: "view-tile", records: clearRecords,
      visibility: { frame: () => frameInZone(1), partitionNodes: emptyPartitionNodes, nodeRangeVisible: () => true, nodeRangeListed: () => true } }]);
    const withoutShowFlag = noFlagEvaluator.advance(scene, { hour: 12, referencePawnSourcePosition: pawnOutsideFogInfo, hazeColour: () => ({ status: "resolved", value: hazeBytes }),
      deltaSeconds: 1 });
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
});
