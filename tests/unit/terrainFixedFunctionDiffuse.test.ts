import { describe, expect, it } from "vitest";
import { direct3dPointLight, type Direct3dLightRecord } from "../../src/environment/model/direct3dLightRecordFill";
import { fixedFunctionPositionalDiffuseSum } from "../../src/environment/model/fixedFunctionVertexLighting";
import type { NativeVector3 } from "../../src/environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { BgraBytes } from "../../src/environment/model/nativeColourBytes";
import { terrainIntensityMapBlend } from "../../src/environment/model/sampleNativeTimeTables";
import { terrainFixedFunctionDiffuse } from "../../src/environment/model/terrainFixedFunctionDiffuse";
import { TERRAIN_GROUP_LIGHTING_CONSTANTS } from "../../src/environment/model/terrainGroupLightingEngineConstants";
import { terrainSectorVertexCount, terrainSectorVerticesPerAxis } from "../../src/environment/model/terrainSectorLayout";
import { terrainHourlyColour, terrainIntensitySampleIndex, terrainVertexColour, truncatedTerrainIntensity } from "../../src/environment/model/terrainVertexLighting";
import { decodeTileLighting } from "../../src/scene/world/lighting/decodeTileLighting";
import { buildTerrainSectorStaticBases } from "../../src/scene/world/lighting/terrainSectorStaticBases";
import { gatherTerrainGroupLights } from "../../src/scene/world/lighting/terrainSectorGroupLights";
import { refreshedTerrainSectorGroup } from "../support/refreshedTerrainSectorGroup";
import { terrainStaticLightResolver } from "../../src/scene/world/lighting/terrainStaticLights";
import { hourlyEnvironmentAt, terrainMapEdge } from "../support/hourlyLightingInputsFixture";
import {
  argbBytesAsBgra, converterLightRecords, float32ListFromHex, liveTerrainVertex, readTerrainLightStateFixture, readTerrainSector20ConverterFixture,
} from "../support/terrainLightStateFixture";
import { float32FromHex } from "../support/terrainSector20Fixture";
import { terrainSector20Payload } from "../support/terrainSector20Payload";
import { tileLightingPayload } from "../support/tileLightingFixture";

const lightState = readTerrainLightStateFixture();
const converter = readTerrainSector20ConverterFixture();
const { inheritedAmbient, whiteMaterialDiffuse } = TERRAIN_GROUP_LIGHTING_CONSTANTS;
const byteMaximum = 255;
const liveHour = float32FromHex(lightState.live20_21.lastTerrainShadowHourF32LE);
const ambientOfRenderState = (hex: string) => Array.from(Buffer.from(hex, "hex")).slice(0, 3);
const diffuseBytes = (diffuse: readonly number[]): BgraBytes =>
  [Math.round(diffuse[2]! * byteMaximum), Math.round(diffuse[1]! * byteMaximum), Math.round(diffuse[0]! * byteMaximum), Math.round(diffuse[3]! * byteMaximum)];

function our20_21Colour0AtLiveHour(): Map<number, BgraBytes> {
  const built = terrainSector20Payload();
  const payload = tileLightingPayload(built.arrays);
  const { hourly } = decodeTileLighting(payload.assetRecord, payload.payloadBytes);
  if (hourly.terrainSectorLighting.status !== "staged") throw new Error(hourly.terrainSectorLighting.reason);
  const records = { ...hourly.lightActors, lights: converterLightRecords(converter) };
  const bases = buildTerrainSectorStaticBases(hourly.terrainSectorLighting.value, converter.intensity.times.length, terrainStaticLightResolver(records, built.rebuildEnvironment));
  const environment = hourlyEnvironmentAt(liveHour);
  if (environment.terrainLight.status !== "resolved" || environment.terrainAmbient.status !== "resolved") throw new Error("the DB-4 tables do not resolve hour 14.33");
  const blend = terrainIntensityMapBlend(converter.intensity.times, liveHour);
  expect([blend.index, blend.nextIndex]).toEqual([converter.intensity.previousMap, converter.intensity.nextMap]);
  const previousMap = new Uint8Array(terrainMapEdge * terrainMapEdge), nextMap = new Uint8Array(terrainMapEdge * terrainMapEdge);
  const previous = Buffer.from(converter.intensity.previousHex, "hex"), next = Buffer.from(converter.intensity.nextHex, "hex");
  const [offsetX, offsetY] = converter.offset;
  const colours = new Map<number, BgraBytes>();
  for (let vertex = 0; vertex < terrainSectorVertexCount; vertex += 1) {
    const sample = terrainIntensitySampleIndex(offsetX + vertex % terrainSectorVerticesPerAxis, offsetY + Math.floor(vertex / terrainSectorVerticesPerAxis));
    previousMap[sample] = previous[vertex]!;
    nextMap[sample] = next[vertex]!;
  }
  for (let vertex = 0; vertex < terrainSectorVertexCount; vertex += 1) {
    const sample = terrainIntensitySampleIndex(offsetX + vertex % terrainSectorVerticesPerAxis, offsetY + Math.floor(vertex / terrainSectorVerticesPerAxis));
    const start = (converter.sectorIndex * terrainSectorVertexCount + vertex) * 4;
    const staticBase: BgraBytes = [bases.bgra[start]!, bases.bgra[start + 1]!, bases.bgra[start + 2]!, bases.bgra[start + 3]!];
    const hourlyColour = terrainHourlyColour(environment.terrainLight.value, truncatedTerrainIntensity(previousMap, nextMap, sample, blend.weight), environment.terrainAmbient.value);
    colours.set(vertex, terrainVertexColour(staticBase, hourlyColour));
  }
  return colours;
}

describe("DB-22 terrain inherited ambient", () => {
  it("is 0 in both live terrain draws and comes from the saved ancestor scope, not from the static mesh fill ambient", () => {
    const { "20_20": terrain117, "20_21": terrain20 } = lightState.ambient;
    expect(lightState.source.files["live-20_20.json"]).toBe("27b65d7a7afb929bf557124788971e185c3595d8d88cc31e1bda47cf38145bcf");
    expect(lightState.source.files["live-20_21.json"]).toBe("efcb5b7140353289215498d5dac1f37d7c74b45ac915eebb8265f0eb751fa7f0");
    for (const read of [terrain117, terrain20]) {
      expect(read.renderStateAmbient).toEqual({ id: "0x0000008b", hr: "0x00000000", hexLE: "00000000" });
      expect(ambientOfRenderState(read.renderStateAmbient.hexLE)).toEqual([...inheritedAmbient.value]);
      expect(read.lastPop).toEqual({ frame: 12, caller: "Engine.dll!0x106600a5", ambientBytesBGRA: "00000000" });
      expect(read.terrainStateAmbientBGRA).toBe("00000000");
      expect(read.lastSubmit).toMatchObject({ caller: "D3DDrv.DLL!0x1002f354", arg: "0x00000000" });
    }
    expect(terrain117).toMatchObject({ sector: "20_20.TerrainInfo0.TerrainSector117", frame: 12,
      lastSet: { frame: 11, caller: "Engine.dll!0x1067b370", arg: "0xff4f4f4f" } });
    expect(terrain20.sector).toBe("20_21.TerrainInfo0.TerrainSector20");
    for (const evidence of ["0x106600a5", "0x1002f352", "0xff4f4f4f", "0x1067b370", "20_21 TerrainSector20"]) expect(inheritedAmbient.provenance).toContain(evidence);
  });

  it("draws on the white material with COLOR0 as the emissive source, identity WORLD and DIFFUSE alpha 1", () => {
    expect(lightState.materialSourceStates).toEqual({ LIGHTING: "01000000", COLORVERTEX: "01000000", DIFFUSEMATERIALSOURCE: "02000000",
      AMBIENTMATERIALSOURCE: "02000000", EMISSIVEMATERIALSOURCE: "01000000", SPECULARENABLE: "00000000" });
    const material = float32ListFromHex(lightState.ambient["20_21"].materialHexLE);
    expect(material.slice(0, 4)).toEqual([...whiteMaterialDiffuse.value]);
    expect(material.slice(0, 12)).toEqual(new Array(12).fill(1));
    expect(material.slice(12)).toEqual([0, 0, 0, 0, 0]);
    expect(float32ListFromHex(lightState.ambient["20_21"].worldHexLE)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  });
});

describe("DB-22 terrain fixed-function DIFFUSE", () => {
  it("is COLOR0 exactly for an empty group on all six live 20_21 TerrainSector20 vertices", () => {
    expect(lightState.live20_21.sourceGroup).toContain("8 x 0x00000000");
    for (const sample of lightState.live20_21.samples) {
      const vertex = liveTerrainVertex(sample.vertexBytesLE);
      const diffuse = terrainFixedFunctionDiffuse(vertex.colour0Bgra, fixedFunctionPositionalDiffuseSum([], vertex.position, vertex.normal));
      expect(diffuse).toEqual([vertex.colour0Bgra[2] / byteMaximum, vertex.colour0Bgra[1] / byteMaximum, vertex.colour0Bgra[0] / byteMaximum, 1]);
      expect(diffuseBytes(diffuse), `vertex ${sample.localIndex}`).toEqual(argbBytesAsBgra(sample.diffuseARGB));
    }
  });

  it("adds each bound light's D3D9 diffuse term to COLOR0 and saturates", () => {
    const light: Direct3dLightRecord = { type: direct3dPointLight, diffuse: [0.5, 0.25, 1, 1], specular: [0, 0, 0, 0], ambient: [0, 0, 0, 0], position: [0, 0, 100],
      direction: [0, 0, 0], range: 1000, falloff: 0, attenuation: [1, 0, 0], theta: 0, phi: 0 };
    const position: NativeVector3 = [0, 0, 0], normal: NativeVector3 = [0, 0, 1];
    const sum = fixedFunctionPositionalDiffuseSum([light], position, normal), [red, green, blue] = sum;
    expect(terrainFixedFunctionDiffuse([51, 102, 204, 255], sum)).toEqual([Math.min(204 / 255 + red!, 1), 102 / 255 + green!, Math.min(51 / 255 + blue!, 1), 1]);
  });

  it("keeps the white material DIFFUSE alpha 1 whatever the COLOR0 alpha, with or without bound lights", () => {
    expect(terrainFixedFunctionDiffuse([51, 102, 204, 128], [0, 0, 0])).toEqual([204 / 255, 102 / 255, 51 / 255, 1]);
    expect(terrainFixedFunctionDiffuse([51, 102, 204, 0], [0.25, 0, 0])[3]).toBe(1);
  });

  it("reproduces the six live 20_21 TerrainSector20 DIFFUSE values at f32 hour ae476541 from our COLOR0 and the sector group", () => {
    const colour0 = our20_21Colour0AtLiveHour();
    const group = refreshedTerrainSectorGroup(gatherTerrainGroupLights(converterLightRecords(converter)),
      { min: float32ListFromHex(converter.worldBoxF32Hex.slice(0, 3).join("")) as unknown as NativeVector3,
        max: float32ListFromHex(converter.worldBoxF32Hex.slice(3).join("")) as unknown as NativeVector3 }, () => ({ status: "unresolved", reason: "unused" }));
    if (group.status !== "resolved") throw new Error(group.reason);
    for (const sample of lightState.live20_21.samples) {
      const vertex = liveTerrainVertex(sample.vertexBytesLE);
      const ours = colour0.get(sample.localIndex)!;
      expect(ours, `COLOR0 of vertex ${sample.localIndex}`).toEqual(vertex.colour0Bgra);
      expect(diffuseBytes(terrainFixedFunctionDiffuse(ours, fixedFunctionPositionalDiffuseSum(group.value.records, vertex.position, vertex.normal))), `DIFFUSE of vertex ${sample.localIndex}`)
        .toEqual(argbBytesAsBgra(sample.diffuseARGB));
    }
  });
});
