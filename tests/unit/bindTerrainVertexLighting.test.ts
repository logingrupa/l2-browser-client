import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { bindTerrainVertexLighting, type TerrainGroupLightInspection } from "../../src/scene/world/lighting/bindTerrainVertexLighting";
import { terrainSectorBoundaryColourSplitReason } from "../../src/scene/world/lighting/terrainMeshDiffuse";
import { decodeTileLighting } from "../../src/scene/world/lighting/decodeTileLighting";
import type { HourlyLightingInputs } from "../../src/scene/world/lighting/decodeHourlyLightingInputs";
import type { NativePlane } from "../../src/environment/model/nativePlane";
import type { RebuildFieldResult } from "../../src/scene/world/lighting/rebuildFieldReaders";
import { rebuildLevelBrightness, type RebuildLightEnvironment } from "../../src/scene/world/lighting/rebuildShadowLights";
import { terrainSampleKeysUnstagedReason } from "../../src/scene/world/lighting/terrainMeshSectorVertices";
import {
  bindTerrainSectorGroups, gatherTerrainGroupLights, terrainGroupLightNotes, terrainGroupLightSource, type TerrainGroupLightNote, type TerrainGroupLightSource,
  type TerrainSectorGroups,
} from "../../src/scene/world/lighting/terrainSectorGroupLights";
import { refreshedTerrainSectorGroup } from "../support/refreshedTerrainSectorGroup";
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
import { terrainSectorCount, terrainSectorVertexCount } from "../../src/environment/model/terrainSectorLayout";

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
const transitionBlend = { oldType: 0, targetType: 3, weight: 0.5, transitionFields: untracedTransitionFields } as const;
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
    binding.update(true, () => hourlyEnvironmentAt(18, transitionBlend));
    expect(binding.inspection()).toMatchObject({ rebuildCount: 2, lastRebuildHour: 12, heldReason: "env-color-transition-unresolved", colourSource: { revision: 2 } });
    expect(Array.from(mesh.getVerticesData(VertexBuffer.ColorKind)!)).toEqual(coloursAtNoon);
  });

  it("reads the environment of a held unlatched binding again only on a dirty frame or a new chunk, and latches on the first frame before any chunk", () => {
    const binding = bindingOf(probeTileInputs());
    let environmentReads = 0;
    const transitionEnvironment = () => {
      environmentReads += 1;
      return hourlyEnvironmentAt(12, transitionBlend);
    };
    binding.addChunk("chunk-0-0", [probeMesh()], transitionEnvironment);
    expect(binding.inspection()).toMatchObject({ rebuildCount: 0, heldReason: "env-color-transition-unresolved", lastRebuildHour: null });
    for (let frame = 0; frame < 3; frame += 1) binding.update(false, transitionEnvironment);
    expect(environmentReads).toBe(1);
    binding.addChunk("chunk-0-1", [probeMesh()], transitionEnvironment);
    expect(environmentReads).toBe(2);
    binding.update(true, () => hourlyEnvironmentAt(12));
    expect(binding.inspection()).toMatchObject({ rebuildCount: 1, heldReason: null, lastRebuildHour: 12 });
    const unchunked = bindingOf(probeTileInputs());
    unchunked.update(false, () => hourlyEnvironmentAt(6));
    expect(unchunked.inspection()).toMatchObject({ rebuildCount: 1, lastRebuildHour: 6 });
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
    const group = refreshedTerrainSectorGroup(gatherTerrainGroupLights(hourly.lightActors.lights), { min: [16384, 16384, 0], max: [18432, 18432, 0] },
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
    expect(binding.inspection().groupLights).toEqual({ candidateCount: 1, boundSectorCount: 256, boundLightCount: 256, unresolvedSectors: {}, notedSectors: {} });
  });

  const everySector = Array.from({ length: terrainSectorCount }, (_, sectorIndex) => sectorIndex);

  it("draws COLOR0 on the white material with alpha 1 where the seeded sun joins no group, and names its unwritten dynamic bounds as a note on every sector", () => {
    const sun = { ...groupLightRecord("Engine.NMovableSunLight", { LightEffect: 19, bDynamicLight: false, bLightChanged: true }), exportIndex: 2 };
    const mesh = withNativeStream(probeMesh());
    const binding = bindingOf(tileWithLights([sun]));
    binding.addChunk("chunk-0-0", [mesh], () => hourlyEnvironmentAt(12));
    expect(binding.meshColourGap(mesh)).toBeNull();
    expect(binding.inspection()).toMatchObject({ colouredMeshCount: 1, meshGaps: {} });
    expect(binding.inspection().groupLights).toEqual({ candidateCount: 1, boundSectorCount: 0, boundLightCount: 0, unresolvedSectors: {},
      notedSectors: { [terrainGroupLightNotes.sunDynamicBoundsUnwritten]: everySector } });
    const colour0 = binding.colourSource.vertexColourAt(probeSectorIndex, probeSectorVertex);
    if (colour0.status !== "resolved") throw new Error(colour0.reason);
    expect(rgbaBytesAt(mesh, probeMeshVertex)).toEqual([...colour0.rgba.slice(0, 3), 255]);
    expect(mesh.getVerticesData(VertexBuffer.ColorKind)![probeMeshVertex * 4 + 3]).toBe(1);
  });

  it("keys the inspection notes by the note names only, so a draw gap reason cannot be reported as a note", () => {
    expectTypeOf<keyof TerrainGroupLightInspection["notedSectors"]>().toEqualTypeOf<TerrainGroupLightNote>();
    expectTypeOf<TerrainGroupLightNote>().toEqualTypeOf<"terrain-group-light-sun-dynamic-bounds-unwritten">();
  });

  it("still draws unlit and names a real group gap per sector next to the sun note", () => {
    const sun = { ...groupLightRecord("Engine.NMovableSunLight", { LightEffect: 19, bDynamicLight: false, bLightChanged: true }), exportIndex: 2 };
    const unstaged = groupLightRecord("Engine.Light", {});
    const mesh = withNativeStream(probeMesh());
    const binding = bindingOf(tileWithLights([sun, { ...unstaged, fields: unstaged.fields.filter(field => field.field !== "bStatic") }]));
    binding.addChunk("chunk-0-0", [mesh], () => hourlyEnvironmentAt(12));
    const reason = "static-mesh-hardware-light-field-missing:bStatic";
    expect(binding.meshColourGap(mesh)).toBe(reason);
    expect(binding.inspection()).toMatchObject({ colouredMeshCount: 0, colouredVertexCount: 0, meshGaps: { [reason]: 1 } });
    expect(mesh.isVerticesDataPresent(VertexBuffer.ColorKind)).toBe(false);
    expect(binding.inspection().groupLights).toMatchObject({ unresolvedSectors: { [reason]: expect.arrayContaining([probeSectorIndex]) },
      notedSectors: { [terrainGroupLightNotes.sunDynamicBoundsUnwritten]: everySector } });
  });

  const colourStreamWrites = (mesh: Mesh) => {
    const updates = vi.spyOn(mesh, "updateVerticesData"), sets = vi.spyOn(mesh, "setVerticesData");
    return () => [...updates.mock.calls, ...sets.mock.calls].filter(([kind]) => kind === VertexBuffer.ColorKind).length;
  };

  it("rewrites no COLOR stream, keeps the revision and reads the light environment once per dirty frame when the hour repeats", () => {
    const hourly = tileWithLights([groupLightRecord("Engine.Light", {}), { ...groupLightRecord("Engine.Light", { Location: { X: 2000, Y: 3000, Z: 0 } }), exportIndex: 78 }]);
    let environmentReads = 0;
    const binding = bindTerrainVertexLighting({ intensityMaps: hourly.terrainIntensityMaps, sectorLighting: hourly.terrainSectorLighting,
      resolveLight: terrainStaticLightResolver(hourly.lightActors, rebuildEnvironmentAtHourSix),
      groupLights: terrainGroupLightSource(hourly.lightActors.lights, rebuildLevelBrightness(hourly.lightActors.levelInfos), () => {
        environmentReads += 1;
        return rebuildEnvironmentAtHourSix;
      }) });
    const mesh = withNativeStream(probeMesh());
    const writes = colourStreamWrites(mesh);
    binding.addChunk("chunk-0-0", [mesh], () => hourlyEnvironmentAt(12));
    expect(binding.inspection().groupLights).toMatchObject({ boundSectorCount: 256, boundLightCount: 512 });
    expect([environmentReads, writes()]).toEqual([1, 1]);
    const coloursAtNoon = Array.from(mesh.getVerticesData(VertexBuffer.ColorKind)!);
    binding.update(true, () => hourlyEnvironmentAt(12));
    expect([environmentReads, writes()]).toEqual([2, 1]);
    expect(binding.inspection()).toMatchObject({ rebuildCount: 2, lastRebuildHour: 12, colourSource: { revision: 1 } });
    binding.update(true, () => hourlyEnvironmentAt(18));
    expect(writes()).toBe(2);
    expect(binding.inspection()).toMatchObject({ rebuildCount: 3, lastRebuildHour: 18, colourSource: { revision: 2 } });
    expect(Array.from(mesh.getVerticesData(VertexBuffer.ColorKind)!)).not.toEqual(coloursAtNoon);
  });

  it("rewrites the COLOR stream and advances the revision when only a group light colour changes", () => {
    const hourly = tileWithLights([groupLightRecord("Engine.Light", { Location: { X: 16500, Y: 16500, Z: 400 } })]);
    const candidates = gatherTerrainGroupLights(hourly.lightActors.lights);
    let lightColour: NativePlane = [0.001, 0.002, 0.003, 1];
    const groupLights: TerrainGroupLightSource = { candidateCount: candidates.length, bindSectors(worldBoxes) {
      const sectorGroups = bindTerrainSectorGroups(candidates, worldBoxes);
      return { groups: sectorGroups.groups, sectorNotes: sectorGroups.sectorNotes, refresh: () => sectorGroups.refresh(() => ({ status: "resolved", value: lightColour })) };
    } };
    const binding = bindTerrainVertexLighting({ intensityMaps: hourly.terrainIntensityMaps, sectorLighting: hourly.terrainSectorLighting,
      resolveLight: terrainStaticLightResolver(hourly.lightActors, rebuildEnvironmentAtHourSix), groupLights });
    const mesh = withNativeStream(probeMesh());
    const writes = colourStreamWrites(mesh);
    binding.addChunk("chunk-0-0", [mesh], () => hourlyEnvironmentAt(12));
    const coloursOfFirstLight = Array.from(mesh.getVerticesData(VertexBuffer.ColorKind)!);
    lightColour = [0.003, 0.001, 0.002, 1];
    binding.update(true, () => hourlyEnvironmentAt(12));
    expect([writes(), binding.colourSource.revision]).toEqual([2, 2]);
    expect(Array.from(mesh.getVerticesData(VertexBuffer.ColorKind)!)).not.toEqual(coloursOfFirstLight);
    binding.update(true, () => hourlyEnvironmentAt(12));
    expect([writes(), binding.colourSource.revision]).toEqual([2, 2]);
  });

  it("checks the mesh group gap again only when a sector group changes its resolution, not when only a light colour changes", () => {
    const hourly = tileWithLights([groupLightRecord("Engine.Light", { Location: { X: 16500, Y: 16500, Z: 400 } })]);
    const candidates = gatherTerrainGroupLights(hourly.lightActors.lights);
    let lightColour: RebuildFieldResult<NativePlane> = { status: "resolved", value: [0.001, 0.002, 0.003, 1] };
    const groupLights: TerrainGroupLightSource = { candidateCount: candidates.length, bindSectors(worldBoxes) {
      const sectorGroups = bindTerrainSectorGroups(candidates, worldBoxes);
      return { groups: sectorGroups.groups, sectorNotes: sectorGroups.sectorNotes, refresh: () => sectorGroups.refresh(() => lightColour) };
    } };
    const binding = bindTerrainVertexLighting({ intensityMaps: hourly.terrainIntensityMaps, sectorLighting: hourly.terrainSectorLighting,
      resolveLight: terrainStaticLightResolver(hourly.lightActors, rebuildEnvironmentAtHourSix), groupLights });
    const mesh = withNativeStream(probeMesh());
    const streamChecks = vi.spyOn(mesh, "isVerticesDataPresent");
    const groupGapChecks = () => streamChecks.mock.calls.filter(([kind]) => kind === VertexBuffer.PositionKind).length;
    binding.addChunk("chunk-0-0", [mesh], () => hourlyEnvironmentAt(12));
    expect([groupGapChecks(), binding.meshColourGap(mesh)]).toEqual([1, null]);
    lightColour = { status: "resolved", value: [0.003, 0.001, 0.002, 1] };
    binding.update(true, () => hourlyEnvironmentAt(12));
    expect([groupGapChecks(), binding.meshColourGap(mesh)]).toEqual([1, null]);
    lightColour = { status: "unresolved", reason: "fixture-light-colour-unresolved" };
    binding.update(true, () => hourlyEnvironmentAt(12));
    expect(binding.meshColourGap(mesh)).toBe("fixture-light-colour-unresolved");
    lightColour = { status: "resolved", value: [0.002, 0.003, 0.001, 1] };
    binding.update(true, () => hourlyEnvironmentAt(12));
    expect(binding.meshColourGap(mesh)).toBeNull();
  });

  it("reads no group light environment and writes no COLOR stream on the repeated dirty frames of an environment transition", () => {
    const hourly = tileWithLights([groupLightRecord("Engine.Light", {})]);
    let environmentReads = 0;
    const binding = bindTerrainVertexLighting({ intensityMaps: hourly.terrainIntensityMaps, sectorLighting: hourly.terrainSectorLighting,
      resolveLight: terrainStaticLightResolver(hourly.lightActors, rebuildEnvironmentAtHourSix),
      groupLights: terrainGroupLightSource(hourly.lightActors.lights, rebuildLevelBrightness(hourly.lightActors.levelInfos), () => {
        environmentReads += 1;
        return rebuildEnvironmentAtHourSix;
      }) });
    const mesh = withNativeStream(probeMesh());
    const writes = colourStreamWrites(mesh);
    binding.addChunk("chunk-0-0", [mesh], () => hourlyEnvironmentAt(12));
    for (const hour of [12.1, 12.2, 12.3]) binding.update(true, () => hourlyEnvironmentAt(hour, transitionBlend));
    expect([environmentReads, writes(), binding.colourSource.revision]).toEqual([1, 1, 1]);
    expect(binding.inspection()).toMatchObject({ rebuildCount: 1, lastRebuildHour: 12, heldReason: "env-color-transition-unresolved" });
  });

  it("gives the same COLOR stream, vertex colours and sector groups after an incremental hour and light change as a fresh bind at the new hour", () => {
    const hourly = tileWithLights([groupLightRecord("Engine.Light", {}), { ...groupLightRecord("Engine.Light", { Location: { X: 2000, Y: 3000, Z: 0 } }), exportIndex: 78 }]);
    const candidates = gatherTerrainGroupLights(hourly.lightActors.lights);
    const noonColours: Readonly<Record<number, NativePlane>> = { 77: [0.004, 0.002, 0.001, 1], 78: [0.001, 0.003, 0.002, 1] };
    const eveningColours: Readonly<Record<number, NativePlane>> = { ...noonColours, 78: [0.002, 0.001, 0.004, 1] };
    const bindWithColours = (initialColours: Readonly<Record<number, NativePlane>>) => {
      const state = { colours: initialColours, groups: [] as TerrainSectorGroups };
      const groupLights: TerrainGroupLightSource = { candidateCount: candidates.length, bindSectors(worldBoxes) {
        const sectorGroups = bindTerrainSectorGroups(candidates, worldBoxes);
        state.groups = sectorGroups.groups;
        return { groups: sectorGroups.groups, sectorNotes: sectorGroups.sectorNotes,
          refresh: () => sectorGroups.refresh(light => ({ status: "resolved", value: state.colours[light.exportIndex]! })) };
      } };
      const binding = bindTerrainVertexLighting({ intensityMaps: hourly.terrainIntensityMaps, sectorLighting: hourly.terrainSectorLighting,
        resolveLight: terrainStaticLightResolver(hourly.lightActors, rebuildEnvironmentAtHourSix), groupLights });
      return { binding, state, mesh: withNativeStream(probeMesh()) };
    };
    const vertexColours = (binding: ReturnType<typeof bindingOf>) => Array.from({ length: terrainSectorCount * terrainSectorVertexCount },
      (_, vertex) => binding.colourSource.vertexColourAt(Math.floor(vertex / terrainSectorVertexCount), vertex % terrainSectorVertexCount));
    const incremental = bindWithColours(noonColours);
    incremental.binding.addChunk("chunk-0-0", [incremental.mesh], () => hourlyEnvironmentAt(12));
    const noonStream = Array.from(incremental.mesh.getVerticesData(VertexBuffer.ColorKind)!), noonGroups = [...incremental.state.groups];
    incremental.state.colours = eveningColours;
    incremental.binding.update(true, () => hourlyEnvironmentAt(18));
    const fresh = bindWithColours(eveningColours);
    fresh.binding.addChunk("chunk-0-0", [fresh.mesh], () => hourlyEnvironmentAt(18));
    const incrementalStream = Array.from(incremental.mesh.getVerticesData(VertexBuffer.ColorKind)!);
    expect(incrementalStream).not.toEqual(noonStream);
    expect(incremental.state.groups).not.toEqual(noonGroups);
    expect(incrementalStream).toEqual(Array.from(fresh.mesh.getVerticesData(VertexBuffer.ColorKind)!));
    expect(vertexColours(incremental.binding)).toEqual(vertexColours(fresh.binding));
    expect(incremental.state.groups).toEqual(fresh.state.groups);
  });

  it("names a mesh without its native position and normal stream when a light is bound to its sector", () => {
    const mesh = probeMesh();
    const binding = bindingOf(tileWithLights([groupLightRecord("Engine.Light", {})]));
    binding.addChunk("chunk-0-0", [mesh], () => hourlyEnvironmentAt(12));
    expect(binding.meshColourGap(mesh)).toBe(`terrain-mesh-vertex-stream-absent:${mesh.name}`);
  });
});
