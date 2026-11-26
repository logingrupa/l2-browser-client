import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { terrainDrawnComposition } from "../../src/environment/model/nativeDrawLightingStates";
import type { LoadedNativeMaterial } from "../../src/materials/ue2/babylon/loadNativeMaterial";
import { FOG_DISABLED, type FogState } from "../../src/materials/ue2/babylon/material";
import { inspectNativeSampler } from "../../src/materials/ue2/babylon/samplerTextures";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import {
  singleTextureSampler, terrainLayerDiffuseIsTransparent, terrainLayerDiffuseTransparencyUnresolvedReason, terrainLayerProgramNotSingleTextureReason,
} from "../../src/materials/ue2/model/terrainLayers";
import { TEXTURE_COMPRESSION_BC_UNAVAILABLE_REASON } from "../../src/materials/ue2/model/textureMipChain";
import { bindTerrainLayerMaterials, terrainLayerUvRowsDifferReason, type TerrainLayerVertexLighting } from "../../src/scene/world/lighting/bindTerrainLayerMaterials";
import {
  terrainLayerQuadsDrawnOnUndecidedUnionReasonPrefix, terrainLayerSamplerBudgetReasonPrefix, terrainLayersUnconvertedReason, terrainQuadLayerBitsInvalidReasonPrefix,
  terrainQuadsWithoutLayerReasonPrefix,
} from "../../src/scene/world/lighting/readTerrainTileLayers";
import { parseNativeTileManifest } from "../../src/scene/world/nativeTileManifest";
import {
  attachTerrainLayerUvRows, loadTerrainQuadLayerBits, parseTerrainLayerUvExtras, parseTerrainMaterialsListing, validateTerrainQuadLayerBits, type TerrainLayerUvRows,
} from "../../src/scene/world/terrainLayerMaterials";
import { alphaTestedHairFinalBlendProgram, programOf, swatchTextureNode, swatchTexturePng, syntheticSwatchProgram, textureImageFor } from "../support/materialProgramFixture";

const tileId = "20_21";
const grid = 256;
const pin = (character: string) => ({ directory: `native-materials/${character.repeat(64)}`, programSha256: character.repeat(64) });
const layerEntry = (index: number, texture: string, alphaMap: string, extra: Record<string, unknown> = {}) => ({
  index, texture, textureProgram: pin("a"), alphaMap, alphaMapProgram: pin("b"), useAlpha: false, rootsPorted: true, gapReasons: [], drawnQuads: 65_025,
  unresolvedQuads: 0, ...extra,
});
const bitsDescriptor = (prefix: string, sha256: string, extra: Record<string, unknown> = {}) =>
  ({ resource: `/l2/native-materials/${prefix}-${sha256}.bin`, sha256, bytes: grid * grid * 2, width: grid, height: grid, ...extra });
const listing = (layers: readonly unknown[], extra: Record<string, unknown> = {}) =>
  ({ kind: "native-tile-terrain-materials", schemaVersion: 2, tileId, layers, quadLayerBits: bitsDescriptor("terrain-quad-layer-bits", "1".repeat(64)),
    unresolvedQuadLayerBits: bitsDescriptor("terrain-unresolved-quad-layer-bits", "2".repeat(64)), quadsWithoutLayer: 0, files: {}, ...extra });
const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("terrain materials listing", () => {
  it("reads drawn layers in increasing order with their texture and alpha map program pins and checks the serialized useAlpha flag", () => {
    const parsed = parseTerrainMaterialsListing(listing([layerEntry(0, "T_texture.Texture.Base", "T_texture.Texture.layer0"),
      layerEntry(6, "T_Dion.DI_C3", "T_20_21.Height.20_21_C", { useAlpha: true })]), tileId);
    expect(parsed.layers.map(layer => [layer.index, layer.textureProgramId, layer.alphaMapProgramId])).toEqual([[0, "a".repeat(64), "b".repeat(64)], [6, "a".repeat(64), "b".repeat(64)]]);
    expect(parsed.layers[1]).not.toHaveProperty("useAlpha");
    expect(() => parseTerrainMaterialsListing(listing([layerEntry(0, "A.B", "C.D", { useAlpha: 1 })]), tileId)).toThrow(/useAlpha and rootsPorted must be booleans/);
  });

  it("refuses layers out of order, another tile, ported roots without programs and unported roots without reasons", () => {
    expect(() => parseTerrainMaterialsListing(listing([layerEntry(2, "A.B", "C.D"), layerEntry(1, "A.B", "C.D")]), tileId)).toThrow(/increasing layer order/);
    expect(() => parseTerrainMaterialsListing(listing([layerEntry(0, "A.B", "C.D")]), "20_20")).toThrow(/names tile "20_21"/);
    expect(() => parseTerrainMaterialsListing(listing([layerEntry(0, "A.B", "C.D", { alphaMapProgram: null })]), tileId)).toThrow(/without both programs/);
    expect(() => parseTerrainMaterialsListing(listing([layerEntry(0, "A.B", "C.D", { rootsPorted: false })]), tileId)).toThrow(/without a gap reason/);
    expect(() => parseTerrainMaterialsListing(listing([]), tileId)).toThrow(/1 to 32 drawn layers/);
  });

  it("refuses schema 1, quad layer bits whose bytes, hash path or grid disagree, a layer with no quads and a negative quads without layer", () => {
    const layers = [layerEntry(0, "A.B", "C.D")];
    expect(() => parseTerrainMaterialsListing(listing(layers, { schemaVersion: 1 }), tileId)).toThrow(/schema 2 listing/);
    expect(() => parseTerrainMaterialsListing(listing(layers, { quadLayerBits: bitsDescriptor("terrain-quad-layer-bits", "1".repeat(64), { bytes: 65_536 }) }), tileId))
      .toThrow(/quadLayerBits must hold exactly/);
    expect(() => parseTerrainMaterialsListing(listing(layers, { quadLayerBits: { ...bitsDescriptor("terrain-quad-layer-bits", "1".repeat(64)), sha256: "3".repeat(64) } }),
      tileId)).toThrow(/hash-addressed uint16 quad grid/);
    expect(() => parseTerrainMaterialsListing(listing(layers, {
      unresolvedQuadLayerBits: bitsDescriptor("terrain-unresolved-quad-layer-bits", "2".repeat(64), { width: 128, bytes: 65_536 }) }), tileId)).toThrow(/same quad grid/);
    expect(() => parseTerrainMaterialsListing(listing([layerEntry(0, "A.B", "C.D", { drawnQuads: 0 })]), tileId)).toThrow(/at least one is above 0/);
    expect(() => parseTerrainMaterialsListing(listing(layers, { quadsWithoutLayer: -1 }), tileId)).toThrow(/quadsWithoutLayer must be a count/);
  });

  it("is a tile manifest resource kind at its hash-addressed native-materials path", () => {
    const sha256 = "e".repeat(64);
    const manifest = parseNativeTileManifest({ kind: "native-tile-runtime", schemaVersion: 1, tileId, sourceMap: `maps/${tileId}.unr`, sourceSha256: "c".repeat(64),
      frame: { terrainInfo: `${tileId}.TerrainInfo0`, location: [0, 0, 0], terrainScale: [1, 1, 1] }, anchor: { playerStart: `${tileId}.PlayerStart0`, location: [0, 0, 0] },
      chunks: [{ chunkId: "chunk-0-0", manifest: `/l2/maps/${"1".repeat(64)}/native-tile-chunk-runtime/manifest.json`, manifestSha256: "1".repeat(64), manifestBytes: 100 }],
      resources: [{ kind: "terrain-materials", manifest: `/l2/native-materials/terrain-materials-${sha256}.json`, manifestSha256: sha256, manifestBytes: 10 }], gaps: [] });
    expect(manifest.resources.map(resource => resource.kind)).toEqual(["terrain-materials"]);
  });

  it("takes the converter TerrainMatrix columns 0 and 1 from the terrain GLB as the U and V rows of each retained layer", () => {
    const matrix = [[0.25, 0, 0, 0], [0, 0.5, 0, 0], [0, 0, 1, 0], [3, 4, 0, 1]];
    const rows = parseTerrainLayerUvExtras({ meshes: [{ extras: { nativeLayers: [{ index: 0, texture: "A.B", alphaMap: "C.D", worldToTextureRowMajor: matrix }] } }] });
    expect(rows).toEqual([{ index: 0, texture: "A.B", alphaMap: "C.D", rowU: [0.25, 0, 0, 3], rowV: [0, 0.5, 0, 4] }]);
    expect(() => parseTerrainLayerUvExtras({ meshes: [{ extras: {} }] })).toThrow(/extras list nativeLayers/);
  });
});

interface QuadPlanes { readonly drawn: Uint16Array; readonly unresolved: Uint16Array }

const planes = (drawnOf: (quad: number) => number, unresolvedOf: (quad: number) => number = () => 0): QuadPlanes =>
  ({ drawn: Uint16Array.from({ length: grid * grid }, (_, quad) => drawnOf(quad)), unresolved: Uint16Array.from({ length: grid * grid }, (_, quad) => unresolvedOf(quad)) });
const quadsWithBit = (words: Uint16Array, layer: number) => words.reduce((count, word) => count + ((word >> layer) & 1), 0);
const wordBytes = (words: Uint16Array) => new Uint8Array(words.buffer.slice(words.byteOffset, words.byteOffset + words.byteLength));
const sha256Of = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function servedListing(layers: readonly ReturnType<typeof layerEntry>[], quadPlanes: QuadPlanes, extra: Record<string, unknown> = {}) {
  const drawnBytes = wordBytes(quadPlanes.drawn), unresolvedBytes = wordBytes(quadPlanes.unresolved);
  const quadLayerBits = bitsDescriptor("terrain-quad-layer-bits", sha256Of(drawnBytes));
  const unresolvedQuadLayerBits = bitsDescriptor("terrain-unresolved-quad-layer-bits", sha256Of(unresolvedBytes));
  const served = new Map([[quadLayerBits.resource, drawnBytes], [unresolvedQuadLayerBits.resource, unresolvedBytes]]);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => served.has(url) ? new Response(served.get(url)!) : new Response("missing", { status: 404 })));
  const counted = layers.map(layer => ({ ...layer, drawnQuads: quadsWithBit(quadPlanes.drawn, layer.index), unresolvedQuads: quadsWithBit(quadPlanes.unresolved, layer.index) }));
  return parseTerrainMaterialsListing(listing(counted, { quadLayerBits, unresolvedQuadLayerBits, ...extra }), tileId);
}

describe("terrain quad layer bits", () => {
  const layers = [layerEntry(0, "A.B", "C.D"), layerEntry(9, "A.B", "C.D")];

  it("loads both hash-verified uint16 planes as little-endian words indexed y * width + x", async () => {
    const quadPlanes = planes(quad => 1 | (quad === 2 * grid + 7 ? 1 << 9 : 0), quad => quad === 5 ? 1 << 9 : 0);
    const bits = await loadTerrainQuadLayerBits(servedListing(layers, quadPlanes), new AbortController().signal);
    expect([bits.width, bits.height, bits.drawn[2 * grid + 7], bits.drawn[0], bits.unresolved[5]]).toEqual([grid, grid, 0x201, 1, 0x200]);
  });

  it("refuses a stray bit, a count that disagrees with the listing, byte-swapped words, a layer both drawn and unresolved and a short resource", async () => {
    const listed = parseTerrainMaterialsListing(listing([layerEntry(0, "A.B", "C.D", { drawnQuads: grid * grid })]), tileId);
    const all = planes(() => 1);
    expect(validateTerrainQuadLayerBits(listed, { width: grid, height: grid, ...all })).toMatchObject({ width: grid });
    expect(() => validateTerrainQuadLayerBits(listed, { width: grid, height: grid, ...planes(quad => quad === 0 ? 3 : 1) })).toThrow(/drawn bits set layer 1 on 1 quads, but the listing does not list it/);
    expect(() => validateTerrainQuadLayerBits(listed, { width: grid, height: grid, ...planes(quad => quad === 0 ? 0 : 1) })).toThrow(/layer 0 on 65535 quads, but the listing counts 65536/);
    expect(() => validateTerrainQuadLayerBits(listed, { width: grid, height: grid, ...planes(() => 0x100) })).toThrow(/drawn bits set layer 0 on 0 quads, but the listing counts 65536/);
    expect(() => validateTerrainQuadLayerBits(listed, { width: grid, height: grid, ...planes(() => 1, quad => quad === 0 ? 1 : 0) })).toThrow(/both drawn and unresolved/);
    const beyondCapacity = parseTerrainMaterialsListing(listing([layerEntry(0, "A.B", "C.D", { drawnQuads: grid * grid }), layerEntry(16, "A.B", "C.D", { drawnQuads: 5 })]), tileId);
    expect(() => validateTerrainQuadLayerBits(beyondCapacity, { width: grid, height: grid, ...all }))
      .toThrow(/lists layer 16, but the uint16 quad layer bits hold layers 0 to 15 only/);
    const served = servedListing(layers, planes(quad => quad === 0 ? 0x201 : 1));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(10))));
    await expect(loadTerrainQuadLayerBits(served, new AbortController().signal)).rejects.toThrow(/hash\/length mismatch/);
  });
});

const grey = (width: number, value: number) => ({ width, height: width, rgba: new Uint8Array(width * width * 4).fill(value) });
const textureImage = textureImageFor(swatchTexturePng());
const textureRootProgram = (root: string, transparency: Partial<Record<"bMasked" | "bAlphaTexture", boolean>> = {}) => {
  const node = swatchTextureNode(root, textureImage);
  return programOf(root, [{ ...node, fields: node.fields.map(entry => entry.field in transparency ? { ...entry, value: transparency[entry.field as keyof typeof transparency]!, provenance: "authored" as const } : entry) }]);
};
const planOf = (program: ReturnType<typeof programOf>) => compileMaterialStagePlan(parseMaterialProgram(JSON.parse(JSON.stringify(program))));

function loaded(materialId: string, program: ReturnType<typeof programOf>, value: number, compressed = false): LoadedNativeMaterial {
  const parsedProgram = parseMaterialProgram(JSON.parse(JSON.stringify(program)));
  const mipChains = compressed ? new Map([[textureImage.sha256, { format: "DXT1" as const, levels: [{ width: 4, height: 4, data: new Uint8Array(8) }] }]]) : new Map();
  return { materialId, program: parsedProgram, plan: compileMaterialStagePlan(parsedProgram), texturePixels: new Map([[textureImage.sha256, grey(4, value)]]), textureMipChains: mipChains };
}

const uvRows = (index: number, texture: string, alphaMap: string, offset = 0): TerrainLayerUvRows =>
  ({ index, texture, alphaMap, rowU: [1 / 256, 0, 0, offset], rowV: [0, 1 / 256, 0, 0] });

function terrainScene(rows: readonly TerrainLayerUvRows[][]) {
  const engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const meshes = rows.map((meshRows, index) => {
    const mesh = new Mesh(`terrain ${index}`, scene);
    attachTerrainLayerUvRows(mesh, meshRows);
    return mesh;
  });
  const programs = new Map<string, LoadedNativeMaterial>([
    ["a".repeat(64), loaded("a".repeat(64), textureRootProgram("T.Base"), 100)],
    ["b".repeat(64), loaded("b".repeat(64), textureRootProgram("T.Alpha"), 128)],
    ["c".repeat(64), loaded("c".repeat(64), syntheticSwatchProgram(textureImage), 50)],
    ["d".repeat(64), loaded("d".repeat(64), textureRootProgram("T.Base"), 100, true)],
    ["e".repeat(64), loaded("e".repeat(64), alphaTestedHairFinalBlendProgram(textureImage), 100)],
  ]);
  return { scene, meshes, loadProgram: vi.fn(async (materialId: string) => programs.get(materialId)!) };
}

const base = layerEntry(0, "T.Base", "T.Alpha");
const blended = layerEntry(1, "T.Base", "T.Alpha", { useAlpha: true });
const unported = layerEntry(2, "T.Base", "T.Missing", { alphaMapProgram: null, rootsPorted: false, gapReasons: ["decode-failed:FormatError:missing"] });
const notSingleTexture = layerEntry(3, "T.Base", "T.Alpha", { textureProgram: pin("c") });
const meshRows = [uvRows(0, "T.Base", "T.Alpha"), uvRows(1, "T.Base", "T.Alpha", 0.5), uvRows(3, "T.Base", "T.Alpha")];
const baseEverywhere = planes(quad => 1 | (quad % 2 === 0 ? 0b1110 : 0), quad => quad % 2 === 1 && quad < 100 ? 0b110 : 0);

interface VertexLightingDouble extends TerrainLayerVertexLighting {
  colourMesh(mesh: AbstractMesh): void;
  advanceRevision(): void;
}

function vertexLightingDouble(unlitReason = "terrain-vertex-colour-unbuilt"): VertexLightingDouble {
  const coloured = new Set<AbstractMesh>();
  let revision = 0;
  return { revision: () => revision, meshColourGap: mesh => coloured.has(mesh) ? null : unlitReason,
    colourMesh: mesh => { coloured.add(mesh); }, advanceRevision: () => { revision += 1; } };
}

function bound(f: ReturnType<typeof terrainScene>, layers: readonly ReturnType<typeof layerEntry>[], quadPlanes: QuadPlanes, vertexLighting = vertexLightingDouble(),
  extra: Record<string, unknown> = {}) {
  const binding = bindTerrainLayerMaterials({ scene: f.scene, load: { listing: servedListing(layers, quadPlanes, extra), gap: null }, observeFog: observeDisabledFog,
    loadProgram: f.loadProgram, vertexLighting });
  releases.push(() => binding.dispose());
  return binding;
}

function observeDisabledFog(listener: (fog: FogState) => void): () => void {
  listener(FOG_DISABLED);
  return () => {};
}

function viewFogSourceDouble(initial: FogState) {
  const listeners = new Set<(fog: FogState) => void>();
  return {
    observeFog(listener: (fog: FogState) => void) { listeners.add(listener); listener(initial); return () => { listeners.delete(listener); }; },
    publish(fog: FogState) { for (const listener of listeners) listener(fog); },
    listenerCount: () => listeners.size,
  };
}

const attributesOf = (mesh: AbstractMesh) => (mesh.material as ShaderMaterial).options.attributes;

describe("terrain layers through the UE2 library", () => {
  it("draws every converted layer through one quad gated material, names the others and counts the quads drawn on the undecided union only for drawn layers", async () => {
    const f = terrainScene([meshRows, meshRows]);
    const binding = bound(f, [base, blended, unported, notSingleTexture], baseEverywhere);
    await binding.addChunk("chunk-0-0", f.meshes);
    expect(f.meshes[0]!.material).toBe(f.meshes[1]!.material);
    expect(binding.inspection()).toMatchObject({ gap: null, drawnLayers: [0, 1], samplerCount: 4, meshCount: 2,
      lighting: { litMeshCount: 0, unlitMeshCount: 2, unlitReasons: { "terrain-vertex-colour-unbuilt": 2 }, composition: terrainDrawnComposition },
      statusCounts: { "library-terrain-layers": 2, "terrain-layer-gap": 0 },
      quadLayerBits: { hosts: [{ byte: "low", maskTexture: 1, channel: "red" }] },
      quadClasses: { drawnBase: grid * grid, undecidedBase: 0, baseAfterUnconvertedLayer: 0, withoutConvertedLayer: 0, drawnOnUndecidedUnion: 50 },
      quadClassReasons: ["terrain-quads-drawn-on-undecided-union:50"],
      layerReasons: [{ index: 1, reasons: [`${terrainLayerQuadsDrawnOnUndecidedUnionReasonPrefix}1:50`] }, { index: 2, reasons: ["decode-failed:FormatError:missing"] },
        { index: 3, reasons: [terrainLayerProgramNotSingleTextureReason] }] });
    expect(binding.inspection().quadLayerBits!.sha256).toBe(sha256Of(wordBytes(baseEverywhere.drawn)));
    expect(binding.inspection().constantIds).toEqual(expect.arrayContaining(["terrain.quad-gate", "terrain.depth", "terrain.pass-store-rounding", "terrain.use-alpha"]));
    expect(f.loadProgram).toHaveBeenCalledTimes(6);
  });

  it("counts an undecided base and a base after an unconverted layer, and refuses to draw quads whose only bits are unconverted", async () => {
    const promoted = terrainScene([meshRows]);
    const promotedBinding = bound(promoted, [{ ...unported, index: 0 }, blended], planes(quad => quad < 10 ? 0b11 : 0b10, quad => quad === 20 ? 0b1 : 0));
    await promotedBinding.addChunk("chunk-0-0", promoted.meshes);
    expect(promotedBinding.inspection()).toMatchObject({ gap: null, drawnLayers: [1],
      quadClasses: { drawnBase: grid * grid - 11, baseAfterUnconvertedLayer: 11, undecidedBase: 0, withoutConvertedLayer: 0 },
      quadClassReasons: ["terrain-quads-base-after-unconverted-layer:11"] });
    expect(promoted.meshes[0]!.material).not.toBeNull();

    const undecided = terrainScene([meshRows]);
    const undecidedBinding = bound(undecided, [base, blended], planes(quad => quad < 4 ? 0b10 : 0b11, quad => quad < 4 ? 0b1 : 0));
    await undecidedBinding.addChunk("chunk-0-0", undecided.meshes);
    expect(undecidedBinding.inspection()).toMatchObject({ gap: null, quadClasses: { undecidedBase: 4, drawnOnUndecidedUnion: 4 },
      quadClassReasons: ["terrain-quads-undecided-base:4", "terrain-quads-drawn-on-undecided-union:4"] });

    const stranded = terrainScene([meshRows]);
    const strandedBinding = bound(stranded, [base, unported], planes(quad => quad < 3 ? 0b100 : 0b1));
    await strandedBinding.addChunk("chunk-0-0", stranded.meshes);
    expect(strandedBinding.inspection()).toMatchObject({ gap: "terrain-quads-without-converted-layer:3", quadClasses: { withoutConvertedLayer: 3 },
      statusCounts: { "terrain-layer-gap": 1 } });
    expect(stranded.meshes[0]!.material).toBeNull();
  });

  it("keeps the neutral material without a converted layer, with invalid bits, with quads without a layer, past the sampler budget or when UV rows differ", async () => {
    const cases: [readonly ReturnType<typeof layerEntry>[], QuadPlanes, Record<string, unknown>, string][] = [
      [[{ ...unported, index: 0 }], planes(() => 1), {}, terrainLayersUnconvertedReason],
      [[base, blended], planes(() => 0b11), { quadsWithoutLayer: 2 }, `${terrainQuadsWithoutLayerReasonPrefix}2`],
    ];
    for (const [layers, quadPlanes, extra, gap] of cases) {
      const f = terrainScene([meshRows]);
      const binding = bound(f, layers, quadPlanes, vertexLightingDouble(), extra);
      await binding.addChunk("chunk-0-0", f.meshes);
      expect(binding.inspection(), gap).toMatchObject({ gap, statusCounts: { "terrain-layer-gap": 1 } });
      expect(f.meshes[0]!.material).toBeNull();
    }

    const invalid = terrainScene([meshRows]);
    const listed = servedListing([base, blended], planes(() => 0b11));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(grid * grid * 2))));
    const invalidBinding = bindTerrainLayerMaterials({ scene: invalid.scene, load: { listing: listed, gap: null }, observeFog: observeDisabledFog,
      loadProgram: invalid.loadProgram, vertexLighting: vertexLightingDouble() });
    releases.push(() => invalidBinding.dispose());
    await invalidBinding.addChunk("chunk-0-0", invalid.meshes);
    expect(invalidBinding.inspection().gap).toMatch(new RegExp(`^${terrainQuadLayerBitsInvalidReasonPrefix}Native resource hash/length mismatch`));

    const budget = terrainScene([meshRows]);
    vi.spyOn(budget.scene.getEngine(), "getCaps").mockReturnValue({ ...budget.scene.getEngine().getCaps(), maxTexturesImageUnits: 3 });
    const budgetBinding = bound(budget, [base, blended], planes(quad => quad < 7 ? 0b1 : 0b11, quad => quad < 7 ? 0b10 : 0));
    await budgetBinding.addChunk("chunk-0-0", budget.meshes);
    expect(budgetBinding.inspection()).toMatchObject({ gap: `${terrainLayerSamplerBudgetReasonPrefix}4`, samplerCount: 4, layerReasons: [] });

    const differing = terrainScene([meshRows, [uvRows(0, "T.Base", "T.Alpha", 0.25), ...meshRows.slice(1)]]);
    const differingBinding = bound(differing, [base, blended], planes(() => 0b11));
    await differingBinding.addChunk("chunk-0-0", differing.meshes);
    expect(differingBinding.inspection()).toMatchObject({ gap: terrainLayerUvRowsDifferReason, statusCounts: { "terrain-layer-gap": 2 } });
  });

  it("samples each diffuse through the native sampler owner and routes its texture gap reasons to the layer", async () => {
    const f = terrainScene([meshRows]);
    const binding = bound(f, [base, layerEntry(1, "T.Base", "T.Alpha", { textureProgram: pin("d") })], planes(() => 0b11));
    await binding.addChunk("chunk-0-0", f.meshes);
    expect(binding.inspection().layerReasons).toEqual([{ index: 1, reasons: [TEXTURE_COMPRESSION_BC_UNAVAILABLE_REASON] }]);
    const diffuse = (f.meshes[0]!.material as ShaderMaterial).getActiveTextures().find(texture => texture.name === "UE2 texture: T.Base")!;
    expect(inspectNativeSampler(diffuse)).toMatchObject({ samplingMode: Texture.TRILINEAR_SAMPLINGMODE, anisotropicFilteringLevel: 1, wrapU: Texture.WRAP_ADDRESSMODE });
  });

  it("gives a coloured mesh the lit material with a COLOR attribute, one material per rows and lighting, and swaps materials when the colour revision changes", async () => {
    const f = terrainScene([meshRows, meshRows]);
    const vertexLighting = vertexLightingDouble("terrain-sector-boundary-colour-split");
    const binding = bound(f, [base, blended], planes(() => 0b11), vertexLighting);
    await binding.addChunk("chunk-0-0", f.meshes);
    expect(attributesOf(f.meshes[0]!)).toEqual(["position", "uv"]);
    vertexLighting.colourMesh(f.meshes[0]!);
    f.scene.onBeforeRenderObservable.notifyObservers(f.scene);
    expect(attributesOf(f.meshes[0]!)).toEqual(["position", "uv"]);
    vertexLighting.advanceRevision();
    f.scene.onBeforeRenderObservable.notifyObservers(f.scene);
    expect(attributesOf(f.meshes[0]!)).toEqual(["position", "uv", "color"]);
    expect(f.meshes[0]!.material).not.toBe(f.meshes[1]!.material);
    expect(binding.inspection().lighting).toEqual({ litMeshCount: 1, unlitMeshCount: 1, unlitReasons: { "terrain-sector-boundary-colour-split": 1 },
      composition: terrainDrawnComposition });
    binding.removeChunk("chunk-0-0");
    expect(binding.inspection().lighting).toMatchObject({ litMeshCount: 0, unlitMeshCount: 0 });
  });

  it("disposes the unlit material once every mesh that used it draws lit and keeps the shared tile textures", async () => {
    const f = terrainScene([meshRows, meshRows]);
    const vertexLighting = vertexLightingDouble();
    const binding = bound(f, [base, blended], planes(() => 0b11), vertexLighting);
    await binding.addChunk("chunk-0-0", f.meshes);
    const unlitMaterial = f.meshes[0]!.material!;
    const sharedTextures = (unlitMaterial as ShaderMaterial).getActiveTextures();
    for (const mesh of f.meshes) vertexLighting.colourMesh(mesh);
    vertexLighting.advanceRevision();
    f.scene.onBeforeRenderObservable.notifyObservers(f.scene);
    expect(f.meshes[0]!.material).toBe(f.meshes[1]!.material);
    expect(f.scene.materials).not.toContain(unlitMaterial);
    expect((f.meshes[0]!.material as ShaderMaterial).getActiveTextures()).toEqual(sharedTextures);
    expect(sharedTextures.every(texture => texture.getInternalTexture() !== null)).toBe(true);
  });

  it("takes the view fog by its observer, binds each change once to its terrain materials, touches no fog on a frame and releases the observer on dispose", async () => {
    const f = terrainScene([meshRows]);
    const viewFog = viewFogSourceDouble({ enabled: true, source: "camera-zone", colour: [0.5, 0.25, 0.125], startSourceUnits: 100, endSourceUnits: 2000 });
    const binding = bindTerrainLayerMaterials({ scene: f.scene, load: { listing: servedListing([base, blended], planes(() => 0b11)), gap: null },
      observeFog: listener => viewFog.observeFog(listener), loadProgram: f.loadProgram, vertexLighting: vertexLightingDouble() });
    releases.push(() => binding.dispose());
    await binding.addChunk("chunk-0-0", f.meshes);
    const setColour = vi.spyOn(f.meshes[0]!.material as ShaderMaterial, "setColor4");
    f.scene.onBeforeRenderObservable.notifyObservers(f.scene);
    f.scene.onBeforeRenderObservable.notifyObservers(f.scene);
    expect(setColour).not.toHaveBeenCalled();
    viewFog.publish(FOG_DISABLED);
    f.scene.onBeforeRenderObservable.notifyObservers(f.scene);
    expect(setColour).toHaveBeenCalledTimes(2);
    expect(viewFog.listenerCount()).toBe(1);
    binding.dispose();
    expect(viewFog.listenerCount()).toBe(0);
  });

  it("accepts a plain texture root as a single texture", () => {
    expect(singleTextureSampler(planOf(textureRootProgram("T.Base")))?.textureNode).toBe("T.Base");
  });

  it("takes diffuse transparency only from a Texture blend: bMasked and bAlphaTexture are transparent, an opaque texture is not, a FinalBlend is unresolved", () => {
    const transparencyOf = (program: ReturnType<typeof programOf>) => {
      const plan = planOf(program);
      if (plan.status !== "compiled" || singleTextureSampler(plan) === null) throw new Error(`${plan.root} is not a compiled single texture.`);
      return terrainLayerDiffuseIsTransparent(plan);
    };
    expect([transparencyOf(textureRootProgram("T.Masked", { bMasked: true })), transparencyOf(textureRootProgram("T.Alpha", { bAlphaTexture: true })),
      transparencyOf(textureRootProgram("T.Base")), transparencyOf(alphaTestedHairFinalBlendProgram(textureImage))]).toEqual([true, true, false, null]);
  });

  it("keeps a layer whose diffuse is a FinalBlend single texture out of the chain with a named reason", async () => {
    const f = terrainScene([meshRows]);
    const binding = bound(f, [base, layerEntry(1, "T.Base", "T.Alpha", { textureProgram: pin("e") })], planes(quad => quad % 2 === 0 ? 0b11 : 0b1));
    await binding.addChunk("chunk-0-0", f.meshes);
    expect(binding.inspection()).toMatchObject({ gap: null, drawnLayers: [0], layerReasons: [{ index: 1, reasons: [terrainLayerDiffuseTransparencyUnresolvedReason] }] });
  });
});
