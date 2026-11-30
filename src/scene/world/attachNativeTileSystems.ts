import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { attachTileVisibility, type AttachedTileVisibility } from "./bspVisibility/attachTileVisibility";
import { attachTileLighting, type AttachedTileLighting, type TileLightingChunkSurfaces } from "./lighting/attachTileLighting";
import type { StaticMeshPlacementSurfaces } from "./lighting/bindStaticMeshLibraryMaterials";
import type { NativeTileBspChunk } from "./loadNativeTileChunks";
import { loadNativeTileMovers, type NativeTileMovers } from "./loadNativeTileMovers";
import type { NativeModelInstance } from "./nativeModelPlacements";
import { isNativeFlamePlacement } from "./nativeTileFlamePlan";
import type { NativeTileChunkPlacement } from "./nativeTileChunkManifest";
import type { NativeTileManifest } from "./nativeTileManifest";
import type { ViewFogTileRole } from "./viewFogScene";
import { loadTileMapEmitterPlacements } from "./tileMapEmitterPlacements";
import type { ResidencyDrawLimitRule } from "./worldResidencyRing";

export interface NativeTileChunkSystemContents {
  readonly chunkId: string;
  readonly bspChunk: NativeTileBspChunk | null;
  readonly instances: readonly NativeModelInstance<NativeTileChunkPlacement>[];
  readonly terrainMeshes: readonly AbstractMesh[];
}

export interface NativeTileSystemsContents {
  readonly viewFogRole: ViewFogTileRole;
  readonly initialChunks: readonly NativeTileChunkSystemContents[];
  readonly drawLimitRules: readonly ResidencyDrawLimitRule[];
  readonly deferFlameMaterials?: boolean;
}

export interface AttachedNativeTileSystems {
  readonly visibility: AttachedTileVisibility;
  readonly lighting: AttachedTileLighting;
  readonly mapEmitterPlacements: Awaited<ReturnType<typeof loadTileMapEmitterPlacements>>;
  readonly movers: NativeTileMovers | null;
  readonly moverGap: string | null;
  addChunk(contents: NativeTileChunkSystemContents): Promise<void>;
  removeChunk(chunkId: string): void;
  releaseDeferredFlameMaterials(onChunkFailure: (chunkId: string, error: unknown) => void): Promise<void>;
  boundChunkIds(): readonly string[];
  dispose(): void;
}

export interface TileChunkFailure {
  readonly chunkId: string;
  readonly reason: string;
}

const disposedDuringLoading = () => new Error("Native tile was disposed during loading.");
const moverResourceInvalidReasonPrefix = "movers-invalid:";
export const tileFailureMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
export const fallbackFlameChunkIdOf = (chunkId: string) => `${chunkId}#flames`;

export function createTileChunkFailureLog() {
  const failures = new Map<string, string>();
  return {
    record(chunkId: string, error: unknown) {
      failures.set(chunkId, tileFailureMessage(error));
    },
    clear(chunkId: string) {
      failures.delete(chunkId);
    },
    entries(): TileChunkFailure[] {
      return [...failures]
        .map(([chunkId, reason]) => ({ chunkId, reason }))
        .sort((left, right) => left.chunkId < right.chunkId ? -1 : left.chunkId > right.chunkId ? 1 : 0);
    },
  };
}

function staticMeshSurfacesOf(instances: readonly NativeModelInstance<NativeTileChunkPlacement>[]): StaticMeshPlacementSurfaces[] {
  return instances.map(instance => ({ placement: instance.source, meshes: instance.root.getChildMeshes().filter(mesh => mesh.getTotalVertices() > 0) }));
}

export async function attachNativeTileSystems(scene: Scene, manifest: NativeTileManifest, contents: NativeTileSystemsContents, signal: AbortSignal,
  isDisposed: () => boolean): Promise<AttachedNativeTileSystems> {
  const { viewFogRole, initialChunks, drawLimitRules } = contents;
  let visibility: AttachedTileVisibility | null = null, lighting: AttachedTileLighting | null = null, movers: NativeTileMovers | null = null;
  let flamesDeferred = contents.deferFlameMaterials === true;
  const deferredFlameChunks = new Map<string, StaticMeshPlacementSurfaces[]>();
  const releasedFlameChunkIds = new Set<string>();
  const dispose = () => {
    deferredFlameChunks.clear();
    releasedFlameChunkIds.clear();
    movers?.dispose();
    visibility?.dispose();
    lighting?.dispose();
  };
  try {
    const attachedVisibility = await attachTileVisibility(scene, manifest, drawLimitRules, signal);
    visibility = attachedVisibility;
    if (isDisposed()) throw disposedDuringLoading();
    const chunkOrdinalById = new Map(manifest.chunks.map((record, ordinal) => [record.chunkId, ordinal]));
    const attachedLighting = await attachTileLighting(scene, manifest, attachedVisibility.binding, viewFogRole, signal);
    lighting = attachedLighting;
    if (isDisposed()) throw disposedDuringLoading();
    const mapEmitterPlacements = await loadTileMapEmitterPlacements(manifest, signal);
    if (isDisposed()) throw disposedDuringLoading();
    const moverResource = manifest.resources.find(resource => resource.kind === "movers");
    let moverGap: string | null = null;
    if (moverResource) {
      try {
        movers = await loadNativeTileMovers(scene, moverResource, signal);
        if (movers.manifest.tileId !== manifest.tileId) throw new Error(`Native tile mover manifest names tile ${movers.manifest.tileId}, not ${manifest.tileId}.`);
      } catch (error) {
        signal.throwIfAborted();
        movers?.dispose(); movers = null;
        moverGap = `${moverResourceInvalidReasonPrefix}${tileFailureMessage(error)}`;
      }
      if (isDisposed()) throw disposedDuringLoading();
    }
    const bindingsByChunkId = new Map<string, object>();
    const lightingSurfacesOf = (chunk: NativeTileChunkSystemContents): TileLightingChunkSurfaces => {
      const boundInstances = flamesDeferred ? chunk.instances.filter(instance => !isNativeFlamePlacement(instance.source)) : chunk.instances;
      return {
        chunkId: chunk.chunkId,
        bspChunk: chunk.bspChunk === null ? null : { ...chunk.bspChunk, chunkOrdinal: chunkOrdinalById.get(chunk.chunkId)! },
        staticMeshPlacements: staticMeshSurfacesOf(boundInstances),
        staticMeshVisibilityPlacements: chunk.instances.map(instance => instance.source),
        terrainMeshes: chunk.terrainMeshes,
      };
    };
    const addChunk = async (chunk: NativeTileChunkSystemContents) => {
      if (bindingsByChunkId.has(chunk.chunkId)) return;
      const chunkBinding = {};
      bindingsByChunkId.set(chunk.chunkId, chunkBinding);
      if (flamesDeferred) {
        const flameInstances = chunk.instances.filter(instance => isNativeFlamePlacement(instance.source));
        if (flameInstances.length > 0) deferredFlameChunks.set(chunk.chunkId, staticMeshSurfacesOf(flameInstances));
      }
      try {
        attachedVisibility.addChunk({ chunkId: chunk.chunkId, bspChunk: chunk.bspChunk, placements: chunk.instances, terrainMeshes: chunk.terrainMeshes });
        await attachedLighting.addChunk(lightingSurfacesOf(chunk));
      } catch (error) {
        if (bindingsByChunkId.get(chunk.chunkId) === chunkBinding) {
          bindingsByChunkId.delete(chunk.chunkId);
          deferredFlameChunks.delete(chunk.chunkId);
          attachedVisibility.removeChunk(chunk.chunkId);
          const fallbackChunkId = fallbackFlameChunkIdOf(chunk.chunkId);
          if (releasedFlameChunkIds.delete(fallbackChunkId)) attachedLighting.removeChunk(fallbackChunkId);
        }
        throw error;
      }
    };
    const releaseDeferredFlameMaterials = async (onChunkFailure: (chunkId: string, error: unknown) => void): Promise<void> => {
      if (!flamesDeferred || isDisposed()) return;
      flamesDeferred = false;
      const pending = [...deferredFlameChunks.entries()];
      deferredFlameChunks.clear();
      await Promise.all(pending.map(async ([chunkId, flameSurfaces]) => {
        const chunkBinding = bindingsByChunkId.get(chunkId);
        if (chunkBinding === undefined) return;
        const fallbackChunkId = fallbackFlameChunkIdOf(chunkId);
        releasedFlameChunkIds.add(fallbackChunkId);
        try {
          await attachedLighting.addChunk({
            chunkId: fallbackChunkId, bspChunk: null, staticMeshPlacements: flameSurfaces, staticMeshVisibilityPlacements: [], terrainMeshes: [],
          });
          if (bindingsByChunkId.get(chunkId) !== chunkBinding) {
            releasedFlameChunkIds.delete(fallbackChunkId);
            attachedLighting.removeChunk(fallbackChunkId);
          }
        } catch (error) {
          if (signal.aborted || isDisposed()) return;
          releasedFlameChunkIds.delete(fallbackChunkId);
          if (bindingsByChunkId.get(chunkId) === chunkBinding) onChunkFailure(fallbackChunkId, error);
        }
      }));
    };
    for (const chunk of initialChunks) await addChunk(chunk);
    if (isDisposed()) throw disposedDuringLoading();
    return { visibility: attachedVisibility, lighting: attachedLighting, mapEmitterPlacements, movers, moverGap, addChunk,
      removeChunk(chunkId) {
        if (!bindingsByChunkId.delete(chunkId)) return;
        deferredFlameChunks.delete(chunkId);
        attachedVisibility.removeChunk(chunkId);
        attachedLighting.removeChunk(chunkId);
        const fallbackChunkId = fallbackFlameChunkIdOf(chunkId);
        if (releasedFlameChunkIds.delete(fallbackChunkId)) attachedLighting.removeChunk(fallbackChunkId);
      },
      releaseDeferredFlameMaterials,
      boundChunkIds: () => [...bindingsByChunkId.keys()].sort(),
      dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
