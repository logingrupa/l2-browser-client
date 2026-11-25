import { describe, expect, it } from "vitest";
import {
  direct3dDirectionalLight, direct3dLightRecordBytes, direct3dPointLight, direct3dSpotLight, fillDirect3dLightRecord, halfColourType, terrainColourType,
  type Direct3dLightRecord,
} from "../../src/environment/model/direct3dLightRecordFill";
import {
  fixedFunctionPositionalDiffuseSum, fixedFunctionPositionalLightDiffuse, fixedFunctionVertexColour, inverseTransposeNormal, rowVectorTransform, type LinearRows,
} from "../../src/environment/model/fixedFunctionVertexLighting";
import type { NativeVector3 } from "../../src/environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { NativePlane } from "../../src/environment/model/nativePlane";
import { STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS } from "../../src/environment/model/staticMeshHardwareLightingEngineConstants";
import { readStaticMeshHardwareLightingFixtures, type HardwareFillFixture } from "../support/staticMeshHardwareLightingFixtures";
import { float32ListFromHex, readTerrainLightStateFixture } from "../support/terrainLightStateFixture";

const document = readStaticMeshHardwareLightingFixtures();
const reference = document.vertexReference;
const boundAttenuationOffsets = [84, 85, 86, 87, 88, 89, 90, 91];
const spotAxis: NativeVector3 = [0, 0, -1];

function filled(fixture: HardwareFillFixture): Direct3dLightRecord {
  const fill = fillDirect3dLightRecord(fixture.light, fixture.colorType, fixture.lighting2X === 1, fixture.receiverSphere);
  if (fill.status !== "filled") throw new Error(`fill fixture ${fixture.token} slot ${fixture.slot} has a zero profile`);
  return fill.record;
}

const bytesHex = (record: Direct3dLightRecord) => Buffer.from(direct3dLightRecordBytes(record)).toString("hex");
const linearRows = (matrix: readonly number[]): LinearRows => [[matrix[0]!, matrix[1]!, matrix[2]!], [matrix[4]!, matrix[5]!, matrix[6]!], [matrix[8]!, matrix[9]!, matrix[10]!]];
const translation = (matrix: readonly number[]): NativeVector3 => [matrix[12]!, matrix[13]!, matrix[14]!];
const receiverLocalToWorld = (actorExportIndex: number) => document.receivers.find(receiver => receiver.actorExportIndex === actorExportIndex)!.localToWorld;
const wallLocalToWorld = receiverLocalToWorld(document.wall5383.actorExportIndex);

function wallVertexColours(records: readonly Direct3dLightRecord[]): NativeVector3[] {
  const rows = linearRows(wallLocalToWorld), offset = translation(wallLocalToWorld);
  const ambient: NativeVector3 = [reference.globalAmbient[0], reference.globalAmbient[1], reference.globalAmbient[2]];
  return reference.vertices.map(vertex => fixedFunctionVertexColour([vertex.color0[0], vertex.color0[1], vertex.color0[2]], ambient,
    fixedFunctionPositionalDiffuseSum(records, rowVectorTransform(rows, offset, vertex.position), inverseTransposeNormal(rows, vertex.normal))));
}

function boundRecord(light: (typeof reference.lights)[number]): Direct3dLightRecord {
  return { type: light.type, diffuse: light.diffuse, specular: [0, 0, 0, 0], ambient: [0, 0, 0, 0], position: light.position, direction: light.direction,
    range: light.range, falloff: 0, attenuation: light.attenuation, theta: light.theta, phi: light.phi };
}

describe("D3DLIGHT9 fill 0x10024410 (RM-28)", () => {
  it("covers the 28 native fresh fill fixtures", () => {
    expect(document.fill.length).toBe(28);
  });

  it.each(document.fill.map((fixture, index) => [index, fixture.token, fixture.slot, fixture] as const))("matches native fixture %i (%s slot %i) byte for byte",
    (_, __, ___, fixture) => {
      expect(bytesHex(filled(fixture))).toBe(fixture.nativeFreshBytesHex);
    });

  it("differs from the bound record only in the attenuation fit, as the cache key omits the receiver sphere", () => {
    const differing = document.fill.filter(fixture => fixture.differingOffsets.length > 0);
    expect(differing.length).toBe(8);
    for (const fixture of differing) expect(fixture.differingOffsets.every(offset => boundAttenuationOffsets.includes(offset))).toBe(true);
  });

  it("fills a spot light of either native spot effect like the point fit with its direction, Theta 0, Phi f32 pi / 2 and Falloff 0", () => {
    const fixture = document.fill.find(entry => entry.light.effect !== 19)!;
    const point = filled(fixture);
    for (const effect of STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS.spotLightEffects.value) {
      const spot = fillDirect3dLightRecord({ ...fixture.light, effect, direction: spotAxis }, fixture.colorType, true, fixture.receiverSphere);
      expect(spot).toEqual({ status: "filled", record: { ...point, type: direct3dSpotLight, direction: spotAxis, theta: 0,
        phi: Math.fround(STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS.spotOuterCone.value), falloff: 0 } });
    }
    expect(point.type).toBe(direct3dPointLight);
  });

  it("skips the record when the fit profile is zero", () => {
    const fixture = document.fill[0]!;
    expect(fillDirect3dLightRecord(fixture.light, fixture.colorType, true, [fixture.light.position[0] + 5000, fixture.light.position[1], fixture.light.position[2], 1]))
      .toEqual({ status: "zero-profile" });
  });
});

describe("D3D9 fixed-function spot factor of the native spot record", () => {
  const fixture = document.fill.find(entry => entry.light.effect !== 19)!;
  const pointRecord = filled(fixture);
  const spotFill = fillDirect3dLightRecord({ ...fixture.light, effect: STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS.spotLightEffects.value[0], direction: spotAxis },
    fixture.colorType, true, fixture.receiverSphere);
  if (spotFill.status !== "filled") throw new Error("the spot fill has a zero profile");
  const spotRecord = spotFill.record;
  const vertexAlong = (axis: NativeVector3, distance: number): NativeVector3 =>
    [pointRecord.position[0] + axis[0] * distance, pointRecord.position[1] + axis[1] * distance, pointRecord.position[2] + axis[2] * distance];
  const facingLight = (axis: NativeVector3): NativeVector3 => [-axis[0], -axis[1], -axis[2]];
  const distance = pointRecord.range / 4;

  it("lights a vertex inside the outer cone like the point light, since Falloff 0 makes the penumbra factor 1", () => {
    expect(fixedFunctionPositionalLightDiffuse(spotRecord, vertexAlong(spotAxis, distance), facingLight(spotAxis)))
      .toEqual(fixedFunctionPositionalLightDiffuse(pointRecord, vertexAlong(spotAxis, distance), facingLight(spotAxis)));
  });

  it("leaves a vertex outside the outer cone of Phi / 2 dark", () => {
    const outsideAxis: NativeVector3 = [Math.sin(Math.PI / 3), 0, -Math.cos(Math.PI / 3)];
    expect(fixedFunctionPositionalLightDiffuse(pointRecord, vertexAlong(outsideAxis, distance), facingLight(outsideAxis))[0]).toBeGreaterThan(0);
    expect(fixedFunctionPositionalLightDiffuse(spotRecord, vertexAlong(outsideAxis, distance), facingLight(outsideAxis))).toEqual([0, 0, 0]);
  });
});

describe("fixed-function vertex lighting of wall 5383 (RM-28)", () => {
  it("takes WORLD from the staged LocalToWorld and an orthonormal VIEW, and RM-27 and RM-30 agree on the 4900 LocalToWorld", () => {
    expect(reference.world).toEqual(wallLocalToWorld);
    expect(receiverLocalToWorld(document.rm27Receiver.actorExportIndex)).toEqual(document.rm27Receiver.localToWorld);
    const view = linearRows(reference.view);
    for (let row = 0; row < 3; row += 1) for (let other = 0; other < 3; other += 1) {
      const product = view[row]![0] * view[other]![0] + view[row]![1] * view[other]![1] + view[row]![2] * view[other]![2];
      expect(product).toBeCloseTo(row === other ? 1 : 0, 12);
    }
  });

  it("reproduces the bound-light reference vertices from the positional lights with ambient 40 / 255 and emissive COLOR0", () => {
    expect(document.wall5383.ambientBGRA.slice(0, 3)).toEqual([40, 40, 40]);
    expect(document.wall5383.color0BGRA).toEqual(reference.vertices.map(vertex => vertex.color0.map(channel => channel * 255)));
    expect(reference.globalAmbient[0]).toBe(40 / 255);
    const colours = wallVertexColours(reference.lights.filter(light => light.type !== direct3dDirectionalLight).map(boundRecord));
    reference.expected.forEach((expected, vertex) => {
      for (let channel = 0; channel < 3; channel += 1) expect(colours[vertex]![channel]).toBeCloseTo(expected.postLightingDiffuseRGBA[channel]!, 9);
    });
  });

  it("refits the attenuation per receiver, so v0 lands near 0.1573 instead of the cache-bound 0.2103", () => {
    const fresh = document.fill.filter(fixture => fixture.token === reference.captureToken && fixture.actor === "20_20.StaticMeshActor1096").map(filled);
    const colours = wallVertexColours(fresh.filter(record => record.type !== direct3dDirectionalLight));
    expect(colours[0]![0]).toBeCloseTo(0.1573, 4);
    expect(colours[2]).toEqual([40 / 255, 40 / 255, 40 / 255]);
  });
});

describe("DB-22 terrain slot fill (loop 0x107384f0, SetLight 0x10024410)", () => {
  const fills = readTerrainLightStateFixture().fills.cases;
  const vectorOf = (hex: string) => float32ListFromHex(hex) as unknown as NativeVector3;
  const sourceOf = (fill: (typeof fills)[number]) => ({ effect: fill.effect, position: vectorOf(fill.positionF32LE), direction: vectorOf(fill.directionF32LE),
    radius: float32ListFromHex(fill.radiusF32LE)[0]!, colour: float32ListFromHex(fill.colourF32LE) as unknown as NativePlane });

  it("pins colour type 4 for terrain next to colour type 1 for meshes", () => {
    expect(terrainColourType).toMatchObject({ value: 4, status: "confirmed-interlude" });
    expect(terrainColourType.provenance).toContain("0x107384f0");
    expect(halfColourType).toBe(1);
  });

  it.each(fills.map(fill => [fill.name, fill] as const))("reproduces the native 104-byte record of fresh fill %s", (_, fill) => {
    const result = fillDirect3dLightRecord(sourceOf(fill), fill.colorType, fill.lighting2X === 1, float32ListFromHex(fill.receiverSphereF32LE) as unknown as NativePlane);
    expect(result.status === "filled").toBe(fill.success);
    if (result.status === "filled") expect(bytesHex(result.record)).toBe(fill.localRecordHex);
  });

  it("keeps dyn+0x38 unhalved for colour type 4 and halves it for colour type 1 at equal inputs", () => {
    const pair = (colorType: number) => fills.find(fill => fill.name === `effect0-type${colorType}-2x0`)!;
    const diffuse = (colorType: number) => {
      const result = fillDirect3dLightRecord(sourceOf(pair(colorType)), colorType, false, [0, 0, 0, -1]);
      return result.status === "filled" ? result.record.diffuse.slice(0, 3) : null;
    };
    expect(diffuse(terrainColourType.value)).toEqual(float32ListFromHex(pair(4).colourF32LE).slice(0, 3));
    expect(diffuse(halfColourType)).toEqual(float32ListFromHex(pair(1).colourF32LE).slice(0, 3).map(channel => channel / 2));
  });
});
