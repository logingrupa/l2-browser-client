import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it } from "vitest";
import { bindTerrainVertexLighting, terrainSectorBoundaryColourSplitReason } from "../../src/scene/world/lighting/bindTerrainVertexLighting";
import { decodeTileLighting } from "../../src/scene/world/lighting/decodeTileLighting";
import type { HourlyLightingInputs } from "../../src/scene/world/lighting/decodeHourlyLightingInputs";
import type { RebuildLightEnvironment } from "../../src/scene/world/lighting/rebuildShadowLights";
import { terrainSampleKeysUnstagedReason } from "../../src/scene/world/lighting/terrainMeshSectorVertices";
import { terrainStaticLightResolver } from "../../src/scene/world/lighting/terrainStaticLights";
import {
  hourlyEnvironmentAt, probeColumn, probeRow, probeSectorIndex, probeSectorVertex, terrainIntensityArrays, terrainSectorLightingArrays, type TerrainSectorFixture,
} from "../support/hourlyLightingInputsFixture";
import { fixtureNumber, fixtureNumbers, readHourlyLightingFixtures } from "../support/hourlyLightingFixtures";
import { rebuildEnvironmentAtHourSix } from "../support/lightmapRebuildFixture";
import { readTerrainSector20Fixture } from "../support/terrainSector20Fixture";
import { terrainSector20Payload } from "../support/terrainSector20Payload";
import { tileLightingArrays, tileLightingPayload } from "../support/tileLightingFixture";
import type { TypedPayloadFixtureArray } from "../support/typedPayloadFixture";
import { untracedTransitionFields } from "../../src/environment/model/nativeEnvironmentManager";

const scenes: Scene[] = [];
const absentLight = 999;
const blackOpaque = [0, 0, 0, 255];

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
    resolveLight: terrainStaticLightResolver(hourly.lightActors, rebuildEnvironment) });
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
      litRows: [{ vertex: probeSectorVertex, position: [0, 0, 0], normal: [0, 0, 1], serializedColour: blackOpaque }] }]));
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
