import { describe, expect, it } from "vitest";
import { decodeTileLighting } from "../../src/scene/world/lighting/decodeTileLighting";
import { terrainSectorLightingArrays } from "../support/hourlyLightingInputsFixture";
import { readTerrainSector20Fixture } from "../support/terrainSector20Fixture";
import { terrainSector20Sector } from "../support/terrainSector20Payload";
import { readTerrainShortMaskSectorsFixture, shortMaskSectorFixture } from "../support/terrainShortMaskSectorsFixture";
import { replaceArray, tileLightingArrays, tileLightingPayload, withoutArray } from "../support/tileLightingFixture";
import type { TypedPayloadFixtureArray } from "../support/typedPayloadFixture";

const fixture = readTerrainSector20Fixture();

function sectorLighting(arrays: readonly TypedPayloadFixtureArray[]) {
  const payload = tileLightingPayload([...tileLightingArrays(), ...arrays]);
  return decodeTileLighting(payload.assetRecord, payload.payloadBytes).hourly.terrainSectorLighting;
}

const sector20Arrays = () => terrainSectorLightingArrays([terrainSector20Sector()]);
const valuesOf = (arrays: readonly TypedPayloadFixtureArray[], name: string) => arrays.find(array => array.name === name)!.values;

describe("decodeTerrainSectorLighting", () => {
  it("indexes each sector by its row-major seamless offset and keeps its masks, patch count and lit vertex rows", () => {
    const decoded = sectorLighting(sector20Arrays());
    if (decoded.status !== "staged") throw new Error(decoded.reason);
    const sector = decoded.value.sectors[fixture.sector.sectorIndex]!;
    expect(sector).toMatchObject({ sectorIndex: 20, offset: [64, 16], intensityPatchCount: 8 });
    expect(sector.lights.map(entry => entry.light)).toEqual(fixture.lights.map(light => light.exportIndex));
    expect(sector.litVertices).toHaveLength(fixture.litVertexCount);
    expect(sector.litVertices).toBeInstanceOf(Uint16Array);
    expect(decoded.value.sectors).toHaveLength(256);
    expect(decoded.value.sectors.map(entry => entry.sectorIndex)).toEqual(Array.from({ length: 256 }, (_, index) => index));
  });

  it("keeps the DB-21 rows of edge sector 207 of 21_14, its 30 set bits and the 17 vertices past Light85's 34-byte mask", () => {
    const { edgeSector } = readTerrainShortMaskSectorsFixture();
    const decoded = sectorLighting(terrainSectorLightingArrays([shortMaskSectorFixture(edgeSector)]));
    if (decoded.status !== "staged") throw new Error(decoded.reason);
    const sector = decoded.value.sectors[edgeSector.sectorIndex]!;
    expect(sector.offset).toEqual([240, 192]);
    expect(sector.lights.map(entry => entry.visibility.length)).toEqual([34]);
    expect(Array.from(sector.litVertices)).toEqual(edgeSector.litVertices.map(row => row[0]));
    expect(sector.litVertices.filter(vertexIndex => vertexIndex >= 272)).toHaveLength(17);
  });

  it("names a payload staged before the sector offsets instead of failing the tile", () => {
    expect(sectorLighting(withoutArray(sector20Arrays(), "TSEC.offset"))).toEqual({ status: "unstaged", reason: "hourly-lighting-input-unstaged:TSEC.offset" });
  });

  it("names a lighting step 14 payload, whose TSLV.normal holds converter normals, as unstaged until the DB-21 native normals are staged", () => {
    const stepFourteenArrays = sector20Arrays().map(array => array.name === "TSLV.nativeNormal" ? { ...array, name: "TSLV.normal" } : array);
    expect(sectorLighting(stepFourteenArrays)).toEqual({ status: "unstaged", reason: "hourly-lighting-input-unstaged:TSLV.nativeNormal" });
  });

  it.each<[string, () => TypedPayloadFixtureArray[], RegExp]>([
    ["a sector count other than 256", () => replaceArray(sector20Arrays(), "TSEC.exportIndex", [1, 2]), /TSEC.exportIndex lists 2 sectors, not 256/],
    ["an offset that is not a multiple of 16", () => replaceArray(sector20Arrays(), "TSEC.offset", [8, ...valuesOf(sector20Arrays(), "TSEC.offset").slice(1)]),
      /TSEC.offset\[0\] = 8 is not a seamless sector offset/],
    ["an offset past the edge sector", () => replaceArray(sector20Arrays(), "TSEC.offset", [256, ...valuesOf(sector20Arrays(), "TSEC.offset").slice(1)]),
      /TSEC.offset\[0\] = 256/],
    ["a world box that misses a value", () => replaceArray(sector20Arrays(), "TSEC.worldBox", valuesOf(sector20Arrays(), "TSEC.worldBox").slice(1)),
      /TSEC.worldBox holds 1535 values for 256 sectors/],
    ["a world box whose minimum lies above its maximum", () => {
      const boxes = valuesOf(sector20Arrays(), "TSEC.worldBox");
      return replaceArray(sector20Arrays(), "TSEC.worldBox", [boxes[3]! + 1, ...boxes.slice(1)]);
    }, /TSEC.worldBox of serialized sector 0 holds minimum .* above maximum .* on axis 0/],
    ["a repeated offset", () => replaceArray(sector20Arrays(), "TSEC.offset", [16, 0, ...valuesOf(sector20Arrays(), "TSEC.offset").slice(2)]),
      /TSEC.offset \(16, 0\) repeats/],
    ["lit vertex rows that miss a masked vertex", () => {
      const sector = terrainSector20Sector();
      return terrainSectorLightingArrays([{ ...sector, litRows: sector.litRows!.slice(1) }]);
    }, /lists 70 vertices, not the 71 its TLIT masks set/],
    ["lit vertex rows that do not ascend", () => {
      const sector = terrainSector20Sector();
      return terrainSectorLightingArrays([{ ...sector, litRows: [sector.litRows![1]!, sector.litRows![0]!, ...sector.litRows!.slice(2)] }]);
    }, /does not ascend strictly/],
    ["a lit vertex past 288", () => replaceArray(sector20Arrays(), "TSLV.vertex", [289, ...valuesOf(sector20Arrays(), "TSLV.vertex").slice(1)]),
      /TSLV.vertex\[0\] = 289 is outside 0..288/],
    ["a short mask without rows for the vertices past its serialized bits", () => terrainSectorLightingArrays([{ sectorIndex: 255,
      lights: [{ light: 642, maskBytes: [1] }], litRows: [{ vertex: 0, position: [0, 0, 0], normal: [0, 0, 1] }] }]),
      /terrain sector at \(240, 240\) lists 1 vertices, not the 282 its TLIT masks set or leave past their serialized bits/],
    ["a null TLIT light reference, which the converter drops and counts", () => {
      const sector = terrainSector20Sector();
      return terrainSectorLightingArrays([{ ...sector, lights: [{ light: 0, maskBytes: sector.lights![0]!.maskBytes }, ...sector.lights!] }]);
    }, /TLIT.light\[0\] = 0 is not a map export, which the converter drops and counts/],
    ["positions that miss a row", () => replaceArray(sector20Arrays(), "TSLV.position", valuesOf(sector20Arrays(), "TSLV.position").slice(3)),
      /TSLV.position and TSLV.nativeNormal hold 210 and 213 values for 71 rows/],
    ["patch starts that miss a sector", () => replaceArray(sector20Arrays(), "TSEC.shadowMapStart", valuesOf(sector20Arrays(), "TSEC.shadowMapStart").slice(1)),
      /TSEC.shadowMapStart must hold 257 starts/],
  ])("refuses %s", (_, arrays, message) => {
    expect(() => sectorLighting(arrays())).toThrow(message);
  });
});
