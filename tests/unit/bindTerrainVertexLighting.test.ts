import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it } from "vitest";
import { bindTerrainVertexLighting } from "../../src/scene/world/lighting/bindTerrainVertexLighting";
import { terrainSectorBoundaryColourSplitReason } from "../../src/scene/world/lighting/terrainMeshDiffuse";
import { decodeTileLighting } from "../../src/scene/world/lighting/decodeTileLighting";
import type { HourlyLightingInputs } from "../../src/scene/world/lighting/decodeHourlyLightingInputs";
import { rebuildLevelBrightness, type RebuildLightEnvironment } from "../../src/scene/world/lighting/rebuildShadowLights";
import { terrainSampleKeysUnstagedReason } from "../../src/scene/world/lighting/terrainMeshSectorVertices";
import { gatherTerrainGroupLights, terrainGroupLightSource, terrainSectorGroup } from "../../src/scene/world/lighting/terrainSectorGroupLights";
import { staticMeshHardwareLightColour } from "../../src/scene/world/lighting/staticMeshHardwareLights";
import { terrainStaticLightResolver } from "../../src/scene/world/lighting/terrainStaticLights";
import {
  hourlyEnvironmentAt, probeColumn, probeRow, probeSectorIndex, probeSectorVertex, terrainIntensityArrays, terrainSectorLightingArrays, type TerrainSectorFixture,
} from "../support/hourlyLightingInputsFixture";
import { fixtureNumber, fixtureNumbers, readHourlyLightingFixtures } from "../support/hourlyLightingFixtures";
import { rebuildEnvironmentAtHourSix } from "../support/lightmapRebuildFixture";
import { readTerrainSector20Fixture } from "../support/terrainSector20Fixture";
import { terrainSector20Payload } from "../support/terrainSector20Payload";
import { tileLightingArrays, tileLightingPayload, tileLightingRecordsDocument } from "../support/tileLightingFixture";
import type { TypedPayloadFixtureArray } from "../support/typedPayloadFixture";
import { untracedTransitionFields } from "../../src/environment/model/nativeEnvironmentManager";
import { fixedFunctionPositionalDiffuseSum } from "../../src/environment/model/fixedFunctionVertexLighting";
import { terrainFixedFunctionDiffuse } from "../../src/environment/model/terrainFixedFunctionDiffuse";

const scenes: Scene[] = [];
const absentLight = 999;

afterEach(() => {
  for (const scene of scenes.splice(0)) {
    const engine = scene.getEngine();
    scene.dispose();
    engine.dispose();
  }
});

function hourlyInputs(arrays: readonly TypedPayloadFixtureArray[]): HourlyLightingInputs {
  const payload = tileLightingPayload(arrays);
  return decodeTileLighting(payload.assetRecord, payload.payloadBytes).hourly;
}

function bindingOf(hourly: HourlyLightingInputs, rebuildEnvironment: RebuildLightEnvironment = rebuildEnvironmentAtHourSix) {
  return bindTerrainVertexLighting({ intensityMaps: hourly.terrainIntensityMaps, sectorLighting: hourly.terrainSectorLighting,
    resolveLight: terrainStaticLightResolver(hourly.lightActors, rebuildEnvironment),
    groupLights: terrainGroupLightSource(hourly.lightActors.lights, rebuildLevelBrightness(hourly.lightActors.levelInfos), () => rebuildEnvironment) });
}

const probeTileInputs = (sectors: readonly TerrainSectorFixture[] = []) =>
  hourlyInputs([...tileLightingArrays(), ...terrainIntensityArrays(), ...terrainSectorLightingArrays(sectors)]);

function terrainMesh(origin: readonly [number, number], quads: readonly [number, number] = [2, 2], extras = true): Mesh {
  const scene = new Scene(new NullEngine());
  scenes.push(scene);
  const mesh = new Mesh(`terrain at ${origin.join(",")}`, scene);
  const vertexCount = (quads[0] + 1) * (quads[1] + 1);
  Object.assign(new VertexData(), { positions: Array.from({ length: vertexCount * 3 }, (_, index) => index), indices: [0, 1, 3] }).applyToMesh(mesh);
  mesh.metadata = extras ? { gltf: { extras: { nativeSampleGrid: { offset: [...origin], quads: [...quads] }, seamSampleKeys: [] } } } : null;
  return mesh;
}

const probeMesh = () => terrainMesh([probeColumn - 1, probeRow - 1]);
const probeMeshVertex = 4;
const rgbaBytesAt = (mesh: Mesh, vertex: number) =>
  Array.from(mesh.getVerticesData(VertexBuffer.ColorKind)!).slice(vertex * 4, vertex * 4 + 4).map(channel => Math.round(channel * 255));
const terrainFixtureRows = () => readHourlyLightingFixtures().fixtures.filter(row => row.surfaceType === "terrain" && row.controlWord === "0x7f");

describe("bindTerrainVertexLighting", () => {
  it.each(terrainFixtureRows().map(row => [row.hour, row] as const))("writes the DB-7 vertex colour of sample (134,129) at hour %s", (hour, row) => {
    const mesh = probeMesh();
    const binding = bindingOf(probeTileInputs());
    binding.addChunk("chunk-0-0", [mesh], () => hourlyEnvironmentAt(hour));
    const expectedBgra = fixtureNumbers(row.output, "vertexBGRA");
    const inspection = binding.inspection();
    expect(inspection).toMatchObject({ gap: null, rebuildCount: 1, lastRebuildHour: hour, colouredMeshCount: 1, colouredVertexCount: 9,
      staticBase: { litVertexCount: 0, litSectorCount: 0, unresolvedVertexCounts: {} }, colourSource: { revision: 1, resolvedVertexCount: 256 * 289, vertexCount: 256 * 289 },
      refreshThreshold: { reason: "terrain-refresh-threshold-unresolved" } });
    expect(inspection.probe).toEqual({ column: probeColumn, row: probeRow, intensity: fixtureNumber(row.input, "truncatedIntensity"), bgra: expectedBgra,
      unresolvedReason: null });
    expect(inspection.mapBlend).toMatchObject({ index: fixtureNumbers(row.input, "mapIndices")[0], nextIndex: fixtureNumbers(row.input, "mapIndices")[1] });
    expect(rgbaBytesAt(mesh, probeMeshVertex)).toEqual([expectedBgra[2], expectedBgra[1], expectedBgra[0], expectedBgra[3]]);
    expect(binding.colourSource.vertexColourAt(probeSectorIndex, probeSectorVertex))
      .toEqual({ status: "resolved", rgba: [expectedBgra[2], expectedBgra[1], expectedBgra[0], expectedBgra[3]] });
    expect(binding.meshColourGap(mesh)).toBeNull();
    expect(mesh.useVertexColors).toBe(false);
  });

  it("rebuilds only when the environment manager raises its lighting dirty flag and holds the last colours through a type transition", () => {
    const mesh = probeMesh();
    const binding = bindingOf(probeTileInputs());
    binding.addChunk("chunk-0-0", [mesh], () => hourlyEnvironmentAt(0));
    const coloursAtZero = Array.from(mesh.getVerticesData(VertexBuffer.ColorKind)!);
    binding.update(false, () => hourlyEnvironmentAt(12));
    expect(binding.inspection()).toMatchObject({ rebuildCount: 1, lastRebuildHour: 0 });
    binding.update(true, () => hourlyEnvironmentAt(12));
    expect(binding.inspection()).toMatchObject({ rebuildCount: 2, lastRebuildHour: 12, heldReason: null, colourSource: { revision: 2 } });
    expect(Array.from(mesh.getVerticesData(VertexBuffer.ColorKind)!)).not.toEqual(coloursAtZero);
    const coloursAtNoon = Array.from(mesh.getVerticesData(VertexBuffer.ColorKind)!);
    binding.update(true, () => hourlyEnvironmentAt(18, { oldType: 0, targetType: 3, weight: 0.5, transitionFields: untracedTransitionFields }));
    expect(binding.inspection()).toMatchObject({ rebuildCount: 2, lastRebuildHour: 12, heldReason: "env-color-transition-unresolved", colourSource: { revision: 2 } });
    expect(Array.from(mesh.getVerticesData(VertexBuffer.ColorKind)!)).toEqual(coloursAtNoon);
  });

  it("writes no colours to a mesh with a vertex whose static base is unresolved and names the first owner reason", () => {
    const mesh = probeMesh();
    const binding = bindingOf(probeTileInputs([{ sectorIndex: probeSectorIndex,
      lights: [{ light: absentLight, maskBytes: Array.from({ length: 37 }, (_, byte) => byte === Math.floor(probeSectorVertex / 8) ? 1 << (probeSectorVertex % 8) : 0) }],
      litRows: [{ vertex: probeSectorVertex, position: [0, 0, 0], normal: [0, 0, 1] }] }]));
    binding.addChunk("chunk-0-0", [mesh], () => hourlyEnvironmentAt(12));
    const reason = `terrain-static-light-record-absent:${absentLight}`;
    expect(binding.inspection()).toMatchObject({ rebuildCount: 1, colouredMeshCount: 0, meshGaps: { [reason]: 1 },
      staticBase: { litVertexCount: 1, litSectorCount: 1, unresolvedVertexCounts: { [reason]: 1 } } });
    expect(binding.meshColourGap(mesh)).toBe(reason);
    expect(binding.inspection().probe?.unresolvedReason).toBe(reason);
    expect(binding.colourSource.vertexColourAt(probeSectorIndex, probeSectorVertex)).toEqual({ status: "unresolved", reason });
    expect(mesh.isVerticesDataPresent(VertexBuffer.ColorKind)).toBe(false);
  });

  it("splits a mesh whose sector border vertex has different static bases in its two sectors, and colours a mesh inside sector 20 from the colour source", () => {
    const built = terrainSector20Payload();
    const binding = bindingOf(hourlyInputs(built.arrays), built.rebuildEnvironment);
    const acrossBorder = terrainMesh([73, 31]), inside = terrainMesh([69, 25]);
    binding.addChunk("chunk-0-0", [acrossBorder, inside], () => built.environment);
    expect(binding.inspection().meshGaps).toEqual({ [terrainSectorBoundaryColourSplitReason]: 1 });
    expect(binding.meshColourGap(acrossBorder)).toBe(terrainSectorBoundaryColourSplitReason);
    expect(acrossBorder.isVerticesDataPresent(VertexBuffer.ColorKind)).toBe(false);
    const named = readTerrainSector20Fixture().stream.find(row => row.globalColumn === 70 && row.globalRow === 26)!;
    expect(rgbaBytesAt(inside, probeMeshVertex)).toEqual([named.final[2], named.final[1], named.final[0], named.final[3]]);
  });

  it("reports a visible gap and writes no colours for terrain converted before the TIntMap, the sector offsets or the sample keys", () => {
    const unstagedMesh = probeMesh();
    const unstagedBinding = bindingOf(hourlyInputs(tileLightingArrays()));
    unstagedBinding.addChunk("chunk-0-0", [unstagedMesh], () => hourlyEnvironmentAt(0));
    unstagedBinding.update(true, () => hourlyEnvironmentAt(0));
    expect(unstagedBinding.inspection()).toMatchObject({ gap: "hourly-lighting-input-unstaged:TINT.time", rebuildCount: 0, probe: null, colouredMeshCount: 0, staticBase: null });
    expect(unstagedBinding.colourSource.vertexColourAt(0, 0)).toEqual({ status: "unresolved", reason: "hourly-lighting-input-unstaged:TINT.time" });
    expect(unstagedBinding.meshColourGap(unstagedMesh)).toBe("hourly-lighting-input-unstaged:TINT.time");
    expect(unstagedMesh.isVerticesDataPresent(VertexBuffer.ColorKind)).toBe(false);
    const sectorsUnstaged = bindingOf(hourlyInputs([...tileLightingArrays(), ...terrainIntensityArrays()]));
    expect(sectorsUnstaged.inspection()).toMatchObject({ gap: "hourly-lighting-input-unstaged:TSEC.exportIndex", colourSource: { revision: 0 } });
    const unkeyedMesh = terrainMesh([0, 0], [1, 1], false);
    const binding = bindingOf(probeTileInputs());
    binding.addChunk("chunk-0-0", [unkeyedMesh], () => hourlyEnvironmentAt(0));
    expect(binding.inspection()).toMatchObject({ meshGaps: { [terrainSampleKeysUnstagedReason]: 1 }, colouredMeshCount: 0 });
    expect(unkeyedMesh.isVerticesDataPresent(VertexBuffer.ColorKind)).toBe(false);
    binding.removeChunk("chunk-0-0");
    expect(binding.inspection().meshGaps).toEqual({});
  });
});

describe("bindTerrainVertexLighting DB-22 sector group DIFFUSE", () => {
  const lightField = (field: string, value: unknown) => ({ declaringClass: "Engine.Light", field, provenance: "authored", value });
  const groupLightRecord = (actorClass: string, fields: Readonly<Record<string, unknown>>) => ({ exportIndex: 77, object: "Fixture.Light77", actorClass,
    fields: Object.entries({ LightEffect: 0, LightType: 1, Location: { X: 16500, Y: 16500, Z: 0 }, LightRadius: 1200, LightBrightness: 64, LightCone: 128,
      Rotation: { Pitch: 0, Yaw: 0, Roll: 0 }, LightHue: 0, LightSaturation: 255, LightPeriod: 0, LightPhase: 0, bSunlightColor: false, bSpecialLit: false,
      bDynamicLight: true, bLightChanged: false, bDeleteMe: false, bStatic: false, bTimeLight: false, ...fields }).map(([field, value]) => lightField(field, value)) });
  const tileWithLights = (lights: readonly unknown[]) => hourlyInputs([...tileLightingArrays({ ...tileLightingRecordsDocument(), lights,
    levelInfos: [{ exportIndex: 1, fields: [{ declaringClass: "Engine.LevelInfo", field: "Brightness", provenance: "class-default", value: 1 }] }] }),
  ...terrainIntensityArrays(), ...terrainSectorLightingArrays()]);
  function withNativeStream(mesh: Mesh): Mesh {
    const vertexCount = mesh.getTotalVertices();
    mesh.setVerticesData(VertexBuffer.PositionKind, Array.from({ length: vertexCount }, () => [164, 0, 164]).flat());
    mesh.setVerticesData(VertexBuffer.NormalKind, Array.from({ length: vertexCount }, () => [0, 1, 0]).flat());
    return mesh;
  }

  it("draws COLOR0 plus the bound light's fixed-function term where a non-static seeded light reaches the sector", () => {
    const hourly = tileWithLights([groupLightRecord("Engine.Light", {})]);
    const mesh = withNativeStream(probeMesh());
    const binding = bindingOf(hourly);
    binding.addChunk("chunk-0-0", [mesh], () => hourlyEnvironmentAt(12));
    expect(binding.meshColourGap(mesh)).toBeNull();
    const group = terrainSectorGroup(gatherTerrainGroupLights(hourly.lightActors.lights), { min: [16384, 16384, 0], max: [18432, 18432, 0] },
      light => staticMeshHardwareLightColour(light, 1, rebuildEnvironmentAtHourSix));
    if (group.status !== "resolved") throw new Error(group.reason);
    expect(group.value.lightExports).toEqual([77]);
    const colour0 = binding.colourSource.vertexColourAt(probeSectorIndex, probeSectorVertex);
    if (colour0.status !== "resolved") throw new Error(colour0.reason);
    const [red, green, blue, alpha] = colour0.rgba;
    const expected = terrainFixedFunctionDiffuse([blue, green, red, alpha], fixedFunctionPositionalDiffuseSum(group.value.records, [16400, 16400, 0], [0, 0, 1]));
    const written = Array.from(mesh.getVerticesData(VertexBuffer.ColorKind)!).slice(probeMeshVertex * 4, probeMeshVertex * 4 + 4);
    written.forEach((channel, index) => expect(channel).toBeCloseTo(expected[index]!, 6));
    expect(written.slice(0, 3).some((channel, index) => channel > [red, green, blue][index]! / 255)).toBe(true);
    expect(binding.inspection().groupLights).toEqual({ candidateCount: 1, boundSectorCount: 256, boundLightCount: 256, unresolvedSectors: {} });
  });

  it("names the group reason per sector and draws the mesh unlit when the sun is seeded with unwritten dynamic bounds", () => {
    const sun = { ...groupLightRecord("Engine.NMovableSunLight", { LightEffect: 19, bDynamicLight: false, bLightChanged: true }), exportIndex: 2 };
    const mesh = withNativeStream(probeMesh());
    const binding = bindingOf(tileWithLights([sun]));
    binding.addChunk("chunk-0-0", [mesh], () => hourlyEnvironmentAt(12));
    const reason = "terrain-group-light-sun-dynamic-bounds-unwritten";
    expect(binding.meshColourGap(mesh)).toBe(reason);
    expect(binding.inspection()).toMatchObject({ colouredMeshCount: 0, colouredVertexCount: 0, meshGaps: { [reason]: 1 } });
    expect(binding.inspection().groupLights).toEqual({ candidateCount: 1, boundSectorCount: 0, boundLightCount: 0,
      unresolvedSectors: { [reason]: Array.from({ length: 256 }, (_, sectorIndex) => sectorIndex) } });
  });

  it("names a mesh without its native position and normal stream when a light is bound to its sector", () => {
    const mesh = probeMesh();
    const binding = bindingOf(tileWithLights([groupLightRecord("Engine.Light", {})]));
    binding.addChunk("chunk-0-0", [mesh], () => hourlyEnvironmentAt(12));
    expect(binding.meshColourGap(mesh)).toBe(`terrain-mesh-vertex-stream-absent:${mesh.name}`);
  });
});
