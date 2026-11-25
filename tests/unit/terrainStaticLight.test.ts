import { describe, expect, it } from "vitest";
import { dynamicLightColour } from "../../src/environment/model/lightmapRebuild/dynamicLightColour";
import { untracedTransitionFields } from "../../src/environment/model/nativeEnvironmentManager";
import type { NativeVector3 } from "../../src/environment/model/lightmapRebuild/lightmapRebuildTypes";
import { worldLightRadius } from "../../src/environment/model/lightmapRebuild/worldLightRadius";
import type { BgraBytes } from "../../src/environment/model/nativeColourBytes";
import { scalePlane, type NativePlane } from "../../src/environment/model/nativePlane";
import { lightSampleIntensity } from "../../src/environment/model/lightSampleIntensity";
import {
  terrainLightMaskByteCount, terrainLightMaskCoversVertex, terrainLightMaskSerializesVertex, terrainSectorStaticBase, terrainStaticLightContribution,
  terrainStaticLightInitialColour, terrainVertexStaticBase, type TerrainSectorLightMask, type TerrainStaticLight,
} from "../../src/environment/model/terrainStaticLight";
import { terrainSectorVertexCount } from "../../src/environment/model/terrainSectorLayout";
import { terrainHourlyColour, terrainVertexColour } from "../../src/environment/model/terrainVertexLighting";
import {
  bytesFromHex, float32FromHex, float32Hex, readTerrainSector20Fixture, readTerrainSector20StagedLitVertices, type TerrainSector20Light, type TerrainSector20NamedVertex,
} from "../support/terrainSector20Fixture";
import { bgraBytesFromHex, readTerrainShortMaskSectorsFixture, shortMaskSectorLitVertices } from "../support/terrainShortMaskSectorsFixture";

const fixture = readTerrainSector20Fixture();
const steadyLightIgnoresPeriodAndPhase = 0;
const settledDayEnvironmentType = 0;
const terrainStaticLightScale = 0.5;
const bgraChannels = 4;

const vectorOf = (hexes: readonly string[]): NativeVector3 => [float32FromHex(hexes[0]!), float32FromHex(hexes[1]!), float32FromHex(hexes[2]!)];
const planeOf = (hexes: readonly string[]): NativePlane => [float32FromHex(hexes[0]!), float32FromHex(hexes[1]!), float32FromHex(hexes[2]!), float32FromHex(hexes[3]!)];
const hexesOf = (values: readonly number[]) => values.map(float32Hex);

type TerrainStaticPointLight = TerrainStaticLight & { readonly sampler: { readonly effect: "point"; readonly position: NativeVector3; readonly radius: number } };

function lightColourOf(light: TerrainSector20Light): NativePlane {
  const properties = light.actorProperties;
  const colour = dynamicLightColour({
    lightType: properties.LightType, lightPeriod: steadyLightIgnoresPeriodAndPhase, lightPhase: steadyLightIgnoresPeriodAndPhase,
    lightHue: properties.LightHue, lightSaturation: properties.LightSaturation, lightBrightness: properties.LightBrightness, sunlightColour: properties.bSunlightColor,
  }, {
    tables: new Map(), blend: { oldType: settledDayEnvironmentType, targetType: settledDayEnvironmentType, weight: 1, transitionFields: untracedTransitionFields },
    hour: float32FromHex(fixture.hourFloat32Hex), levelBrightness: fixture.levelBrightness.value, levelTimeSeconds: 0,
  });
  if (colour.status !== "resolved") throw new Error(`${light.objectName} colour is unresolved: ${colour.reason}.`);
  return colour.value;
}

function terrainStaticPointLightOf(light: TerrainSector20Light): TerrainStaticPointLight {
  return { colour: lightColourOf(light), sampler: { effect: "point", position: vectorOf(light.locationHex), radius: worldLightRadius(light.actorProperties.LightRadius) } };
}

const pointLights = new Map(fixture.lights.map(light => [light.objectName, terrainStaticPointLightOf(light)]));
const sectorMasks: TerrainSectorLightMask[] = fixture.lights.map(light => ({ light: pointLights.get(light.objectName)!, visibility: bytesFromHex(light.visibilityMaskHex) }));
const namedVertexCases = fixture.namedVertices.map(vertex => [vertex.role, vertex] as const);
const litNamedVertices = fixture.namedVertices.filter(vertex => vertex.staticLightTerms.length > 0);

function coveringLights(vertexIndex: number): TerrainStaticLight[] {
  return sectorMasks.filter(mask => terrainLightMaskCoversVertex(mask.visibility, vertexIndex)).map(mask => mask.light);
}

function vertexStaticBaseOf(vertex: TerrainSector20NamedVertex): BgraBytes {
  return terrainVertexStaticBase(coveringLights(vertex.localIndex), vectorOf(vertex.worldPositionHex), vectorOf(vertex.vertexNormalHex));
}

function bgraAt(bases: Uint8Array, vertexIndex: number): BgraBytes {
  const start = vertexIndex * bgraChannels;
  return [bases[start]!, bases[start + 1]!, bases[start + 2]!, bases[start + 3]!];
}

function masksLimitedTo(vertexIndices: readonly number[]): TerrainSectorLightMask[] {
  return sectorMasks.map(mask => {
    const visibility = new Uint8Array(terrainLightMaskByteCount);
    for (const vertexIndex of vertexIndices) {
      if (terrainLightMaskCoversVertex(mask.visibility, vertexIndex)) visibility[Math.floor(vertexIndex / 8)]! |= 1 << (vertexIndex % 8);
    }
    return { light: mask.light, visibility };
  });
}

function litVerticesOf(vertices: readonly TerrainSector20NamedVertex[]) {
  const ordered = [...vertices].sort((left, right) => left.localIndex - right.localIndex);
  return {
    litVertices: Uint16Array.from(ordered.map(vertex => vertex.localIndex)),
    positions: Float32Array.from(ordered.flatMap(vertex => vectorOf(vertex.worldPositionHex))),
    normals: Float32Array.from(ordered.flatMap(vertex => vectorOf(vertex.vertexNormalHex))),
  };
}

describe("DB-20 sector 20 fixture", () => {
  it("is the copied 20_21 TerrainSector20 section pinned by the DB-20 sha256", () => {
    expect(fixture.source).toMatchObject({ question: "DB-20", sha256: "f245a25700ad65bb628fd27625f5f0602df5bc8a0b0f1356426ccd57e11d1e5c" });
    expect(fixture.sector).toMatchObject({ sectorIndex: 20, offsetXY: [64, 16], quadsXY: [16, 16] });
    expect(fixture.stream).toHaveLength(terrainSectorVertexCount);
    expect(fixture.namedVertices).toHaveLength(6);
    expect(fixture.lights.map(light => light.objectName)).toEqual(["20_21.Light138", "20_21.Light115"]);
  });
});

describe("FDynamicLight::Update 0x10674660 terms of the TLIT lights through the existing ports", () => {
  it.each(fixture.lights.map(light => [light.objectName, light] as const))("%s colour, radius and position are bit-equal to the native FDynamicLight", (_, light) => {
    const pointLight = pointLights.get(light.objectName)!;
    expect(hexesOf(pointLight.colour)).toEqual(light.nativeDynamicLight.colorFPlaneHex);
    expect(float32Hex(pointLight.sampler.radius)).toBe(light.nativeDynamicLight.worldLightRadiusHex);
    expect(hexesOf(pointLight.sampler.position)).toEqual(light.nativeDynamicLight.positionHex);
  });
});

describe("FDynamicLight::SampleIntensity 0x10670640 and the StaticLight 0x1071fc20 contribution", () => {
  const termCases = litNamedVertices.flatMap(vertex => vertex.staticLightTerms.map(term => [`${vertex.role} ${term.objectName}`, vertex, term] as const));

  it("covers the four native terms of the three lit vertices, one light each on two and both lights on the third", () => {
    expect(litNamedVertices.map(vertex => vertex.staticLightTerms.length)).toEqual([1, 1, 2]);
    expect(termCases).toHaveLength(4);
  });

  it.each(termCases)("%s intensity and FColor(colour * I * 0.5f) are bit-equal", (_, vertex, term) => {
    const light = pointLights.get(term.objectName)!;
    const intensity = lightSampleIntensity(light.sampler, { worldPosition: vectorOf(vertex.worldPositionHex), worldNormal: vectorOf(vertex.vertexNormalHex) });
    expect(float32Hex(intensity)).toBe(term.sampleIntensityHex.intensity);
    const colourTimesIntensity = scalePlane(light.colour, intensity);
    expect(hexesOf(colourTimesIntensity)).toEqual(term.colourTimesIntensityHex);
    expect(hexesOf(scalePlane(colourTimesIntensity, terrainStaticLightScale))).toEqual(term.colourTimesIntensityTimesHalfHex);
    expect(terrainStaticLightContribution(light.colour, intensity)).toEqual(term.contributedBGRA);
  });
});

describe("StaticLight 0x1071fc20 TLIT bit addressing", () => {
  it("reads 37-byte masks with bit (17 * ly + lx) & 7 of byte (17 * ly + lx) >> 3", () => {
    expect(terrainLightMaskByteCount).toBe(37);
    for (const vertex of litNamedVertices) {
      expect([vertex.maskByteIndex, vertex.maskBitInByte]).toEqual([Math.floor(vertex.localIndex / 8), vertex.localIndex % 8]);
    }
  });

  it.each(fixture.lights.map(light => [light.objectName, light] as const))("%s covers exactly the stream vertices REA lists for it", (_, light) => {
    const visibility = bytesFromHex(light.visibilityMaskHex);
    const covered = Array.from({ length: terrainSectorVertexCount }, (_unused, vertexIndex) => vertexIndex).filter(vertexIndex => terrainLightMaskCoversVertex(visibility, vertexIndex));
    expect(covered).toEqual(light.streamLitVertices);
    expect(covered).toHaveLength(light.setBitCount);
  });

  it("lights 71 vertices, 25 of them twice, and leaves 218 at the black alpha 255 start colour", () => {
    const coverCounts = fixture.stream.map(row => coveringLights(row.localIndex).length);
    expect(coverCounts.filter(count => count > 0)).toHaveLength(fixture.litVertexCount);
    expect(coverCounts.filter(count => count === 2)).toHaveLength(fixture.doubleLitVertexCount);
    const unlitRows = fixture.stream.filter((_, vertexIndex) => coverCounts[vertexIndex] === 0);
    expect(unlitRows).toHaveLength(fixture.unlitVertexCount);
    for (const row of unlitRows) expect(row.staticBase).toEqual(terrainStaticLightInitialColour);
  });
});

describe("StaticLight 0x1071fc20 static base and the final stream colour of the six named vertices", () => {
  it.each(namedVertexCases)("%s static base and final colour are byte-equal", (_, vertex) => {
    const staticBase = vertexStaticBaseOf(vertex);
    expect(staticBase).toEqual(vertex.staticBaseBGRA);
    const hourly = terrainHourlyColour(planeOf(fixture.hsvTerrainLightHex), vertex.tintInterpolatedTrunc, fixture.terrainAmbientRGB);
    expect(hourly).toEqual(vertex.hourlyCombinedBGRA);
    expect(terrainVertexColour(staticBase, hourly)).toEqual(vertex.finalStreamBGRA);
    expect(fixture.stream[vertex.localIndex]!.final).toEqual(vertex.finalStreamBGRA);
  });
});

describe("StaticLight 0x1071fc20 over a sector", () => {
  it("writes each lit row's static base and black alpha 255 everywhere else", () => {
    const litIndices = litNamedVertices.map(vertex => vertex.localIndex);
    const bases = terrainSectorStaticBase(masksLimitedTo(litIndices), litVerticesOf(litNamedVertices)).bgra;
    expect(bases).toHaveLength(terrainSectorVertexCount * bgraChannels);
    for (const vertex of litNamedVertices) expect(bgraAt(bases, vertex.localIndex)).toEqual(vertex.staticBaseBGRA);
    for (let vertexIndex = 0; vertexIndex < terrainSectorVertexCount; vertexIndex += 1) {
      if (!litIndices.includes(vertexIndex)) expect(bgraAt(bases, vertexIndex)).toEqual(terrainStaticLightInitialColour);
    }
  });

  it("reproduces all 289 native static bases from the staged converter rows and the native masks", () => {
    const staged = readTerrainSector20StagedLitVertices();
    expect(staged.litVertices).toHaveLength(fixture.litVertexCount);
    const bases = terrainSectorStaticBase(sectorMasks, staged).bgra;
    for (const row of fixture.stream) expect(bgraAt(bases, row.localIndex), `vertex ${row.localIndex}`).toEqual(row.staticBase);
  });

  it("refuses a covered vertex without a lit row, a vertex past a short mask without a lit row, a mask over 37 bytes, a repeated row and short geometry", () => {
    const rows = litVerticesOf(litNamedVertices);
    expect(() => terrainSectorStaticBase(sectorMasks, rows)).toThrow(RangeError);
    expect(() => terrainSectorStaticBase([{ light: sectorMasks[0]!.light, visibility: new Uint8Array(34) }], rows)).toThrow(/vertex 272 needs a lit vertex row/);
    expect(() => terrainSectorStaticBase([{ light: sectorMasks[0]!.light, visibility: new Uint8Array(38) }], rows)).toThrow(/38 bytes, more than 37/);
    expect(() => terrainSectorStaticBase([], { ...rows, litVertices: Uint16Array.of(176, 176, 232) })).toThrow(RangeError);
    expect(() => terrainSectorStaticBase([], { ...rows, normals: rows.normals.subarray(3) })).toThrow(RangeError);
  });
});

describe("StaticLight 0x1071fc20 over the DB-21 21_14 TerrainSector207 edge sector and its 34-byte mask", () => {
  const { source, edgeSector } = readTerrainShortMaskSectorsFixture();
  const rows = shortMaskSectorLitVertices(edgeSector);
  const location = edgeSector.light.fields.find(field => field.field === "Location")!.value as { readonly X: number; readonly Y: number; readonly Z: number };
  const light: TerrainStaticPointLight = { colour: planeOf(edgeSector.dynamicLightColourF32Hex),
    sampler: { effect: "point", position: [location.X, location.Y, location.Z], radius: float32FromHex(edgeSector.worldRadiusF32Hex) } };
  const visibility = bytesFromHex(edgeSector.maskHex);
  const componentsAt = (components: Float32Array, row: number): NativeVector3 => [components[row * 3]!, components[row * 3 + 1]!, components[row * 3 + 2]!];
  const sampleOf = (vertexIndex: number) => {
    const row = Array.from(rows.litVertices).indexOf(vertexIndex);
    return { worldPosition: componentsAt(rows.positions, row), worldNormal: componentsAt(rows.normals, row) };
  };

  it("is the REA b597f2b6 fixture-edge.json replay pinned by its sha256, with Light85's mask ending at bit 272", () => {
    expect(source.colours).toMatchObject({ commit: "b597f2b68e4237c8559bce575e941ae6437e9609", file: "fixture-edge.json",
      sha256: "34d08895e258aa9c80270b1809c9b9cb852c917257ef568783b67294efc5ccdf" });
    expect(source.map.sha256).toBe("614a74a914961adf8c99bf6c9da6255015095cbf2994a181c107103aca8d7869");
    expect([edgeSector.sectorIndex, edgeSector.offset, edgeSector.light.object, visibility.length, edgeSector.serializedBits]).toEqual(
      [207, [240, 192], "21_14.Light85", 34, 272]);
    expect(terrainLightMaskSerializesVertex(visibility, 271)).toBe(true);
    expect(terrainLightMaskSerializesVertex(visibility, 272)).toBe(false);
    expect(float32Hex(worldLightRadius(64))).toBe(edgeSector.worldRadiusF32Hex);
  });

  it("stages a row for each of the 30 set bits and each of the 17 vertices past the mask", () => {
    const past = Array.from({ length: terrainSectorVertexCount - 272 }, (_, index) => 272 + index);
    expect(Array.from(rows.litVertices)).toEqual([...edgeSector.setBitIntensities.map(row => row.vertex), ...past]);
  });

  it.each(edgeSector.setBitIntensities.map(row => [row.vertex, row] as const))("vertex %i intensity and static base are bit-equal to the native replay", (vertexIndex, row) => {
    const sample = sampleOf(vertexIndex);
    expect(float32Hex(lightSampleIntensity(light.sampler, sample))).toBe(row.intensityF32Hex);
    expect(terrainVertexStaticBase([light], sample.worldPosition, sample.worldNormal)).toEqual(bgraBytesFromHex(row.staticBgraHex));
  });

  it("reproduces all 289 native static and final colours at hour 03b14241 and resolves vertices 272..288, where Light85 adds nothing", () => {
    expect(edgeSector.hourF32Hex).toBe("03b14241");
    const staticBase = terrainSectorStaticBase([{ light, visibility }], rows);
    expect(staticBase.verticesLitPastSerializedMask).toEqual([]);
    const [ambientBlue, ambientGreen, ambientRed] = bgraBytesFromHex(edgeSector.terrainAmbientBgraHex);
    const intensities = bytesFromHex(edgeSector.interpolatedIntensityHex);
    expect(intensities).toHaveLength(terrainSectorVertexCount);
    for (let vertexIndex = 0; vertexIndex < terrainSectorVertexCount; vertexIndex += 1) {
      const base = bgraAt(staticBase.bgra, vertexIndex);
      expect(base, `vertex ${vertexIndex}`).toEqual(bgraBytesFromHex(edgeSector.nativeStaticBgraHex[vertexIndex]!));
      const hourly = terrainHourlyColour(planeOf(edgeSector.terrainLightF32Hex), intensities[vertexIndex]!, [ambientRed, ambientGreen, ambientBlue]);
      expect(terrainVertexColour(base, hourly), `vertex ${vertexIndex}`).toEqual(bgraBytesFromHex(edgeSector.nativeFinalBgraHex[vertexIndex]!));
    }
    for (let vertexIndex = 272; vertexIndex < terrainSectorVertexCount; vertexIndex += 1) expect(lightSampleIntensity(light.sampler, sampleOf(vertexIndex))).toBe(0);
  });
});
