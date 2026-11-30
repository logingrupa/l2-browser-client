import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lightmapStageColourOperation } from "../../src/environment/model/nativeDrawLightingStates";
import { hourlyLightingVariables, staticMeshVisibilityProbeActor } from "../../src/runtime/hourlyLightingVariables";
import type { TileLightingSectionInspection } from "../../src/scene/world/lighting/bindTileLighting";
import { attachTileLighting, type TileLightingRuntimeInspection } from "../../src/scene/world/lighting/attachTileLighting";
import { parseNativeTileManifest } from "../../src/scene/world/nativeTileManifest";
import { readConverterExpectations } from "../support/hourlyLightingInputsFixture";
import { fixtureNumber, fixtureNumbers, readHourlyLightingFixtures } from "../support/hourlyLightingFixtures";
import { provideDayNightTimeOfDay } from "../support/worldTimeOfDayFixture";
import { staticMeshPlacementSurfacesFixture } from "../support/staticMeshPlacementFixture";

vi.mock("../../src/scene/world/lighting/loadTileLighting", async () => {
  const { decodeTileLighting } = await import("../../src/scene/world/lighting/decodeTileLighting");
  const { tileLightingArrays, tileLightingPayload } = await import("../support/tileLightingFixture");
  const { staticMeshLightListArrays, terrainIntensityArrays, terrainSectorLightingArrays } = await import("../support/hourlyLightingInputsFixture");
  const payload = tileLightingPayload([...tileLightingArrays(), ...terrainIntensityArrays(), ...terrainSectorLightingArrays(), ...staticMeshLightListArrays()]);
  const model = decodeTileLighting(payload.assetRecord, payload.payloadBytes);
  return { loadTileLighting: async () => model };
});

const scenes: Scene[] = [];
afterEach(() => {
  for (const scene of scenes.splice(0)) { const engine = scene.getEngine(); scene.dispose(); engine.dispose(); }
});

function lightingTileManifest() {
  const lightingSha256 = "d".repeat(64);
  return parseNativeTileManifest({
    kind: "native-tile-runtime", schemaVersion: 1, tileId: "20_21", sourceMap: "maps/20_21.unr", sourceSha256: "e".repeat(64),
    frame: { terrainInfo: "20_21.TerrainInfo0", location: [0, 0, 0], terrainScale: [1, 1, 1] },
    anchor: { playerStart: "20_21.PlayerStart0", location: [0, 0, 0] },
    chunks: [{ chunkId: "chunk-0-0", manifest: `/l2/maps/${"1".repeat(64)}/native-tile-chunk-runtime/manifest.json`, manifestSha256: "1".repeat(64), manifestBytes: 100 }],
    resources: [{ kind: "lighting", manifest: `/l2/maps/${lightingSha256}/native-tile-lighting/asset.json`, manifestSha256: lightingSha256, manifestBytes: 100 }],
    gaps: [],
  });
}

function keyedTerrainMesh(scene: Scene): Mesh {
  const mesh = new Mesh("TerrainSector136 rectangle", scene);
  Object.assign(new VertexData(), { positions: Array.from({ length: 4 * 3 }, (_, index) => index), indices: [0, 1, 3] }).applyToMesh(mesh);
  mesh.metadata = { gltf: { extras: { nativeSampleGrid: { offset: [133, 128], quads: [1, 1] }, seamSampleKeys: [] } } };
  return mesh;
}

describe("hourly lighting developer variables", () => {
  it("reads the per-surface hourly lighting values of a restaged tile with their sources and statuses", async () => {
    const scene = new Scene(new NullEngine());
    scenes.push(scene);
    const timeOfDay = provideDayNightTimeOfDay(scene);
    const attached = await attachTileLighting(scene, lightingTileManifest(), null, "view-tile", new AbortController().signal);
    const { instance } = readConverterExpectations().staticMesh;
    const probePlacement = staticMeshPlacementSurfacesFixture(staticMeshVisibilityProbeActor, instance.actorExportIndex);
    await attached.addChunk({ chunkId: "chunk-0-0", bspChunk: null, terrainMeshes: [keyedTerrainMesh(scene)],
      staticMeshPlacements: [probePlacement], staticMeshVisibilityPlacements: [probePlacement.placement] });
    const variables = hourlyLightingVariables(() => attached.inspection());
    const byName = (name: string) => {
      const found = variables.find(entry => entry.name === name);
      if (found === undefined) throw new Error(`No variable ${name}.`);
      return { value: found.value(), status: found.status, source: found.source ?? "" };
    };
    for (const entry of variables) expect(entry.source).toMatch(/DB-7 hourly-lighting-composition\.json f0a6eb0f/);
    expect(byName("lighting.terrain.rebuild")).toMatchObject({ value: "1 rebuilds, last at hour 12", status: "native" });
    const noonTerrainRow = readHourlyLightingFixtures().fixtures.find(row => row.surfaceType === "terrain" && row.hour === 12 && row.controlWord === "0x7f")!;
    expect(byName("lighting.terrain.probe")).toMatchObject({ status: "native", value: `(134, 129) intensity ${fixtureNumber(noonTerrainRow.input, "truncatedIntensity")}, `
      + `BGRA ${fixtureNumbers(noonTerrainRow.output, "vertexBGRA").join(", ")}` });
    expect(byName("lighting.terrain.staticBase")).toMatchObject({ value: "0 lit vertices in 0 sectors; unresolved {}", status: "native" });
    expect(byName("lighting.terrain.groupLights")).toMatchObject({ value: "0 candidates, 0 lights bound in 0 sectors; unresolved none; notes none", status: "native" });
    const restaged = attached.inspection() as TileLightingRuntimeInspection, probe = restaged.hourly.terrain.probe!;
    const groupLights = restaged.hourly.terrain.groupLights!;
    const groupLightReading = (unresolvedSectors: Readonly<Record<string, readonly number[]>>) => hourlyLightingVariables(() => ({ ...restaged, hourly: { ...restaged.hourly,
      terrain: { ...restaged.hourly.terrain, groupLights: { ...groupLights, candidateCount: 1, unresolvedSectors,
        notedSectors: { "terrain-group-light-sun-dynamic-bounds-unwritten": [0, 1] } } } } })).find(entry => entry.name === "lighting.terrain.groupLights")!;
    const notedOnly = groupLightReading({}), withDrawGap = groupLightReading({ "terrain-group-light-actor-order-unresolved": [1] });
    expect([notedOnly.value(), notedOnly.status]).toEqual(["1 candidates, 0 lights bound in 0 sectors; unresolved none; "
      + "notes terrain-group-light-sun-dynamic-bounds-unwritten in sectors 0 1", "native"]);
    expect([withDrawGap.value(), withDrawGap.status]).toEqual(["1 candidates, 0 lights bound in 0 sectors; unresolved terrain-group-light-actor-order-unresolved in sectors 1; "
      + "notes terrain-group-light-sun-dynamic-bounds-unwritten in sectors 0 1", "unverified"]);
    const unresolvedProbeReadings = hourlyLightingVariables(() => ({ ...restaged, hourly: { ...restaged.hourly,
      terrain: { ...restaged.hourly.terrain, probe: { ...probe, unresolvedReason: "terrain-static-light-record-absent:999" } } } }));
    const unresolvedProbe = unresolvedProbeReadings.find(entry => entry.name === "lighting.terrain.probe")!;
    expect([unresolvedProbe.value(), unresolvedProbe.status]).toEqual([`(134, 129) intensity ${probe.intensity}, BGRA ${probe.bgra.join(", ")} `
      + "(terrain-static-light-record-absent:999)", "unverified"]);
    expect(byName("lighting.terrain.colourSource")).toMatchObject({ value: "revision 1, 73984/73984 sector vertices", status: "native" });
    expect(byName("lighting.terrain.drawn")).toMatchObject({ status: "unverified", value: "MODULATE2X per layer pass, 0 lit, 0 unlit (none); measured-fixed-function "
      + "(terrain-sector-visible-rebuild-order-unmodelled)" });
    expect(byName("lighting.terrain.refreshThreshold")).toMatchObject({ value: "terrain-refresh-threshold-unresolved", status: "unverified" });
    expect(byName("lighting.bsp.slots")).toMatchObject({ value: "0: 4 of 8 | 1: 0 of 1 (every node counts as submitted: no visibility frame)", status: "unverified" });
    expect(byName("lighting.bsp.sunAffect")).toMatchObject({ status: "unverified",
      value: "0 of 0 lightmapped sections sun-affected this frame; others use slot 0 (every node counts as submitted: no visibility frame)" });
    const nodeSetReadings = (["every-node-culling-off", "visibility-walk"] as const).map(sunAffectNodeSet => {
      const readings = hourlyLightingVariables(() => ({ ...(attached.inspection() as TileLightingRuntimeInspection), sunAffectNodeSet }));
      return ["lighting.bsp.sunAffect", "lighting.bsp.slots"].map(name => readings.find(entry => entry.name === name)!.value().replace(/^.*\(/, "("));
    });
    expect(nodeSetReadings).toEqual([["(every node counts as submitted: culling off)", "(every node counts as submitted: culling off)"],
      ["(submitted nodes from the visibility walk)", "(submitted nodes from the visibility walk)"]]);
    expect(byName("lighting.bsp.textureSources")).toMatchObject({ value: "0: compressed child | 1: compressed child", status: "native" });
    const sourceReadings = hourlyLightingVariables(() => ({ ...(attached.inspection() as TileLightingRuntimeInspection), textureSources: [
      { texture: 0, source: "rebuild-not-requested" }, { texture: 1, source: "rebuild-pending" },
      { texture: 2, source: "gap", reason: "bsp-rebuild-composition-failed:worker stopped" }] }));
    expect(sourceReadings.find(entry => entry.name === "lighting.bsp.textureSources")!.value())
      .toBe("0: rebuild not requested | 1: rebuild pending | 2: gap bsp-rebuild-composition-failed:worker stopped");
    expect(byName("lighting.bsp.upload")).toMatchObject({ status: "unverified",
      value: "compressed child rgba8-mip0-cpu-decoded (texture-compression-bc-unavailable); rebuilt composite rgba8-single-mip-rebuilt" });
    const blockCompressedReadings = hourlyLightingVariables(() => ({ ...(attached.inspection() as TileLightingRuntimeInspection),
      lightmapUploads: { compressedChild: { format: "bc1-native-levels", reason: null }, rebuiltComposite: { format: "rgba8-single-mip-rebuilt", reason: null } } }));
    expect(blockCompressedReadings.find(entry => entry.name === "lighting.bsp.upload")!.value())
      .toBe("compressed child bc1-native-levels; rebuilt composite rgba8-single-mip-rebuilt");
    const lightmappedSection = (materialIsColourModifier: boolean, primitive: number): TileLightingSectionInspection => ({ chunkId: "chunk-0-0", primitive,
      lighting: "lightmapped", lightmapTexture: 0, nativeRenderSection: primitive, water: false, materialRoute: null, sunAffect: null, sunNodes: null, nodeSets: [],
      nodeCount: null, sunAffectedNodeCount: null, sectionPolyFlags: null, colourOperation: lightmapStageColourOperation(materialIsColourModifier), page: null,
      pageSource: null, hourPages: [], status: "library-compiled", programMaterialId: null, reasons: [] });
    const operationReadings = hourlyLightingVariables(() => ({ ...(attached.inspection() as TileLightingRuntimeInspection),
      sections: [lightmappedSection(true, 0), lightmappedSection(false, 1), lightmappedSection(false, 2)] }));
    expect(operationReadings.find(entry => entry.name === "lighting.bsp.colourOperation")!.value())
      .toBe("1 MODULATE (ColorModifier), 2 global opcode 5 by static-trace (bsp-global-modulation-static-trace)");
    expect(byName("lighting.staticMesh.ambient")).toMatchObject({ status: "native" });
    expect(byName("lighting.staticMesh.visibility")).toMatchObject({ status: "native",
      value: `1 of 1 placements with hourly masks; ${staticMeshVisibilityProbeActor} vertex 0 mask visibility 0.5 (entries 3 > 4 at 0.5), before the light cache gate` });
    expect(byName("lighting.actor.ambient")).toMatchObject({ status: "native" });
    expect(byName("lighting.device.modulationOperation")).toMatchObject({ status: "unverified",
      value: "terrain opcode 5 measured; BSP lightmap and TFACTOR opcode 5 by static-trace (bsp-global-modulation-static-trace)" });
    expect(variables.map(entry => entry.name).filter(name => name.startsWith("lighting.device."))).toEqual([
      "lighting.device.modulationOperation", "lighting.device.materialSourceBit", "lighting.device.lightList"]);
    expect(byName("lighting.unresolved").value.split(", ")).toHaveLength(16);
    expect(byName("lighting.unresolved").source).toContain("10 DB-7 items");
    expect(byName("lighting.unresolved").source).toContain("the terrain edge-sector neighbour height and sector rebuild order items");
    expect(byName("lighting.staticMesh.colour0").value).toMatch(
      /; composition inferred-d3d9 \(rm10-static-live-branch, rm10-live-device-state, rm10-final-gpu-colour\)$/);
    timeOfDay.dispose();
    attached.dispose();
  });

  it("reads the tile lighting once per task for every value and status, and again in the next task", async () => {
    const readLighting = vi.fn(() => ({ gap: "world-section-absent" }));
    const variables = hourlyLightingVariables(readLighting);
    for (const entry of variables) expect([entry.value(), entry.status]).toEqual(["world-section-absent", "unverified"]);
    expect(readLighting).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    variables[0]!.value();
    expect(readLighting).toHaveBeenCalledTimes(2);
  });
});
