import { describe, expect, it } from "vitest";
import { ENVIRONMENT_ENGINE_CONSTANTS } from "../../src/environment/model/nativeEnvironmentEngineConstants";
import { FOG_CONSTANTS } from "../../src/materials/ue2/model/constants/fogConstants";
import { environmentFogPresetRange, environmentFogPresetSlot, fogInfoRangeSlot, fogInfoWeight, liveTerrainClipRange, nativeFogInfoDistance, terrainClipRangeFogSlot } from "../../src/materials/ue2/model/fog";
import { createLocalFogListEvaluator } from "../../src/scene/world/viewFogLocalList";
import { decodeFogInfos } from "../../src/scene/world/lighting/tileFogInfoRecords";
import { writeFogInfoColourAtHour, type FogInfoColourKey, type L2FogInfoRecord } from "../../src/shared/fogInfoHourlyColours";
import { convertedEnvironmentFogRanges } from "../support/fogWorkedCaseFixture";
import { fogInfo9236Record } from "../support/tileLightingFixture";

const [decoded] = decodeFogInfos([fogInfo9236Record()]);
const fogInfo = decoded!.record!;
const sourceLocation = fogInfo.sourceLocation;
const atDistance = (distance: number) => ({ x: sourceLocation.x + distance, y: sourceLocation.y, z: sourceLocation.z });

describe("decoded L2FogInfo of 20_21 export 9236", () => {
  it("reads AffectRange, TextureDistance, FogRange1 to 5, the Colors fog colours by hour and the Location", () => {
    expect(decoded!.unresolvedReason).toBeNull();
    expect(fogInfo.affectRange).toEqual({ min: 3000, max: 4000 });
    expect(fogInfo.textureDistance).toBe(0);
    expect(fogInfo.fogRanges).toEqual([2000, 4000, 6000, 8000, 10000].map(max => ({ min: 0, max })));
    expect(fogInfo.colours.map(colour => colour.time)).toEqual([0, 5, 6, 7, 19, 20, 23]);
    expect(fogInfo.colours[2]!.fogColourBytes).toEqual([107, 114, 97]);
    expect(sourceLocation).toEqual({ x: 28491.390625, y: 110465.5, z: -1361.5125732421875 });
  });

  it("names an unresolved field or colour times that do not increase instead of decoding them", () => {
    const record = fogInfo9236Record();
    record.fields = record.fields.map(field => field.field === "FogRange3" ? { ...field, provenance: "unresolved", value: null } : field);
    expect(decodeFogInfos([record])[0]).toEqual({ exportIndex: 9236, record: null, unresolvedReason: "lighting-fog-info-unresolved:9236:FogRange3" });
    const repeated = fogInfo9236Record();
    repeated.fields = repeated.fields.map(field => field.field === "Colors" ? { ...field, value: [(field.value as unknown[])[1], (field.value as unknown[])[1]] } : field);
    expect(decodeFogInfos([repeated])[0]!.unresolvedReason).toBe("lighting-fog-info-colour-times-not-increasing:9236");
  });

  it("reads SkyColor, CloudColor and HazeRingColor of every Colors key and refuses a key without them", () => {
    expect(fogInfo.colours[2]).toEqual({ time: 6, fogColourBytes: [107, 114, 97], skyColourBytes: [132, 146, 131], cloudColourBytes: [[111, 132, 129]],
      hazeRingColourBytes: [[133, 126, 103]] });
    const withoutSky = fogInfo9236Record();
    withoutSky.fields = withoutSky.fields.map(field => field.field === "Colors" ? { ...field, value: [{ Time: 5, FogColor: { R: 1, G: 2, B: 3, A: 0 } }] } : field);
    expect(() => decodeFogInfos([withoutSky])).toThrow("lighting records: fogInfos[0].Colors[0].SkyColor is not a Color.");
  });

  it("refuses a field list entry without a provenance and a Location that is not X, Y, Z", () => {
    const record = fogInfo9236Record();
    expect(() => decodeFogInfos([{ ...record, fields: [...record.fields, { field: "Location", value: null }] }]))
      .toThrow("lighting records: fogInfos[0].fields[10] is not a field record with field, provenance and value.");
    expect(() => decodeFogInfos([{ ...record, fields: record.fields.map(field => field.field === "Location" ? { ...field, value: { X: 1, Y: 2 } } : field) }]))
      .toThrow("lighting records: fogInfos[0].Location is not an X, Y, Z location.");
    expect(() => decodeFogInfos([{ exportIndex: 9236 }])).toThrow("lighting records: fogInfos[0] has no exportIndex and fields list.");
  });
});

interface ListedFogInfos {
  readonly retained: readonly { readonly fogInfo: L2FogInfoRecord; readonly weight: number }[];
  readonly colourBytes: readonly number[];
  readonly startSourceUnits: number;
  readonly endSourceUnits: number;
  readonly orderCanChangeResult: boolean;
}

function fogInfoColourAtHour(colours: readonly FogInfoColourKey[], hour: number): readonly number[] {
  const colour: [number, number, number] = [-1, -1, -1];
  writeFogInfoColourAtHour(colours, hour, colour);
  return colour;
}

function listOf(fogInfos: readonly L2FogInfoRecord[], hour: number, terrainClipRange: number, referencePosition: ReturnType<typeof atDistance>,
  keepMinFrameRate = false): ListedFogInfos {
  const preset = environmentFogPresetRange(convertedEnvironmentFogRanges(), environmentFogPresetSlot(terrainClipRange, keepMinFrameRate));
  const result = createLocalFogListEvaluator(fogInfos).evaluate(referencePosition, hour,
    { preset, fogInfoRangeSlot: fogInfoRangeSlot({ terrainClipRange, keepMinFrameRate, netLogin: FOG_CONSTANTS.netLogin.runtimeDefault }) });
  return { retained: result.retained.map(entry => ({ fogInfo: entry.fogInfo, weight: entry.weight })), colourBytes: [result.colourBgra[2], result.colourBgra[1], result.colourBgra[0]],
    startSourceUnits: result.startSourceUnits, endSourceUnits: result.endSourceUnits, orderCanChangeResult: result.orderCanChangeResult };
}

describe("L2FogInfo selection by the Q12 answer", () => {
  it("matches the replay checker example: d 3500, hour 5.5, CR 4 gives start 1024, end 5096 and colour (107, 112, 108)", () => {
    expect(environmentFogPresetRange(convertedEnvironmentFogRanges(), environmentFogPresetSlot(4, false))).toEqual({ slot: 0, startSourceUnits: 2048, endSourceUnits: 8192 });
    expect(ENVIRONMENT_ENGINE_CONSTANTS.fogBaselineColour.value).toEqual([127, 127, 127, 255]);
    expect(listOf([fogInfo], 5.5, 4, atDistance(3500))).toEqual({ retained: [{ fogInfo, weight: 0.5 }], colourBytes: [107, 112, 108], startSourceUnits: 1024,
      endSourceUnits: 5096, orderCanChangeResult: false });
  });

  it("selects FogRange1 below CR 5, FogRange2 from 5, FogRange5 from 8 and on NaN, on each side of a boundary, and FogRange1 under Lower Detail", () => {
    expect([4.999, 5, 5.999, 6, 6.999, 7, 7.999, 8, 12, Number.NaN].map(range => environmentFogPresetSlot(range, false))).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4, 4]);
    expect([4, 6, 8, 12].map(range => environmentFogPresetSlot(range, true))).toEqual([0, 0, 0, 0]);
    expect(environmentFogPresetRange(convertedEnvironmentFogRanges(), environmentFogPresetSlot(8, false))).toMatchObject({ startSourceUnits: 4 * 2048, endSourceUnits: 10 * 2048 });
  });

  it("blends each L2FogInfo toward the FogRange of the live GL2TerrainCR, which Lower Detail holds at 4 once the net login tick runs, so it takes FogRange1", () => {
    expect([4.999, 5, 6, 7, 8, 12].map(terrainClipRangeFogSlot)).toEqual([0, 1, 2, 3, 4, 4]);
    expect(FOG_CONSTANTS.keepMinFrameRate.provenance).toMatch(/0x10443580 and 0x10443650 read only GL2TerrainCR/);
    expect(FOG_CONSTANTS.keepMinFrameRateTerrainClipRange).toMatchObject({ value: 4, status: "confirmed-interlude" });
    expect(FOG_CONSTANTS.keepMinFrameRateTerrainClipRange.provenance).toMatch(/0x10589df0 writes GL2TerrainCR = 4\.0f from 0x1089f98c/);
    expect(FOG_CONSTANTS.netLogin.provenance).toMatch(/0x10597290 calls ModifyGlobalClippingRange \(0x1059743c\) only while GIsL2NetLogin is nonzero/);
    expect([{ terrainClipRange: 8, keepMinFrameRate: true, netLogin: true }, { terrainClipRange: 6, keepMinFrameRate: true, netLogin: true },
      { terrainClipRange: 8, keepMinFrameRate: false, netLogin: true }, { terrainClipRange: 8, keepMinFrameRate: true, netLogin: false },
      { terrainClipRange: 6, keepMinFrameRate: true, netLogin: false }].map(liveTerrainClipRange)).toEqual([4, 4, 8, 8, 6]);
    const insideMin = atDistance(1000);
    expect(listOf([fogInfo], 12, 8, insideMin)).toMatchObject({ retained: [{ fogInfo, weight: 1 }], startSourceUnits: 0, endSourceUnits: 10000 });
    expect(listOf([fogInfo], 12, 8, insideMin, true)).toMatchObject({ retained: [{ fogInfo, weight: 1 }], startSourceUnits: 0, endSourceUnits: 2000 });
    expect(listOf([fogInfo], 12, 6, insideMin, true)).toMatchObject({ startSourceUnits: 0, endSourceUnits: 2000 });
  });

  it("takes the fog colour of the first hour pair that holds the hour, both ends inclusive, wraps the last pair past 24 and is black without a match", () => {
    expect(fogInfoColourAtHour(fogInfo.colours, 5)).toEqual([70, 83, 83]);
    expect(fogInfoColourAtHour(fogInfo.colours, 6)).toEqual([107, 114, 97]);
    expect(fogInfoColourAtHour(fogInfo.colours, 23.5)).toEqual([93, 97, 89]);
    expect(fogInfoColourAtHour(fogInfo.colours.slice(1), 2)).toEqual([0, 0, 0]);
  });

  it("weights an actor 1 only when AffectRange.Min exceeds the distance, gives 1 at Min through the f32 quotient, 0 from Max or under two colours", () => {
    expect(fogInfoWeight(fogInfo.affectRange, 2999.9, 7)).toBe(1);
    expect(fogInfoWeight(fogInfo.affectRange, 3000, 7)).toBe(1);
    expect(fogInfoWeight(fogInfo.affectRange, 3750, 7)).toBe(0.25);
    expect(fogInfoWeight(fogInfo.affectRange, 3999.9, 7)).toBe(Math.fround((4000 - 3999.9) / 1000));
    expect(fogInfoWeight(fogInfo.affectRange, 4000, 7)).toBe(0);
    expect(fogInfoWeight(fogInfo.affectRange, 100, 1)).toBe(0);
  });

  it("measures the distance with float32 deltas and squares and a 53-bit sum and square root, rounded to float32", () => {
    const reference = { x: 0.1, y: 0.2, z: 0.3 }, location = { x: 1000.7, y: -2000.3, z: 77.77 };
    const delta = (axis: "x" | "y" | "z") => Math.fround(Math.fround(location[axis]) - Math.fround(reference[axis]));
    const square = (axis: "x" | "y" | "z") => Math.fround(delta(axis) * delta(axis));
    expect(nativeFogInfoDistance(reference, location)).toBe(Math.fround(Math.sqrt(square("x") + square("y") + square("z"))));
  });

  it("blends each actor in list order over the earlier result without normalising", () => {
    const near: L2FogInfoRecord = { ...fogInfo, affectRange: { min: 10000, max: 20000 } };
    expect(listOf([near, near], 6, 4, atDistance(0))).toMatchObject({ colourBytes: [107, 114, 97], startSourceUnits: 0, endSourceUnits: 2000, orderCanChangeResult: false });
  });

  it("names the export-order assumption only when two contributing actors could blend differently in another order", () => {
    const partial: L2FogInfoRecord = { ...fogInfo, affectRange: { min: 3000, max: 4000 } };
    expect(listOf([partial, partial], 6, 4, atDistance(3500)).orderCanChangeResult).toBe(true);
    const fullOtherRange: L2FogInfoRecord = { ...fogInfo, affectRange: { min: 5000, max: 6000 }, fogRanges: fogInfo.fogRanges.map(range => ({ ...range, max: range.max + 1 })) };
    expect(listOf([partial, fullOtherRange], 6, 4, atDistance(3500)).orderCanChangeResult).toBe(true);
    const fullSameTarget: L2FogInfoRecord = { ...fogInfo, affectRange: { min: 5000, max: 6000 } };
    expect(listOf([partial, fullSameTarget], 6, 4, atDistance(3500)).orderCanChangeResult).toBe(false);
  });

  it("keeps an actor beyond AffectRange.Max inside TextureDistance at weight 0, so the list blends the grey preset instead of emptying", () => {
    expect(listOf([fogInfo], 6, 8, atDistance(5000))).toEqual({ retained: [], colourBytes: [127, 127, 127], startSourceUnits: 8192, endSourceUnits: 20480,
      orderCanChangeResult: false });
    const textured: L2FogInfoRecord = { ...fogInfo, textureDistance: 6000 };
    expect(listOf([textured], 6, 8, atDistance(5000))).toEqual({ retained: [{ fogInfo: textured, weight: 0 }], colourBytes: [127, 127, 127], startSourceUnits: 8192,
      endSourceUnits: 20480, orderCanChangeResult: false });
  });

  it("holds the RM-4 rows, the RM-17 shared-sky route and the RM-18 table fog curve, and keeps the list order as a named open row", () => {
    expect(FOG_CONSTANTS.terrainClipRange).toMatchObject({ status: "confirmed-interlude", runtimeDefault: 8 });
    expect(FOG_CONSTANTS.fadeReferencePosition).toMatchObject({ status: "confirmed-interlude", runtimeDefault: "possessed-pawn-location" });
    expect(FOG_CONSTANTS.localListProducer).toMatchObject({ status: "confirmed-interlude", runtimeDefault: "al2foginfo-tick-add-unique" });
    expect(FOG_CONSTANTS.localListRetention).toMatchObject({ status: "confirmed-interlude", interludeEvidence: "Engine.dll 0x106560f0" });
    expect(FOG_CONSTANTS.localListOrder).toMatchObject({ status: "unconfirmed", runtimeDefault: "view-level-then-resident-levels" });
    expect(FOG_CONSTANTS.localListOrder.provenance).toMatch(/Q6, fog-manager.json a8268b09: .* assumption: inside a level native ticks in Level Actors slot order/);
    expect(FOG_CONSTANTS.skySceneRoute).toMatchObject({ status: "confirmed-interlude", runtimeDefault: "inherit-level" });
    expect(FOG_CONSTANTS.viewportActorEnableFlag).toMatchObject({ id: "fog.viewport-actor-enable-flag", status: "unconfirmed", runtimeDefault: true });
    expect(FOG_CONSTANTS.viewportActorEnableFlag.provenance).toMatch(/^assumption:.*\+0x5ac & 0x80000/);
    expect(FOG_CONSTANTS.fadeReferencePosition.provenance).toMatch(/movement pose feet plus the profile collision height/);
    expect(FOG_CONSTANTS.localListRetention.provenance).toMatch(/same f32 distance 0x10373830 from the fade reference pawn/);
    expect(FOG_CONSTANTS.sourcePrecedence.provenance).toMatch(/enabled only when the camera ZoneInfo has bDistanceFog \(\+0x3d8 & 8\) and the viewport actor \+0x5ac & 0x80000/);    expect(FOG_CONSTANTS.sourcePrecedence.runtimeDefault).toEqual(["volume", "local-fog-list", "terrain-zone-environment", "camera-zone"]);
    expect(FOG_CONSTANTS.rangeUnit).toMatchObject({ status: "confirmed-interlude", runtimeDefault: 2048 });
    expect(FOG_CONSTANTS.factor).toMatchObject({ status: "unconfirmed" });
    expect(FOG_CONSTANTS.factor.provenance).toMatch(/^RM-18 .*the live caps are unresolved/i);
  });
});
