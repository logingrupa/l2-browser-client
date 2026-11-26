import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { terrainDrawnComposition } from "../../../environment/model/nativeDrawLightingStates";
import { FOG_DISABLED, type FogState, type LoadedNativeMaterial } from "../../../materials/ue2/babylon/material";
import type { TerrainLayerLighting } from "../../../materials/ue2/babylon/terrainLayerLighting";
import { createTerrainLayerMaterial, type TerrainLayerMaterial, type TerrainLayerUvRowPair } from "../../../materials/ue2/babylon/terrainLayerMaterial";
import type { TerrainQuadClassCounts } from "../../../materials/ue2/model/terrainQuadClasses";
import { readTerrainLayerUvRows, type TerrainLayerListingEntry, type TerrainLayerUvRows, type TerrainMaterialsLoad } from "../terrainLayerMaterials";
import { readTerrainTileLayers, type TerrainLayerReasons, type TerrainQuadLayerBitsInspection, type TerrainTileLayers } from "./readTerrainTileLayers";

export type TerrainLayerMeshStatus = "library-terrain-layers" | "terrain-layer-gap";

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
  readonly lighting: TerrainLayerLightingInspection;
  readonly drawnLayers: readonly number[];
  readonly layerReasons: readonly TerrainLayerReasons[];
  readonly samplerCount: number;
  readonly quadLayerBits: TerrainQuadLayerBitsInspection | null;
  readonly quadClasses: TerrainQuadClassCounts | null;
  readonly quadClassReasons: readonly string[];
  readonly constantIds: readonly string[];
  readonly meshCount: number;
  readonly statusCounts: Readonly<Record<TerrainLayerMeshStatus, number>>;
}

export interface TerrainLayerSettings {
  readonly scene: Scene;
  readonly load: TerrainMaterialsLoad;
  readonly observeFog: (listener: (fog: FogState) => void) => () => void;
  readonly vertexLighting: TerrainLayerVertexLighting;
  readonly loadProgram: (materialId: string, signal: AbortSignal) => Promise<LoadedNativeMaterial>;
}

export interface TerrainLayerBinding {
  addChunk(chunkId: string, meshes: readonly AbstractMesh[]): Promise<void>;
  removeChunk(chunkId: string): void;
  inspection(): TerrainLayerInspection;
  dispose(): void;
}

interface TerrainLayerChunk {
  readonly meshes: readonly AbstractMesh[];
  readonly status: TerrainLayerMeshStatus;
  readonly rows: readonly TerrainLayerUvRowPair[] | null;
  readonly rowsKey: string;
}

export const terrainLayerUvRowsDifferReason = "terrain-layer-uv-rows-differ";

function uvRowsFor(meshRows: readonly TerrainLayerUvRows[], entry: TerrainLayerListingEntry): TerrainLayerUvRows | null {
  const rows = meshRows.find(candidate => candidate.index === entry.index);
  return rows !== undefined && rows.texture === entry.texture && rows.alphaMap === entry.alphaMap ? rows : null;
}

function chainRows(chain: readonly TerrainLayerListingEntry[], meshRows: readonly TerrainLayerUvRows[]): TerrainLayerUvRowPair[] | null {
  const rows: TerrainLayerUvRowPair[] = [];
  for (const entry of chain) {
    const found = uvRowsFor(meshRows, entry);
    if (found === null) return null;
    rows.push({ rowU: found.rowU, rowV: found.rowV });
  }
  return rows;
}

const rowsKeyOf = (rows: readonly TerrainLayerUvRowPair[]) => JSON.stringify(rows.map(row => [row.rowU, row.rowV]));
const litTerrainLayers: TerrainLayerLighting = "vertex-diffuse-modulate2x";
const unlitTerrainLayers: TerrainLayerLighting = "unlit";

export function bindTerrainLayerMaterials(settings: TerrainLayerSettings): TerrainLayerBinding {
  const { scene, load, vertexLighting } = settings;
  const lifetime = new AbortController();
  const chunks = new Map<string, TerrainLayerChunk>();
  const materials = new Map<string, TerrainLayerMaterial>();
  const unlitReasonOfMesh = new Map<AbstractMesh, string | null>();
  let tileLayers: Promise<TerrainTileLayers> | null = null;
  let resolvedTileLayers: TerrainTileLayers | null = null;
  let gapOfMeshes: string | null = null;
  let assignedRevision = vertexLighting.revision();
  let currentFog: FogState = FOG_DISABLED;
  const chunkRows = (resolved: TerrainTileLayers, meshes: readonly AbstractMesh[]): readonly TerrainLayerUvRowPair[] | null => {
    const rowsOfMeshes = meshes.map(readTerrainLayerUvRows).map(rows => rows === null ? null : chainRows(resolved.composite!.chain, rows));
    const first = rowsOfMeshes[0];
    if (first === null || first === undefined) return null;
    const firstKey = rowsKeyOf(first);
    return rowsOfMeshes.every(rows => rows !== null && rowsKeyOf(rows) === firstKey) ? first : null;
  };
  const materialFor = (chunk: TerrainLayerChunk, lighting: TerrainLayerLighting): TerrainLayerMaterial => {
    const key = `${chunk.rowsKey}|${lighting}`;
    const existing = materials.get(key);
    if (existing !== undefined) return existing;
    const material = createTerrainLayerMaterial(scene, `UE2 terrain layers: ${load.listing!.tileId}`, resolvedTileLayers!.composite!.textures, chunk.rows!, lighting);
    material.update(currentFog);
    materials.set(key, material);
    return material;
  };
  const assignMaterials = (chunk: TerrainLayerChunk) => {
    if (chunk.rows === null) return;
    for (const mesh of chunk.meshes) {
      const unlitReason = vertexLighting.meshColourGap(mesh);
      mesh.material = materialFor(chunk, unlitReason === null ? litTerrainLayers : unlitTerrainLayers).material;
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
    if (revision === assignedRevision) return;
    assignedRevision = revision;
    for (const chunk of chunks.values()) assignMaterials(chunk);
    releaseUnassignedMaterials();
  });
  const releaseViewFog = settings.observeFog(fog => {
    currentFog = fog;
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
  const gapChunk = (meshes: readonly AbstractMesh[]): TerrainLayerChunk => ({ meshes, status: "terrain-layer-gap", rows: null, rowsKey: "" });
  return {
    async addChunk(chunkId, meshes) {
      if (lifetime.signal.aborted || chunks.has(chunkId) || meshes.length === 0) return;
      tileLayers ??= readTerrainTileLayers(scene, load, lifetime.signal, settings.loadProgram);
      const resolved = await tileLayers;
      lifetime.signal.throwIfAborted();
      resolvedTileLayers = resolved;
      if (resolved.gap !== null || resolved.composite === null) { chunks.set(chunkId, gapChunk(meshes)); return; }
      const rows = chunkRows(resolved, meshes);
      if (rows === null) { gapOfMeshes = terrainLayerUvRowsDifferReason; chunks.set(chunkId, gapChunk(meshes)); return; }
      const chunk: TerrainLayerChunk = { meshes, status: "library-terrain-layers", rows, rowsKey: rowsKeyOf(rows) };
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
      const tile = resolvedTileLayers;
      return { gap: tile?.gap ?? (load.listing === null ? load.gap : gapOfMeshes), lighting: lightingInspection(), drawnLayers: tile?.drawnLayers ?? [],
        layerReasons: tile?.layerReasons ?? [], samplerCount: tile?.samplerCount ?? 0, quadLayerBits: tile?.quadLayerBits ?? null,
        quadClasses: tile?.quadClasses ?? null, quadClassReasons: tile?.quadClassReasons ?? [], constantIds: [...materials.values()][0]?.constantIds ?? [],
        meshCount, statusCounts };
    },
    dispose() {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      scene.onBeforeRenderObservable.remove(observer);
      releaseViewFog();
      chunks.clear();
      unlitReasonOfMesh.clear();
      for (const material of materials.values()) material.dispose();
      materials.clear();
      void tileLayers?.then(resolved => resolved.composite?.textures.dispose(), () => undefined);
    },
  };
}
