import { describe, expect, it } from "vitest";
import { skyLayerColour } from "../../src/environment/model/nativeEnvironmentColours";
import { untracedTransitionFields } from "../../src/environment/model/nativeEnvironmentManager";
import { environmentFogPresetRange, fogInfoWeight, environmentFogPresetSlot, nativeFogInfoDistance } from "../../src/materials/ue2/model/fog";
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

const rm1Hour = 12.3;
const rm1Pawn = { x: 9181.81, y: 119378.66, z: -3673.31 };
const tileRecords = fogWorkedCaseTileRecords("20_21");
const records = decodedFogWorkedCaseRecords(tileRecords);
const cameraZone = zoneIndexOfActor(tileRecords, "20_21.ZoneInfo40");
const preset = environmentFogPresetRange(convertedEnvironmentFogRanges(), environmentFogPresetSlot(8, false));
const haze = skyLayerColour(readDayNightLoadedTables(), { oldType: 0, targetType: 0, weight: 0, transitionFields: untracedTransitionFields }, "HazeringColor", rm1Hour);

function settledEnvironmentOf(fogRecords: TileLightingRecords) {
  const evaluator = createCameraEnvironmentEvaluator(createCameraFogTransition(preset, 1), { preset, fogInfoRangeSlot: preset.slot, entryMapMode: 0, viewportFogFlag: true, waterVolumeFog: shippedWaterVolumeFogTuple });
  const scene = buildViewFogScene([{ tileId: "20_21", role: "view-tile", records: fogRecords,
    visibility: { frame: () => frameInZone(cameraZone), partitionNodes: emptyPartitionNodes, nodeRangeVisible: () => true, nodeRangeListed: () => true } }]);
  const frame = { hour: rm1Hour, referencePawnSourcePosition: rm1Pawn, hazeColour: () => haze, deltaSeconds: 1, rootVolume: createViewPhysicsVolumeSelection(), levels: heldViewLevels("20_21") };
  evaluator.advance(scene, frame);
  return evaluator.advance(scene, frame);
}

function weightOf(object: string): { readonly distance: number; readonly weight: number } {
  const exportIndex = tileRecords.fogInfos.find(fogInfo => fogInfo.object === object)!.exportIndex;
  const fogInfo = records.fogInfos.find(entry => entry.exportIndex === exportIndex)!.record!;
  const distance = nativeFogInfoDistance(rm1Pawn, fogInfo.sourceLocation);
  return { distance, weight: fogInfoWeight(fogInfo.affectRange, distance, fogInfo.colours.length) };
}

describe("20_21 local L2FogInfo list at the RM-1 pawn, the RM-1 enabled call", () => {
  it("decodes all 88 converted L2FogInfo actors and weights only L2FogInfo99 (1) and L2FogInfo89 (0.1491227) at the f32 distance", () => {
    expect(records.fogInfos).toHaveLength(88);
    expect(records.fogInfos.every(fogInfo => fogInfo.unresolvedReason === null)).toBe(true);
    const weighted = tileRecords.fogInfos.map(fogInfo => ({ object: fogInfo.object, ...weightOf(fogInfo.object) })).filter(entry => entry.weight > 0);
    expect(weighted.map(entry => entry.object).sort()).toEqual(["20_21.L2FogInfo89", "20_21.L2FogInfo99"]);
    expect(weightOf("20_21.L2FogInfo99")).toMatchObject({ weight: 1 });
    expect(weightOf("20_21.L2FogInfo99").distance).toBeCloseTo(2353.5, 1);
    expect(weightOf("20_21.L2FogInfo89").distance).toBeCloseTo(3850.9, 1);
    expect(weightOf("20_21.L2FogInfo89").weight).toBeCloseTo(0.1491227, 5);
    expect(Math.fround(weightOf("20_21.L2FogInfo89").weight)).toBe(weightOf("20_21.L2FogInfo89").weight);
  });

  it("settles on 107,114,97 at 0 to 10000 at hour 12.30 and CR 8, the same whatever order the records arrive in", () => {
    const reversed = { ...records, fogInfos: [...records.fogInfos].reverse() };
    for (const fogRecords of [records, reversed]) {
      const environment = settledEnvironmentOf(fogRecords);
      expect(environment.fog).toEqual({ enabled: true, source: "local-fog-list", colour: [107 / 255, 114 / 255, 97 / 255], startSourceUnits: 0, endSourceUnits: 10000 });
      expect(environment.route).toBe("local-list");
    }
  });
});
