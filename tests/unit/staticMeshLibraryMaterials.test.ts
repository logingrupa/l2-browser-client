import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import type { LoadedNativeMaterial } from "../../src/materials/ue2/babylon/loadNativeMaterial";
import { FOG_DISABLED } from "../../src/materials/ue2/babylon/material";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import {
  bindStaticMeshLibraryMaterials, type StaticMeshHourlyLightingFrame, type StaticMeshLibrarySettings,
} from "../../src/scene/world/lighting/bindStaticMeshLibraryMaterials";
import type { StaticMeshMaterialsLoad } from "../../src/scene/world/staticMeshLibraryMaterials";
import { staticMeshPlacementSurfacesFixture } from "../support/staticMeshPlacementFixture";
import { parseNativeTileManifest } from "../../src/scene/world/nativeTileManifest";
import { readNativeSourceReference } from "../../src/scene/world/nativeSourceReference";
import {
  joinStaticMeshSlot, parseStaticMeshMaterialsListing, staticMeshMaterialsResourceAbsentReason, staticMeshSlotMaterialNoneReason,
  staticMeshSlotMaterialUnlistedReason,
} from "../../src/scene/world/staticMeshLibraryMaterials";
import {
  enumValue, field, nodeReference, programOf, reviewedNode, swatchTextureNode, swatchTexturePng, syntheticSwatchProgram, syntheticUnportedProgram, textureImageFor,
  type FixtureProgram,
} from "../support/materialProgramFixture";
import { rebuildEnvironmentAtHourSix } from "../support/lightmapRebuildFixture";
import { stagedHardwareReceiverSphere } from "../support/stagedHardwareReceiverSphere";
import { unstagedHardwareLighting } from "../support/unstagedHardwareLighting";

const tileId = "20_21";
const portedProgramSha256 = "a".repeat(64);
const unportedProgramSha256 = "b".repeat(64);
const unportedReason = "material-class-unported:Engine.VertexColor";

function listing(materials: readonly unknown[], extra: Record<string, unknown> = {}) {
  return { kind: "native-tile-static-mesh-materials", schemaVersion: 1, tileId, materials,
    files: { [`${portedProgramSha256}/program.json`]: { sha256: portedProgramSha256, bytes: 10 } }, ...extra };
}

const portedEntry = { sourceObject: "cruma_tr_t.Cm_o_wall010", program: { directory: `native-materials/${portedProgramSha256}`, programSha256: portedProgramSha256 },
  rootPorted: true, gapReasons: [] };
const unportedEntry = { sourceObject: "Dion_tree_T.swamp_t.a3", program: { directory: `native-materials/${unportedProgramSha256}`,
  programSha256: unportedProgramSha256 }, rootPorted: false, gapReasons: [unportedReason] };
const failedEntry = { sourceObject: "Missing.Material", program: null, rootPorted: false, gapReasons: ["decode-failed:FormatError:material package missing or ambiguous"] };

const slotMaterial = (extras: Record<string, unknown> | undefined) => ({ metadata: extras === undefined ? null : { gltf: { extras } } }) as unknown as Material;

describe("static mesh slot to library program join", () => {
  const parsed = parseStaticMeshMaterialsListing(listing([portedEntry, unportedEntry, failedEntry]), tileId);

  it("joins a slot material object to its program pin, case-insensitively like the native names", () => {
    expect(joinStaticMeshSlot(parsed, "CRUMA_TR_T.cm_o_wall010"))
      .toEqual({ kind: "program", sourceObject: portedEntry.sourceObject, programMaterialId: portedProgramSha256 });
  });

  it("returns the program gap reasons for an unported root or a failed program, and a named reason for a slot without a listed material", () => {
    expect(joinStaticMeshSlot(parsed, unportedEntry.sourceObject)).toEqual({ kind: "gap", sourceObject: unportedEntry.sourceObject, reasons: [unportedReason] });
    expect(joinStaticMeshSlot(parsed, failedEntry.sourceObject)).toEqual({ kind: "gap", sourceObject: failedEntry.sourceObject, reasons: failedEntry.gapReasons });
    expect(joinStaticMeshSlot(parsed, null)).toEqual({ kind: "gap", sourceObject: null, reasons: [staticMeshSlotMaterialNoneReason] });
    expect(joinStaticMeshSlot(parsed, "Other.Material")).toEqual({ kind: "gap", sourceObject: "Other.Material", reasons: [staticMeshSlotMaterialUnlistedReason] });
  });

  it("reads the slot material object from the glTF material extras the static mesh converter writes", () => {
    expect(readNativeSourceReference(slotMaterial({ nativeSourceReference: portedEntry.sourceObject, nativeSectionIndex: 0 }))).toBe(portedEntry.sourceObject);
    expect(readNativeSourceReference(slotMaterial({ nativeSourceReference: null, unboundSourceMaterial: "None" }))).toBeNull();
    expect(readNativeSourceReference(slotMaterial(undefined))).toBeNull();
    expect(readNativeSourceReference(null)).toBeNull();
  });
});

describe("static mesh materials listing parser", () => {
  it("refuses an unknown field, another tile, a repeated material, a program that is no pin and an unported root without a reason", () => {
    expect(() => parseStaticMeshMaterialsListing(listing([portedEntry], { extraField: true }), tileId)).toThrow(/holding exactly kind, schemaVersion/);
    expect(() => parseStaticMeshMaterialsListing(listing([portedEntry]), "20_20")).toThrow(/names tile "20_21"/);
    expect(() => parseStaticMeshMaterialsListing(listing([portedEntry, { ...portedEntry, sourceObject: portedEntry.sourceObject.toUpperCase() }]), tileId))
      .toThrow(/twice/);
    expect(() => parseStaticMeshMaterialsListing(listing([{ ...portedEntry, program: { directory: "elsewhere", programSha256: portedProgramSha256 } }]), tileId))
      .toThrow(/no native-materials program pin/);
    expect(() => parseStaticMeshMaterialsListing(listing([{ ...portedEntry, extraField: 1 }]), tileId)).toThrow(/materials must hold exactly/);
    expect(() => parseStaticMeshMaterialsListing(listing([{ ...failedEntry, rootPorted: true }]), tileId)).toThrow(/ported root without a program/);
    expect(() => parseStaticMeshMaterialsListing(listing([{ ...failedEntry, gapReasons: [] }]), tileId)).toThrow(/unported root without a gap reason/);
  });

  it("is a tile manifest resource kind at its hash-addressed native-materials path", () => {
    const listingSha256 = "e".repeat(64);
    const resource = { kind: "static-mesh-materials", manifest: `/l2/native-materials/static-mesh-materials-${listingSha256}.json`, manifestSha256: listingSha256,
      manifestBytes: 4096 };
    const manifest = (resources: readonly unknown[]) => ({ kind: "native-tile-runtime", schemaVersion: 1, tileId, sourceMap: `maps/${tileId}.unr`,
      sourceSha256: "c".repeat(64), frame: { terrainInfo: `${tileId}.TerrainInfo0`, location: [0, 0, 0], terrainScale: [1, 1, 1] },
      anchor: { playerStart: `${tileId}.PlayerStart0`, location: [0, 0, 0] },
      chunks: [{ chunkId: "chunk-0-0", manifest: `/l2/maps/${"1".repeat(64)}/native-tile-chunk-runtime/manifest.json`, manifestSha256: "1".repeat(64),
        manifestBytes: 100 }], resources, gaps: [] });
    expect(parseNativeTileManifest(manifest([resource])).resources.map(entry => entry.kind)).toEqual(["static-mesh-materials"]);
    expect(() => parseNativeTileManifest(manifest([{ ...resource, manifest: `/l2/native-materials/${listingSha256}/listing.json` }])))
      .toThrow(/static-mesh-materials resource must be \/l2\/native-materials\/static-mesh-materials-<sha256>\.json/);
    expect(() => parseNativeTileManifest(manifest([resource, resource]))).toThrow(/lists more than one static-mesh-materials resource/);
  });
});

const swatchImage = textureImageFor(swatchTexturePng());
const diagnosticProgramSha256 = "c".repeat(64);
const diagnosticEntry = { sourceObject: "Giran_T.Deep.Oscillator", program: { directory: `native-materials/${diagnosticProgramSha256}`,
  programSha256: diagnosticProgramSha256 }, rootPorted: true, gapReasons: [] };
const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); });

function loadedProgram(materialId: string, program: FixtureProgram): LoadedNativeMaterial {
  const parsedProgram = parseMaterialProgram(JSON.parse(JSON.stringify(program)));
  return { materialId, program: parsedProgram, plan: compileMaterialStagePlan(parsedProgram),
    texturePixels: new Map([[swatchImage.sha256, { width: 4, height: 4, rgba: new Uint8Array(64).fill(255) }]]), textureMipChains: new Map() };
}

function slotMeshes(sourceObjects: readonly (string | null)[]) {
  const engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const meshes = sourceObjects.map((sourceObject, index) => {
    const material = new PBRMaterial(`slot ${index}`, scene);
    material.metadata = { gltf: { extras: { nativeSectionIndex: 0, nativeSourceReference: sourceObject } } };
    const mesh = new Mesh(`static mesh ${index}`, scene);
    mesh.material = material;
    return mesh;
  });
  const loadProgram = vi.fn(async (materialId: string) =>
    loadedProgram(materialId, materialId === portedProgramSha256 ? syntheticSwatchProgram(swatchImage) : syntheticUnportedProgram()));
  return { scene, meshes, loadProgram };
}

const materialUniforms = () => ({ levelSeconds: 0, hour: 12, environmentType: 0, fog: FOG_DISABLED });
const unresolvedHourlyLighting = (): StaticMeshHourlyLightingFrame => ({ status: "unresolved", reason: "env-color-transition-unresolved" });

function librarySettings(f: ReturnType<typeof slotMeshes>, load: StaticMeshMaterialsLoad, fields: Partial<StaticMeshLibrarySettings> = {}): StaticMeshLibrarySettings {
  return { scene: f.scene, load, uniforms: materialUniforms, loadProgram: f.loadProgram,
    lightLists: { status: "unstaged", reason: "hourly-lighting-input-unstaged:SMLL.actorExportIndex" },
    actorAmbients: { status: "unstaged", reason: "hourly-lighting-input-unstaged:SMAZ.actorExportIndex" },
    ordinaryLightRecords: { lightsByExportIndex: new Map(), levelInfos: [] }, hourlyLighting: unresolvedHourlyLighting, sceneCull: () => null, sceneEye: () => null,
    hardwareReceivers: { status: "unstaged", reason: "hourly-lighting-input-unstaged:SMHR.leafLightStart" }, hardwareLighting: unstagedHardwareLighting(),
    loadVertexStreams: () => Promise.reject(new Error("no vertex streams in this test")), ...fields };
}

const bareShaderProgram = (twoSided: boolean, treatAsTwoSided: boolean) => programOf("Synthetic.Shader", [reviewedNode("Synthetic.Shader", "Engine.Shader", [
  field("Diffuse", nodeReference("Synthetic.Texture")), field("OutputBlending", enumValue(0, "OB_Normal")), field("TwoSided", twoSided),
  field("TreatAsTwoSided", treatAsTwoSided)]), swatchTextureNode("Synthetic.Texture", swatchImage)]);

const onePlacementPerMesh =(meshes: readonly Mesh[]) => meshes.map((mesh, index) => staticMeshPlacementSurfacesFixture(`20_21.StaticMeshActor${index}`, index + 1, [mesh]));

describe("static mesh slots through the UE2 material library", () => {
  const parsed = parseStaticMeshMaterialsListing(listing([portedEntry, unportedEntry, diagnosticEntry]), tileId);

  it("draws a ported slot through one shared library material and keeps the texture material of every other slot with its reasons", async () => {
    const f = slotMeshes([portedEntry.sourceObject, portedEntry.sourceObject.toUpperCase(), unportedEntry.sourceObject, diagnosticEntry.sourceObject, null]);
    const textureMaterials = f.meshes.map(mesh => mesh.material);
    const binding = bindStaticMeshLibraryMaterials(librarySettings(f, { listing: parsed, gap: null }));
    await binding.addChunk("chunk-0-0", onePlacementPerMesh(f.meshes));
    expect(f.meshes[0]!.material).toBe(f.meshes[1]!.material);
    expect(f.meshes[0]!.material?.name).toBe("UE2 material: SyntheticSwatch.SwatchFinalBlend");
    expect(f.meshes.slice(2).map(mesh => mesh.material)).toEqual(textureMaterials.slice(2));
    expect(f.loadProgram.mock.calls.map(([materialId]) => materialId).sort()).toEqual([portedProgramSha256, diagnosticProgramSha256]);
    const inspection = binding.inspection();
    expect(inspection).toMatchObject({ gap: null, meshCount: 5, statusCounts: { "library-compiled": 2, "library-diagnostic": 1, "program-gap": 2 },
      lighting: { litPlacements: 0, unlitPlacementReasons: { "hourly-lighting-input-unstaged:SMAZ.actorExportIndex": 5 },
        rebuildTrigger: { status: "unresolved", reason: "static-mesh-hourly-rebuild-trigger-unresolved" } } });
    expect(inspection.slots).toEqual([
      { sourceObject: null, status: "program-gap", programMaterialId: null, reasons: [staticMeshSlotMaterialNoneReason], meshes: 1 },
      { sourceObject: portedEntry.sourceObject, status: "library-compiled", programMaterialId: portedProgramSha256, reasons: [], meshes: 2 },
      { sourceObject: unportedEntry.sourceObject, status: "program-gap", programMaterialId: null, reasons: [unportedReason], meshes: 1 },
      { sourceObject: diagnosticEntry.sourceObject, status: "library-diagnostic", programMaterialId: diagnosticProgramSha256,
        reasons: ["material-class-unported:Engine.GlowModifier"], meshes: 1 },
    ]);
    binding.dispose();
  });

  it("names no reason on a compiled slot whose bare Shader root authors TreatAsTwoSided and draws it culled on the traced pass value 0 (RM-37)", async () => {
    const f = slotMeshes([portedEntry.sourceObject]);
    const binding = bindStaticMeshLibraryMaterials(librarySettings(f, { listing: parsed, gap: null },
      { loadProgram: vi.fn(async (materialId: string) => loadedProgram(materialId, bareShaderProgram(true, true))) }));
    await binding.addChunk("chunk-0-0", onePlacementPerMesh(f.meshes));
    expect(binding.inspection().slots).toEqual([{ sourceObject: portedEntry.sourceObject, status: "library-compiled", programMaterialId: portedProgramSha256,
      reasons: [], meshes: 1 }]);
    expect(f.meshes[0]!.material?.backFaceCulling).toBe(true);
    expect(binding.inspection().sectionCullReasons).toEqual({});
    binding.dispose();
  });

  it("draws every later section of a placement without culling once a TwoSided pass drew, and starts the next placement from its own winding (RM-37)", async () => {
    const twoSidedSha256 = "d".repeat(64), treatedSha256 = "e".repeat(64);
    const entryOf = (sourceObject: string, programSha256: string) => ({ sourceObject, program: { directory: `native-materials/${programSha256}`, programSha256 },
      rootPorted: true, gapReasons: [] });
    const twoSidedEntry = entryOf("Fixture_T.TwoSidedLeaf", twoSidedSha256), treatedEntry = entryOf("Fixture_T.TreatedLeaf", treatedSha256);
    const f = slotMeshes([twoSidedEntry.sourceObject, treatedEntry.sourceObject, treatedEntry.sourceObject, twoSidedEntry.sourceObject, treatedEntry.sourceObject]);
    const primitives = [0, 1, 0, 1, 0];
    f.meshes.forEach((mesh, index) => { mesh._internalMetadata = { gltf: { pointers: [`/meshes/0/primitives/${primitives[index]}`] } }; });
    const binding = bindStaticMeshLibraryMaterials(librarySettings(f, { listing: parseStaticMeshMaterialsListing(listing([twoSidedEntry, treatedEntry]), tileId), gap: null },
      { loadProgram: vi.fn(async (materialId: string) => loadedProgram(materialId, bareShaderProgram(materialId === twoSidedSha256, materialId === treatedSha256))) }));
    const [twoSidedFirst, treatedAfterTwoSided, treatedFirst, twoSidedAfterTreated, treatedAlone] = f.meshes;
    await binding.addChunk("chunk-0-0", [staticMeshPlacementSurfacesFixture("20_21.StaticMeshActor1", 1, [treatedAfterTwoSided!, twoSidedFirst!]),
      staticMeshPlacementSurfacesFixture("20_21.StaticMeshActor2", 2, [treatedFirst!, twoSidedAfterTreated!]),
      staticMeshPlacementSurfacesFixture("20_21.StaticMeshActor3", 3, [treatedAlone!])]);
    expect(f.meshes.map(mesh => mesh.material?.backFaceCulling)).toEqual([false, false, true, false, true]);
    expect(treatedAfterTwoSided!.material).not.toBe(treatedAlone!.material);
    expect(treatedFirst!.material).toBe(treatedAlone!.material);
    expect(binding.inspection().sectionCullReasons).toEqual({});
    binding.dispose();
  });

  it("swaps the section after a sorting TwoSided section between its no-culling and culled variants as the eye crosses the RM-38 sorted distance", async () => {
    const sortingSha256 = "d".repeat(64), opaqueSha256 = "e".repeat(64);
    const entryOf = (sourceObject: string, programSha256: string) => ({ sourceObject, program: { directory: `native-materials/${programSha256}`, programSha256 },
      rootPorted: true, gapReasons: [] });
    const sortingEntry = entryOf("Fixture_T.TranslucentLeaf", sortingSha256), opaqueEntry = entryOf("Fixture_T.Bark", opaqueSha256);
    const sortingProgram = programOf("Synthetic.Shader", [reviewedNode("Synthetic.Shader", "Engine.Shader", [field("Diffuse", nodeReference("Synthetic.Texture")),
      field("OutputBlending", enumValue(3, "OB_Translucent")), field("TwoSided", true)]), swatchTextureNode("Synthetic.Texture", swatchImage)]);
    const f = slotMeshes([sortingEntry.sourceObject, opaqueEntry.sourceObject]);
    f.meshes.forEach((mesh, index) => { mesh._internalMetadata = { gltf: { pointers: [`/meshes/0/primitives/${index}`] } }; });
    const eye = { current: [0, 0, 9000] as [number, number, number] };
    const binding = bindStaticMeshLibraryMaterials(librarySettings(f, { listing: parseStaticMeshMaterialsListing(listing([sortingEntry, opaqueEntry]), tileId), gap: null },
      { loadProgram: vi.fn(async (materialId: string) => loadedProgram(materialId, materialId === sortingSha256 ? sortingProgram : bareShaderProgram(false, false))),
        hardwareReceivers: stagedHardwareReceiverSphere(1, [0, 0, 0], 100), sceneEye: () => eye.current }));
    await binding.addChunk("chunk-0-0", [staticMeshPlacementSurfacesFixture("20_21.StaticMeshActor1", 1, f.meshes)]);
    const [, opaque] = f.meshes;
    const farMaterial = opaque!.material;
    const sortedState = () => [binding.inspection().placementCulls[0]!.withinSortedDistance, opaque!.material?.backFaceCulling];
    expect(sortedState()).toEqual([false, false]);
    f.scene.onBeforeRenderObservable.notifyObservers(f.scene);
    expect(sortedState()).toEqual([false, false]);
    eye.current = [0, 0, 8191];
    f.scene.onBeforeRenderObservable.notifyObservers(f.scene);
    expect(sortedState()).toEqual([true, true]);
    eye.current = [0, 0, 8192];
    f.scene.onBeforeRenderObservable.notifyObservers(f.scene);
    expect(sortedState()).toEqual([false, false]);
    expect(opaque!.material).toBe(farMaterial);
    expect(binding.inspection().sectionCullReasons).toEqual({});
    binding.dispose();
  });

  it("joins a returning chunk from the remembered slot material and loads no program twice", async () => {
    const f = slotMeshes([portedEntry.sourceObject]);
    const binding = bindStaticMeshLibraryMaterials(librarySettings(f, { listing: parsed, gap: null }));
    await binding.addChunk("chunk-0-0", onePlacementPerMesh(f.meshes));
    binding.removeChunk("chunk-0-0");
    expect(binding.inspection().meshCount).toBe(0);
    await binding.addChunk("chunk-0-0", onePlacementPerMesh(f.meshes));
    expect(binding.inspection().statusCounts["library-compiled"]).toBe(1);
    expect(f.loadProgram).toHaveBeenCalledTimes(1);
    binding.dispose();
  });

  it("keeps every texture material and names the listing gap when the tile pins no static mesh materials", async () => {
    const f = slotMeshes([portedEntry.sourceObject, null]);
    const textureMaterials = f.meshes.map(mesh => mesh.material);
    const binding = bindStaticMeshLibraryMaterials(librarySettings(f, { listing: null, gap: staticMeshMaterialsResourceAbsentReason }));
    await binding.addChunk("chunk-0-0", onePlacementPerMesh(f.meshes));
    expect(f.meshes.map(mesh => mesh.material)).toEqual(textureMaterials);
    expect(binding.inspection()).toMatchObject({ gap: staticMeshMaterialsResourceAbsentReason, meshCount: 2,
      statusCounts: { "library-compiled": 0, "library-diagnostic": 0, "program-gap": 2 } });
    expect(f.loadProgram).not.toHaveBeenCalled();
    binding.dispose();
  });

  it("updates the bound library materials every frame and leaves no observer after dispose", async () => {
    const f = slotMeshes([portedEntry.sourceObject]);
    const observersBefore = f.scene.onBeforeRenderObservable.observers.length;
    const uniforms = vi.fn(materialUniforms);
    const binding = bindStaticMeshLibraryMaterials(librarySettings(f, { listing: parsed, gap: null }, { uniforms }));
    await binding.addChunk("chunk-0-0", onePlacementPerMesh(f.meshes));
    f.scene.onBeforeRenderObservable.notifyObservers(f.scene);
    expect(uniforms).toHaveBeenCalled();
    binding.dispose();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(f.scene.onBeforeRenderObservable.observers.length).toBe(observersBefore);
  });

  it("loads chunk slots concurrently while keeping slot and placement binding order unchanged", async () => {
    const firstSha = "1".repeat(64), secondSha = "2".repeat(64);
    const entryOf = (sourceObject: string, programSha256: string) => ({ sourceObject, program: { directory: `native-materials/${programSha256}`, programSha256 },
      rootPorted: true, gapReasons: [] });
    const firstEntry = entryOf("Fixture_T.First", firstSha), secondEntry = entryOf("Fixture_T.Second", secondSha);
    const f = slotMeshes([firstEntry.sourceObject, secondEntry.sourceObject]);
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
    const started: string[] = [];
    const loadProgram = vi.fn(async (materialId: string) => {
      started.push(materialId);
      if (materialId === firstSha) await firstGate;
      if (materialId === secondSha) releaseFirst();
      return loadedProgram(materialId, bareShaderProgram(materialId === firstSha, false));
    });
    const binding = bindStaticMeshLibraryMaterials(librarySettings(f, { listing: parseStaticMeshMaterialsListing(listing([firstEntry, secondEntry]), tileId), gap: null },
      { loadProgram }));
    await binding.addChunk("chunk-0-0", onePlacementPerMesh(f.meshes));
    expect(started).toEqual([firstSha, secondSha]);
    expect(binding.inspection().placementCulls.map(entry => entry.sourceActor)).toEqual(["20_21.StaticMeshActor0", "20_21.StaticMeshActor1"]);
    expect(f.meshes.map(mesh => mesh.material?.backFaceCulling)).toEqual([false, true]);
    binding.dispose();
  });

  it("reports the first failing slot or placement in input order when concurrent loads reject and leaves mesh materials untouched", async () => {
    const firstSha = "1".repeat(64), secondSha = "2".repeat(64);
    const entryOf = (sourceObject: string, programSha256: string) => ({ sourceObject, program: { directory: `native-materials/${programSha256}`, programSha256 },
      rootPorted: true, gapReasons: [] });
    const firstEntry = entryOf("Fixture_T.First", firstSha), secondEntry = entryOf("Fixture_T.Second", secondSha);
    const f = slotMeshes([firstEntry.sourceObject, secondEntry.sourceObject]);
    const originalMaterials = f.meshes.map(mesh => mesh.material);
    let releaseFirstFailure!: () => void;
    const firstFailureGate = new Promise<void>(resolve => { releaseFirstFailure = resolve; });
    const failingBinding = bindStaticMeshLibraryMaterials(librarySettings(f, { listing: parseStaticMeshMaterialsListing(listing([firstEntry, secondEntry]), tileId), gap: null }, {
      loadProgram: vi.fn(async (materialId: string) => {
        if (materialId === firstSha) { await firstFailureGate; throw new Error("slot-0-failure"); }
        queueMicrotask(() => { releaseFirstFailure(); });
        throw new Error("slot-1-failure");
      }),
    }));
    await expect(failingBinding.addChunk("chunk-0-0", onePlacementPerMesh(f.meshes))).rejects.toThrow("slot-0-failure");
    expect(f.meshes.map(mesh => mesh.material)).toEqual(originalMaterials);
    expect(failingBinding.inspection().meshCount).toBe(0);
    failingBinding.dispose();

    const fStreams = slotMeshes([firstEntry.sourceObject, secondEntry.sourceObject]);
    const originalStreamMaterials = fStreams.meshes.map(mesh => mesh.material);
    let releaseStreamZero!: () => void;
    const streamZeroGate = new Promise<void>(resolve => { releaseStreamZero = resolve; });
    const streamPin = (sha256: string) => ({ status: "pinned" as const, resource: `/l2/static-mesh-vertex-streams/${sha256}/vertex-streams.json`, sha256, bytes: 128 });
    const ambientMap = new Map([
      [1, { status: "resolved" as const, value: { runtimeSunAffect: false, renderDataAmbient: [10, 20, 30, 255] as const } }],
      [2, { status: "resolved" as const, value: { runtimeSunAffect: false, renderDataAmbient: [40, 50, 60, 255] as const } }],
    ]);
    const resolvedFrame: StaticMeshHourlyLightingFrame = {
      status: "resolved", ambient: [1, 2, 3, 255],
      sun: { hour: 12, lightDirection: { x: 0, y: 0, z: 1 }, staticSunPlane: [0, 0, 1, 0] },
      lightEnvironment: { ...rebuildEnvironmentAtHourSix, hour: 12 },
    };
    const streamBinding = bindStaticMeshLibraryMaterials(librarySettings(fStreams, { listing: parseStaticMeshMaterialsListing(listing([firstEntry, secondEntry]), tileId), gap: null }, {
      loadProgram: vi.fn(async (materialId: string) => loadedProgram(materialId, bareShaderProgram(false, false))),
      lightLists: { status: "staged", value: new Map() },
      actorAmbients: { status: "staged", value: ambientMap },
      hourlyLighting: () => resolvedFrame,
      loadVertexStreams: vi.fn(async (_resource: string, sha256: string) => {
        if (sha256 === firstSha) { await streamZeroGate; throw new Error("placement-0-stream-failure"); }
        queueMicrotask(() => { releaseStreamZero(); });
        throw new Error("placement-1-stream-failure");
      }),
    }));
    await expect(streamBinding.addChunk("chunk-0-0", [
      staticMeshPlacementSurfacesFixture("20_21.StaticMeshActor1", 1, [fStreams.meshes[0]!], { vertexStreams: streamPin(firstSha) }),
      staticMeshPlacementSurfacesFixture("20_21.StaticMeshActor2", 2, [fStreams.meshes[1]!], { vertexStreams: streamPin(secondSha) }),
    ])).rejects.toThrow("placement-0-stream-failure");
    expect(fStreams.meshes.map(mesh => mesh.material)).toEqual(originalStreamMaterials);
    expect(streamBinding.inspection().meshCount).toBe(0);
    streamBinding.dispose();
  });
});
