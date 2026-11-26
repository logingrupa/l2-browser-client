import { describe, expect, it } from "vitest";
import { skyLayerColour } from "../../src/environment/model/nativeEnvironmentColours";
import { untracedTransitionFields } from "../../src/environment/model/nativeEnvironmentManager";
import { environmentFogPresetRange, environmentFogPresetSlot, FOG_UNRESOLVED } from "../../src/materials/ue2/model/fog";
import { createCameraEnvironmentEvaluator } from "../../src/scene/world/cameraEnvironment";
import { createCameraFogTransition } from "../../src/scene/world/cameraFogTransition";
import type { TileLightingRecords } from "../../src/scene/world/lighting/tileLightingRecords";
import { buildViewFogScene } from "../../src/scene/world/viewFogScene";
import { createViewPhysicsVolumeSelection } from "../../src/scene/world/viewPhysicsVolumes";
import { readDayNightLoadedTables } from "../support/dayNightFixtures";
import { emptyPartitionNodes } from "../support/emptyPartitionNodes";
import { heldViewLevels } from "../support/heldViewLevels";
import { convertedEnvironmentFogRanges, decodedFogWorkedCaseRecords, fogWorkedCaseTileRecords, frameInZone, zoneIndexOfActor } from "../support/fogWorkedCaseFixture";
import { shippedWaterVolumeFogTuple } from "../support/worldTimeOfDayFixture";

const rm1Hour = 12.078453;
const settledType0 = { oldType: 0, targetType: 0, weight: 0, transitionFields: untracedTransitionFields };
const tables = readDayNightLoadedTables();
const settledHaze = skyLayerColour(tables, settledType0, "HazeringColor", rm1Hour);
const tileRecords = fogWorkedCaseTileRecords("15_22");
const zoneInfo0 = zoneIndexOfActor(tileRecords, "15_22.ZoneInfo0");
const preset = environmentFogPresetRange(convertedEnvironmentFogRanges(), environmentFogPresetSlot(8, false));

function settledEnvironmentOf(records: TileLightingRecords = decodedFogWorkedCaseRecords(tileRecords), haze = settledHaze) {
  const evaluator = createCameraEnvironmentEvaluator(createCameraFogTransition(preset, 1), { preset, fogInfoRangeSlot: preset.slot, entryMapMode: 0, viewportFogFlag: true, waterVolumeFog: shippedWaterVolumeFogTuple });
  const scene = buildViewFogScene([{ tileId: "15_22", role: "view-tile", records,
    visibility: { frame: () => frameInZone(zoneInfo0), partitionNodes: emptyPartitionNodes, nodeRangeVisible: () => true, nodeRangeListed: () => true } }]);
  const frame = { hour: rm1Hour, referencePawnSourcePosition: null, hazeColour: () => haze, deltaSeconds: 1, rootVolume: createViewPhysicsVolumeSelection(), levels: heldViewLevels("15_22") };
  evaluator.advance(scene, frame);
  return evaluator.advance(scene, frame);
}

function withTerrainFlagRecords(provenance: string, value: unknown) {
  const changed = fogWorkedCaseTileRecords("15_22");
  const zone = changed.zones.find(record => record.zoneIndex === zoneInfo0)!;
  zone.distanceFog = zone.distanceFog.map(field => field.field === "bTerrainZone" ? { ...field, provenance, value } : field);
  return changed;
}

const withTerrainFlag = (provenance: string, value: unknown) => decodedFogWorkedCaseRecords(withTerrainFlagRecords(provenance, value));

describe("15_22 terrain zone fog, the RM-1 enabled call", () => {
  it("reads ZoneInfo0 from the converter zone records with bTerrainZone, bDistanceFog and DistanceFogEnd 15000 and no L2FogInfo", () => {
    const records = decodedFogWorkedCaseRecords(tileRecords);
    expect(records.fogInfos).toEqual([]);
    expect(records.zones.find(zone => zone.zoneIndex === zoneInfo0)).toMatchObject({ zoneIndex: zoneInfo0, unresolvedReason: null, distanceFogAlpha: null,
      fog: { distanceFog: true, terrainZone: true, fog: null }, distanceFogBlendTime: { status: "unstaged", reason: "fog-zone-blend-time-unstaged" } });
    expect(decodedFogWorkedCaseRecords(withTerrainFlagRecords("authored", false)).zones.find(zone => zone.zoneIndex === zoneInfo0))
      .toMatchObject({ distanceFogAlpha: 0, fog: { distanceFog: true, terrainZone: false, fog: { colourBytes: [128, 128, 128], startSourceUnits: 3000, endSourceUnits: 15000 } } });
  });

  it("settles on the timeenv0 HazeringColor at hour 12.078453 over the Env.int FogRange5 preset at CR 8: 188,203,224 at 8192 to 20480", () => {
    const environment = settledEnvironmentOf();
    expect(environment.fog).toEqual({ enabled: true, source: "terrain-zone-environment", colour: [188 / 255, 203 / 255, 224 / 255],
      startSourceUnits: 8192, endSourceUnits: 20480 });
    expect(environment.gaps).toEqual([]);
    expect(environment.route).toBe("empty-list");
  });

  it("falls back to the ZoneInfo 3000 to 15000 grey 128 without bTerrainZone, and its alpha 0 colour keeps fog enabled", () => {
    const environment = settledEnvironmentOf(withTerrainFlag("ue-zero", null));
    expect(environment.fog).toEqual({ enabled: true, source: "camera-zone", colour: [128 / 255, 128 / 255, 128 / 255], startSourceUnits: 3000, endSourceUnits: 15000 });
  });

  it("names an unresolved terrain flag or a haze colour in transition instead of drawing grey", () => {
    const unresolvedFlag = settledEnvironmentOf(withTerrainFlag("unresolved", null));
    expect(unresolvedFlag.fog).toBe(FOG_UNRESOLVED);
    expect(unresolvedFlag.gaps).toContain(`lighting-zone-terrain-flag-unresolved:${zoneInfo0}`);
    const transition = settledEnvironmentOf(undefined, skyLayerColour(tables, { oldType: 0, targetType: 3, weight: 0.5, transitionFields: untracedTransitionFields },
      "HazeringColor", rm1Hour));
    expect(transition.fog).toBe(FOG_UNRESOLVED);
    expect(transition.gaps).toContain("fog-terrain-zone-haze-unresolved:env-color-transition-unresolved");
  });
});
