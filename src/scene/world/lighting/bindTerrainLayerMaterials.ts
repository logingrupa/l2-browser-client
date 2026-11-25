import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { terrainDrawnComposition } from "../../../environment/model/nativeDrawLightingStates";
import type { FogState, LoadedNativeMaterial } from "../../../materials/ue2/babylon/material";
import type { TerrainLayerLighting } from "../../../materials/ue2/babylon/terrainLayerLighting";
import {
  createTerrainLayerMaterial, terrainLayerSamplerCount, type TerrainLayerMaterial, type TerrainLayerMaterialLayer,
} from "../../../materials/ue2/babylon/terrainLayerMaterial";
import {
  alphaMapChannelsAreEqual, singleTextureSampler, terrainLayerAlphaChannelsDifferReason, terrainLayerProgramNotSingleTextureReason,
} from "../../../materials/ue2/model/terrainLayers";
import { readTerrainLayerUvRows, type TerrainLayerListingEntry, type TerrainLayerUvRows, type TerrainMaterialsLoad } from "../terrainLayerMaterials";

export type TerrainLayerMeshStatus = "library-terrain-layers" | "terrain-layer-gap";

export interface TerrainLayerReasons {
  readonly index: number;
  readonly reasons: readonly string[];
}

export interface TerrainLayerLightingInspection {
  readonly litMeshCount: number;
  readonly unlitMeshCount: number;
  readonly unlitReasons: Readonly<Record<string, number>>;
  readonly composition: typeof terrainDrawnComposition;
}

export interface TerrainLayerVertexLighting {
  revision(): number;
  meshColourGap(mesh: AbstractMesh): string | null;
}

export interface TerrainLayerInspection {
  readonly gap: string | null;
  readonly quadLayerGatingGap: string | null;
  readonly lighting: TerrainLayerLightingInspection;
  readonly drawnLayers: readonly number[];
  readonly layerReasons: readonly TerrainLayerReasons[];
  readonly samplerCount: number;
  readonly constantIds: readonly string[];
  readonly meshCount: number;
  readonly statusCounts: Readonly<Record<TerrainLayerMeshStatus, number>>;
}

export interface TerrainLayerSettings {
  readonly scene: Scene;
  readonly load: TerrainMaterialsLoad;
  readonly fog: () => FogState;
  readonly vertexLighting: TerrainLayerVertexLighting;
  readonly loadProgram: (materialId: string, signal: AbortSignal) => Promise<LoadedNativeMaterial>;
}

export interface TerrainLayerBinding {
  addChunk(chunkId: string, meshes: readonly AbstractMesh[]): Promise<void>;
  removeChunk(chunkId: string): void;
  inspection(): TerrainLayerInspection;
  dispose(): void;
}

interface DrawnTerrainLayer {
  readonly entry: TerrainLayerListingEntry;
  readonly texture: LoadedNativeMaterial;
  readonly alphaMap: LoadedNativeMaterial;
}

interface TerrainLayerChunk {
  readonly meshes: readonly AbstractMesh[];
  readonly status: TerrainLayerMeshStatus;
  readonly layers: readonly TerrainLayerMaterialLayer[] | null;
}

interface TileTerrainLayers {
  readonly gap: string | null;
  readonly quadLayerGatingGap: string | null;
  readonly drawn: readonly DrawnTerrainLayer[];
  readonly layerReasons: readonly TerrainLayerReasons[];
}

export const terrainLayerUseAlphaUnverifiedReasonPrefix = "terrain-layer-use-alpha-unverified:";
export const terrainLayerBaseUnconvertedReasonPrefix = "terrain-layer-base-unconverted:";
export const terrainLayerSamplerBudgetReasonPrefix = "terrain-layer-sampler-budget:";
export const terrainLayerUvRowsDifferReason = "terrain-layer-uv-rows-differ";
export const terrainQuadLayerBitsUnappliedReason = "terrain-quad-layer-bits-unapplied";

function textureInput(loaded: LoadedNativeMaterial) {
  const sampler = singleTextureSampler(loaded.plan);
  if (sampler === null) return null;
  const pixels = loaded.texturePixels.get(sampler.frameImages[0]!.sha256);
  if (pixels === undefined) throw new Error(`Terrain layer program ${loaded.materialId} has no loaded texture.`);
  return { pixels, clampU: sampler.clampU, clampV: sampler.clampV, name: `UE2 terrain layer: ${sampler.textureNode}` };
}

function layerDrawReasons(layer: DrawnTerrainLayer, isBase: boolean): string[] {
  const reasons: string[] = [];
  const alphaMap = textureInput(layer.alphaMap);
  if (textureInput(layer.texture) === null || alphaMap === null) reasons.push(terrainLayerProgramNotSingleTextureReason);
  else if (!isBase && !alphaMapChannelsAreEqual(alphaMap.pixels)) reasons.push(terrainLayerAlphaChannelsDifferReason);
  return reasons;
}

function uvRowsFor(meshRows: readonly TerrainLayerUvRows[], entry: TerrainLayerListingEntry): TerrainLayerUvRows | null {
  const rows = meshRows.find(candidate => candidate.index === entry.index);
  return rows !== undefined && rows.texture === entry.texture && rows.alphaMap === entry.alphaMap ? rows : null;
}

function materialLayers(drawn: readonly DrawnTerrainLayer[], meshRows: readonly TerrainLayerUvRows[]): TerrainLayerMaterialLayer[] | null {
  const layers: TerrainLayerMaterialLayer[] = [];
  for (const layer of drawn) {
    const rows = uvRowsFor(meshRows, layer.entry);
    const texture = textureInput(layer.texture), alphaMap = textureInput(layer.alphaMap);
    if (rows === null || texture === null || alphaMap === null) return null;
    layers.push({ texture, alphaMap: { pixels: alphaMap.pixels, clampU: alphaMap.clampU, clampV: alphaMap.clampV }, rowU: rows.rowU, rowV: rows.rowV });
  }
  return layers;
}

const meshRowsKey = (layers: readonly TerrainLayerMaterialLayer[]) => JSON.stringify(layers.map(layer => [layer.rowU, layer.rowV]));
const litTerrainLayers: TerrainLayerLighting = "vertex-diffuse-modulate2x";
const unlitTerrainLayers: TerrainLayerLighting = "unlit";

export function bindTerrainLayerMaterials(settings: TerrainLayerSettings): TerrainLayerBinding {
  const { scene, load, vertexLighting } = settings;
  const lifetime = new AbortController();
  const chunks = new Map<string, TerrainLayerChunk>();
  const materials = new Map<string, TerrainLayerMaterial>();
  const unlitReasonOfMesh = new Map<AbstractMesh, string | null>();
  let tileLayers: Promise<TileTerrainLayers> | null = null;
  let resolvedTileLayers: TileTerrainLayers | null = null;
  let samplerCount = 0, assignedRevision = vertexLighting.revision();
  const readTileLayers = async (): Promise<TileTerrainLayers> => {
    if (load.listing === null) return { gap: load.gap, quadLayerGatingGap: null, drawn: [], layerReasons: [] };
    const drawn: DrawnTerrainLayer[] = [], layerReasons: TerrainLayerReasons[] = [];
    for (const entry of load.listing.layers) {
      const isBase = entry === load.listing.layers[0];
      let reasons = [...entry.gapReasons];
      if (entry.rootsPorted) {
        const layer = { entry, texture: await settings.loadProgram(entry.textureProgramId!, lifetime.signal),
          alphaMap: await settings.loadProgram(entry.alphaMapProgramId!, lifetime.signal) };
        const drawReasons = layerDrawReasons(layer, isBase);
        if (drawReasons.length === 0) drawn.push(layer);
        reasons = [...reasons, ...drawReasons];
      }
      if (entry.useAlpha) reasons.push(`${terrainLayerUseAlphaUnverifiedReasonPrefix}${entry.index}`);
      if (reasons.length > 0) layerReasons.push({ index: entry.index, reasons });
      if (isBase && drawn.length === 0) {
        return { gap: `${terrainLayerBaseUnconvertedReasonPrefix}${entry.index}`, quadLayerGatingGap: null, drawn: [], layerReasons };
      }
    }
    return { gap: null, quadLayerGatingGap: terrainQuadLayerBitsUnappliedReason, drawn, layerReasons };
  };
  const chunkLayers = (resolved: TileTerrainLayers, meshes: readonly AbstractMesh[]): readonly TerrainLayerMaterialLayer[] | string => {
    const layersOfMeshes = meshes.map(readTerrainLayerUvRows).map(rows => rows === null ? null : materialLayers(resolved.drawn, rows));
    const first = layersOfMeshes[0];
    if (first === null || first === undefined || layersOfMeshes.some(layers => layers === null || meshRowsKey(layers) !== meshRowsKey(first))) {
      return terrainLayerUvRowsDifferReason;
    }
    const required = terrainLayerSamplerCount(first.length, first.slice(1).map(layer => layer.alphaMap));
    return required > scene.getEngine().getCaps().maxTexturesImageUnits ? `${terrainLayerSamplerBudgetReasonPrefix}${required}` : first;
  };
  const materialFor = (layers: readonly TerrainLayerMaterialLayer[], lighting: TerrainLayerLighting): TerrainLayerMaterial => {
    const key = `${meshRowsKey(layers)}|${lighting}`;
    const existing = materials.get(key);
    if (existing !== undefined) return existing;
    const material = createTerrainLayerMaterial(scene, `UE2 terrain layers: ${load.listing!.tileId}`, layers, lighting);
    material.update(settings.fog());
    materials.set(key, material);
    samplerCount = material.samplerCount;
    return material;
  };
  const assignMaterials = (chunk: TerrainLayerChunk) => {
    if (chunk.layers === null) return;
    for (const mesh of chunk.meshes) {
      const unlitReason = vertexLighting.meshColourGap(mesh);
      mesh.material = materialFor(chunk.layers, unlitReason === null ? litTerrainLayers : unlitTerrainLayers).material;
      unlitReasonOfMesh.set(mesh, unlitReason);
    }
  };
  const releaseUnassignedMaterials = () => {
    const assigned = new Set([...chunks.values()].flatMap(chunk => chunk.meshes.map(mesh => mesh.material)));
    for (const [key, material] of materials) {
      if (assigned.has(material.material)) continue;
      material.dispose();
      materials.delete(key);
    }
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    const revision = vertexLighting.revision();
    if (revision !== assignedRevision) {
      assignedRevision = revision;
      for (const chunk of chunks.values()) assignMaterials(chunk);
      releaseUnassignedMaterials();
    }
    if (materials.size === 0) return;
    const fog = settings.fog();
    for (const material of materials.values()) material.update(fog);
  });
  const lightingInspection = (): TerrainLayerLightingInspection => {
    const unlitReasons: Record<string, number> = {};
    let litMeshCount = 0, unlitMeshCount = 0;
    for (const reason of unlitReasonOfMesh.values()) {
      if (reason === null) { litMeshCount += 1; continue; }
      unlitMeshCount += 1;
      unlitReasons[reason] = (unlitReasons[reason] ?? 0) + 1;
    }
    return { litMeshCount, unlitMeshCount, unlitReasons, composition: terrainDrawnComposition };
  };
  let gapOfMeshes: string | null = null;
  return {
    async addChunk(chunkId, meshes) {
      if (lifetime.signal.aborted || chunks.has(chunkId) || meshes.length === 0) return;
      tileLayers ??= readTileLayers();
      const resolved = await tileLayers;
      lifetime.signal.throwIfAborted();
      resolvedTileLayers = resolved;
      if (resolved.gap !== null) { chunks.set(chunkId, { meshes, status: "terrain-layer-gap", layers: null }); return; }
      const layers = chunkLayers(resolved, meshes);
      if (typeof layers === "string") { gapOfMeshes = layers; chunks.set(chunkId, { meshes, status: "terrain-layer-gap", layers: null }); return; }
      const chunk: TerrainLayerChunk = { meshes, status: "library-terrain-layers", layers };
      chunks.set(chunkId, chunk);
      assignMaterials(chunk);
    },
    removeChunk(chunkId) {
      for (const mesh of chunks.get(chunkId)?.meshes ?? []) unlitReasonOfMesh.delete(mesh);
      chunks.delete(chunkId);
    },
    inspection() {
      const statusCounts = { "library-terrain-layers": 0, "terrain-layer-gap": 0 };
      let meshCount = 0;
      for (const chunk of chunks.values()) { statusCounts[chunk.status] += chunk.meshes.length; meshCount += chunk.meshes.length; }
      return { gap: resolvedTileLayers?.gap ?? (load.listing === null ? load.gap : gapOfMeshes),
        quadLayerGatingGap: resolvedTileLayers?.quadLayerGatingGap ?? null, lighting: lightingInspection(),
        drawnLayers: resolvedTileLayers?.drawn.map(layer => layer.entry.index) ?? [], layerReasons: resolvedTileLayers?.layerReasons ?? [], samplerCount,
        constantIds: [...materials.values()][0]?.constantIds ?? [], meshCount, statusCounts };
    },
    dispose() {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      scene.onBeforeRenderObservable.remove(observer);
      chunks.clear();
      unlitReasonOfMesh.clear();
      for (const material of materials.values()) material.dispose();
      materials.clear();
    },
  };
}
