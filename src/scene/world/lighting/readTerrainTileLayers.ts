import type { Scene } from "@babylonjs/core/scene";
import type { LoadedNativeMaterial } from "../../../materials/ue2/babylon/loadNativeMaterial";
import { createSamplerTextures } from "../../../materials/ue2/babylon/samplerTextures";
import { createTerrainLayerTextures, type TerrainLayerCompositePosition, type TerrainLayerTextures } from "../../../materials/ue2/babylon/terrainLayerMaterial";
import type { CompiledMaterialStagePlan } from "../../../materials/ue2/model/stagePlan";
import {
  packTerrainMasks, singleTextureSampler, terrainLayerDiffuseIsTransparent, terrainLayerDiffuseTransparencyUnresolvedReason, terrainLayerProgramNotSingleTextureReason,
  terrainLayerSamplerCount, type TerrainAlphaMap, type TerrainMaskChannelSource,
} from "../../../materials/ue2/model/terrainLayers";
import {
  countTerrainQuadClasses, terrainQuadClassReasons, terrainQuadLayerUnion, terrainQuadsWithoutConvertedLayerReasonPrefix, type TerrainQuadClassCounts,
} from "../../../materials/ue2/model/terrainQuadClasses";
import {
  loadTerrainQuadLayerBits, type TerrainLayerListingEntry, type TerrainMaterialsListing, type TerrainMaterialsLoad, type TerrainQuadLayerBits,
} from "../terrainLayerMaterials";

export interface TerrainLayerReasons {
  readonly index: number;
  readonly reasons: readonly string[];
}

interface TerrainQuadBitsHost extends TerrainMaskChannelSource {
  readonly byte: "low" | "high";
}

export interface TerrainQuadLayerBitsInspection {
  readonly sha256: string;
  readonly unresolvedSha256: string;
  readonly hosts: readonly TerrainQuadBitsHost[];
}

interface TerrainTileComposite {
  readonly chain: readonly TerrainLayerListingEntry[];
  readonly textures: TerrainLayerTextures;
}

export interface TerrainTileLayers {
  readonly gap: string | null;
  readonly drawnLayers: readonly number[];
  readonly layerReasons: readonly TerrainLayerReasons[];
  readonly samplerCount: number;
  readonly quadLayerBits: TerrainQuadLayerBitsInspection | null;
  readonly quadClasses: TerrainQuadClassCounts | null;
  readonly quadClassReasons: readonly string[];
  readonly composite: TerrainTileComposite | null;
}

interface TerrainTileLayerSources {
  readonly scene: Scene;
  readonly listing: TerrainMaterialsListing;
  readonly signal: AbortSignal;
  readonly loadProgram: (materialId: string, signal: AbortSignal) => Promise<LoadedNativeMaterial>;
}

interface ConvertedTerrainLayer {
  readonly entry: TerrainLayerListingEntry;
  readonly texture: LoadedNativeMaterial & { readonly plan: CompiledMaterialStagePlan };
  readonly alphaMap: TerrainAlphaMap;
  readonly diffuseIsTransparent: boolean;
}

export const terrainLayersUnconvertedReason = "terrain-layers-unconverted";
export const terrainLayerSamplerBudgetReasonPrefix = "terrain-layer-sampler-budget:";
export const terrainQuadLayerBitsInvalidReasonPrefix = "terrain-quad-layer-bits-invalid:";
export const terrainQuadsWithoutLayerReasonPrefix = "terrain-quads-without-layer:";
export const terrainLayerQuadsDrawnOnUndecidedUnionReasonPrefix = "terrain-layer-quads-drawn-on-undecided-union:";

function compiledSingleTexture(loaded: LoadedNativeMaterial): (LoadedNativeMaterial & { readonly plan: CompiledMaterialStagePlan }) | null {
  return loaded.plan.status === "compiled" && singleTextureSampler(loaded.plan) !== null ? loaded as LoadedNativeMaterial & { readonly plan: CompiledMaterialStagePlan } : null;
}

function alphaMapInput(loaded: LoadedNativeMaterial): TerrainAlphaMap | null {
  const sampler = singleTextureSampler(loaded.plan);
  if (sampler === null) return null;
  const pixels = loaded.texturePixels.get(sampler.frameImages[0]!.sha256);
  if (pixels === undefined) throw new Error(`Terrain alpha map program ${loaded.materialId} has no loaded texture.`);
  return { pixels, clampU: sampler.clampU, clampV: sampler.clampV };
}

function emptyTileLayers(gap: string, layerReasons: readonly TerrainLayerReasons[], drawnLayers: readonly number[] = []): TerrainTileLayers {
  return { gap, drawnLayers, layerReasons, samplerCount: 0, quadLayerBits: null, quadClasses: null, quadClassReasons: [], composite: null };
}

async function convertLayer(entry: TerrainLayerListingEntry, sources: TerrainTileLayerSources): Promise<ConvertedTerrainLayer | string | null> {
  if (!entry.rootsPorted) return null;
  const texture = compiledSingleTexture(await sources.loadProgram(entry.textureProgramId!, sources.signal));
  const alphaMap = alphaMapInput(await sources.loadProgram(entry.alphaMapProgramId!, sources.signal));
  if (texture === null || alphaMap === null) return terrainLayerProgramNotSingleTextureReason;
  const diffuseIsTransparent = terrainLayerDiffuseIsTransparent(texture.plan);
  return diffuseIsTransparent === null ? terrainLayerDiffuseTransparencyUnresolvedReason : { entry, texture, alphaMap, diffuseIsTransparent };
}

async function loadBits(sources: TerrainTileLayerSources): Promise<TerrainQuadLayerBits | string> {
  try {
    return await loadTerrainQuadLayerBits(sources.listing, sources.signal);
  } catch (error) {
    sources.signal.throwIfAborted();
    return `${terrainQuadLayerBitsInvalidReasonPrefix}${error instanceof Error ? error.message : String(error)}`;
  }
}

function quadBitsHosts(low: TerrainMaskChannelSource, high: TerrainMaskChannelSource | null): TerrainQuadBitsHost[] {
  return [{ byte: "low", ...low }, ...(high === null ? [] : [{ byte: "high" as const, ...high }])];
}

export async function readTerrainTileLayers(scene: Scene, load: TerrainMaterialsLoad, signal: AbortSignal,
  loadProgram: TerrainTileLayerSources["loadProgram"]): Promise<TerrainTileLayers> {
  if (load.listing === null) return emptyTileLayers(load.gap, []);
  const listing = load.listing;
  const sources: TerrainTileLayerSources = { scene, listing, signal, loadProgram };
  const chain: ConvertedTerrainLayer[] = [];
  const reasonsByIndex = new Map<number, string[]>();
  for (const entry of listing.layers) {
    const converted = await convertLayer(entry, sources);
    const reasons = [...entry.gapReasons];
    if (typeof converted === "string") reasons.push(converted);
    else if (converted !== null) chain.push(converted);
    reasonsByIndex.set(entry.index, reasons);
  }
  const layerReasons = () => [...reasonsByIndex].filter(([, reasons]) => reasons.length > 0).map(([index, reasons]) => ({ index, reasons }));
  const drawnLayers = chain.map(layer => layer.entry.index);
  if (chain.length === 0) return emptyTileLayers(terrainLayersUnconvertedReason, layerReasons());
  const bits = await loadBits(sources);
  if (typeof bits === "string") return emptyTileLayers(bits, layerReasons(), drawnLayers);
  const quadClasses = countTerrainQuadClasses(bits, drawnLayers.reduce((mask, index) => mask | (1 << index), 0));
  const quadLayerBits: TerrainQuadLayerBitsInspection = { sha256: listing.quadLayerBits.sha256, unresolvedSha256: listing.unresolvedQuadLayerBits.sha256, hosts: [] };
  const counted: TerrainTileLayers = { gap: null, drawnLayers, layerReasons: layerReasons(), samplerCount: 0, quadLayerBits, quadClasses,
    quadClassReasons: terrainQuadClassReasons(quadClasses), composite: null };
  if (quadClasses.withoutConvertedLayer > 0) return { ...counted, gap: `${terrainQuadsWithoutConvertedLayerReasonPrefix}${quadClasses.withoutConvertedLayer}` };
  if (listing.quadsWithoutLayer > 0) return { ...counted, gap: `${terrainQuadsWithoutLayerReasonPrefix}${listing.quadsWithoutLayer}` };
  const packing = packTerrainMasks(chain.slice(1).map(layer => layer.alphaMap), { width: bits.width, height: bits.height, words: terrainQuadLayerUnion(bits) },
    drawnLayers[drawnLayers.length - 1]!);
  const samplerCount = terrainLayerSamplerCount(chain.length, packing);
  const inspected: TerrainTileLayers = { ...counted, samplerCount, quadLayerBits: { ...quadLayerBits, hosts: quadBitsHosts(packing.quadBits.low, packing.quadBits.high) } };
  if (samplerCount > scene.getEngine().getCaps().maxTexturesImageUnits) return { ...inspected, gap: `${terrainLayerSamplerBudgetReasonPrefix}${samplerCount}` };
  sources.signal.throwIfAborted();
  const positions: TerrainLayerCompositePosition[] = chain.map(layer => {
    const created = createSamplerTextures(scene, layer.texture, layer.texture.plan);
    const reasons = reasonsByIndex.get(layer.entry.index)!;
    if (layer.entry.unresolvedQuads > 0) reasons.push(`${terrainLayerQuadsDrawnOnUndecidedUnionReasonPrefix}${layer.entry.index}:${layer.entry.unresolvedQuads}`);
    reasons.push(...created.gapReasons);
    return { authoredIndex: layer.entry.index, diffuseIsTransparent: layer.diffuseIsTransparent, diffuse: created.textures[0]![0]! };
  });
  const textures = createTerrainLayerTextures(scene, `UE2 terrain layers: ${listing.tileId}`, positions, packing, [bits.width, bits.height]);
  return { ...inspected, layerReasons: layerReasons(), composite: { chain: chain.map(layer => layer.entry), textures } };
}
