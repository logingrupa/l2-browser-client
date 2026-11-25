import { describe, expect, it } from "vitest";
import type { NativePlane } from "../../src/environment/model/nativePlane";
import { terrainIntensityMapBlend } from "../../src/environment/model/sampleNativeTimeTables";
import { terrainStaticLightInitialColour } from "../../src/environment/model/terrainStaticLight";
import {
  terrainHourlyColour, terrainIntensitySampleIndex, terrainVertexColour, truncatedTerrainIntensity,
} from "../../src/environment/model/terrainVertexLighting";
import { float32FromHex, float32Hex, readTerrainSector20Fixture } from "../support/terrainSector20Fixture";

const mapSampleCount = 257 * 257;
const sectorRowLength = 17;
const fixture = readTerrainSector20Fixture();
const [sectorOffsetX, sectorOffsetY] = fixture.sector.offsetXY;
const [lightX, lightY, lightZ, lightW] = fixture.hsvTerrainLightHex.map(float32FromHex);
const sector20Plane: NativePlane = [lightX!, lightY!, lightZ!, lightW!];
const sector20Weight = terrainIntensityMapBlend(fixture.tintMapTimes, float32FromHex(fixture.hourFloat32Hex)).weight;
const noAmbient = [0, 0, 0] as const;

function mapsWithSample(sampleIndex: number, previousIntensity: number, nextIntensity: number): [Uint8Array, Uint8Array] {
  const previousMap = new Uint8Array(mapSampleCount), nextMap = new Uint8Array(mapSampleCount);
  previousMap[sampleIndex] = previousIntensity;
  nextMap[sampleIndex] = nextIntensity;
  return [previousMap, nextMap];
}

function sector20Maps(): [Uint8Array, Uint8Array] {
  const previousMap = new Uint8Array(mapSampleCount), nextMap = new Uint8Array(mapSampleCount);
  for (const row of fixture.stream) {
    const sampleIndex = terrainIntensitySampleIndex(row.globalColumn, row.globalRow);
    previousMap[sampleIndex] = row.previousIntensity;
    nextMap[sampleIndex] = row.nextIntensity;
  }
  return [previousMap, nextMap];
}

const packedBgra = (bgra: readonly number[]) => (bgra[0]! | bgra[1]! << 8 | bgra[2]! << 16 | bgra[3]! << 24) >>> 0;

describe("terrain intensity sample (SetInterpolatedIntensityMap 0x1072ccb0)", () => {
  it("indexes the 257-wide TIntMap row by row", () => {
    expect(terrainIntensitySampleIndex(134, 129)).toBe(129 * 257 + 134);
    expect(terrainIntensitySampleIndex(256, 256)).toBe(mapSampleCount - 1);
  });

  it("refuses a sample outside the 257 x 257 map", () => {
    expect(() => terrainIntensitySampleIndex(257, 0)).toThrow(RangeError);
    expect(() => terrainIntensitySampleIndex(0, -1)).toThrow(RangeError);
  });

  it("truncates (1 - t) * previous + t * next toward zero instead of rounding", () => {
    const sampleIndex = terrainIntensitySampleIndex(6, 1);
    expect(truncatedTerrainIntensity(...mapsWithSample(sampleIndex, 57, 156), sampleIndex, 0.5)).toBe(106);
    expect(truncatedTerrainIntensity(...mapsWithSample(sampleIndex, 0, 255), sampleIndex, Math.fround(0.999))).toBe(254);
    expect(truncatedTerrainIntensity(...mapsWithSample(sampleIndex, 213, 156), sampleIndex, 0)).toBe(213);
  });

  it("refuses maps that are not both 257 x 257, where the native blend would leave the colours unchanged", () => {
    expect(() => truncatedTerrainIntensity(new Uint8Array(mapSampleCount), new Uint8Array(17 * 17), 0, 0.5)).toThrow(RangeError);
  });
});

describe("terrain hourly colour (SetIntensityMap 0x10729bc0)", () => {
  it("adds FColor(HSVTerrainLight * 0.5 * I / 255) with alpha 0 to TerrainAmbient >> 1 with alpha 255", () => {
    expect(terrainHourlyColour([1, 0, 0, 1], 255, [255, 0, 0])).toEqual([0, 0, 254, 255]);
    expect(terrainHourlyColour([0, 0, 1, 1], 0, [0, 0, 101])).toEqual([50, 0, 0, 255]);
  });

  it("scales the light by the truncated intensity before the floor", () => {
    expect(terrainHourlyColour([1, 1, 1, 1], 106, noAmbient)).toEqual(Array(3).fill(Math.floor(Math.fround(Math.fround(0.5 * Math.fround(106 / 255)) * 255))).concat(255));
  });

  it("saturates each byte when the static base and the hourly colour overflow", () => {
    expect(terrainVertexColour([200, 200, 200, 255], terrainHourlyColour([1, 1, 1, 1], 255, [255, 255, 255]))).toEqual([255, 255, 255, 255]);
  });
});

describe("DB-20 sector 20 vertex stream at hour 12.16821575164795", () => {
  const [previousMap, nextMap] = sector20Maps();

  it("blends TINT maps 3 and 4 with the native f32 weight", () => {
    expect(float32Hex(sector20Weight)).toBe(fixture.tintWeightFloat32Hex);
  });

  it.each(fixture.stream.map(row => [row.localIndex, row] as const))("vertex %s matches the native truncated intensity, hourly and final bytes", (_, row) => {
    expect(row.localIndex).toBe((row.globalRow - sectorOffsetY) * sectorRowLength + row.globalColumn - sectorOffsetX);
    const sampleIndex = terrainIntensitySampleIndex(row.globalColumn, row.globalRow);
    expect(sampleIndex).toBe((sectorOffsetY + Math.floor(row.localIndex / sectorRowLength)) * 257 + sectorOffsetX + row.localIndex % sectorRowLength);
    const truncated = truncatedTerrainIntensity(previousMap, nextMap, sampleIndex, sector20Weight);
    expect(truncated).toBe(row.truncatedIntensity);
    expect(row.hourlySun[3]).toBe(0);
    expect(terrainHourlyColour(sector20Plane, truncated, noAmbient)).toEqual([row.hourlySun[0], row.hourlySun[1], row.hourlySun[2], 255]);
    const hourly = terrainHourlyColour(sector20Plane, truncated, fixture.terrainAmbientRGB);
    expect(hourly).toEqual(row.hourlyCombined);
    const final = terrainVertexColour(row.staticBase, hourly);
    expect(final).toEqual(row.final);
    expect(final[3]).toBe(255);
    expect(packedBgra(final)).toBe(row.finalHexU32);
  });

  it("keeps the black alpha 255 start colour unchanged where no light and no hour adds anything", () => {
    expect(terrainVertexColour(terrainStaticLightInitialColour, terrainHourlyColour(sector20Plane, 0, noAmbient))).toEqual(terrainStaticLightInitialColour);
  });
});
