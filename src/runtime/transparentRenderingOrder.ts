import type { Scene } from "@babylonjs/core/scene";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { RenderingManager } from "@babylonjs/core/Rendering/renderingManager";
import type { NativeEmitterMeshMetadata } from "../effects/particles/render/particleMaterialBinding";
import type { SandboxWorldSourceGap } from "./sandboxWorldSourceGaps";

export const emitterActorTranslucentSortKeySourceGap: SandboxWorldSourceGap = {
  gap: "emitter-actor-translucent-sort-key-unsourced",
  reason: "No delivery gives the native translucent sort key of an emitter actor or of its emitters (adapter-dispatch 02-67), so compareTransparentSubMeshes "
    + "draws every emitter mesh by the camera distance to the centre of its live instance bounds, farther first, then on an exactly equal distance by the "
    + "lower nativeEmitterOrdinal first, and keeps a pair in place when either mesh has no ordinal.",
};

const installedScenes = new WeakSet<Scene>();
const queueRankOfSubMesh = new WeakMap<SubMesh, number>();

export function setSubMeshQueueRank(subMesh: SubMesh, rank: number): void {
  queueRankOfSubMesh.set(subMesh, rank);
}

function emitterOrdinalOf(subMesh: SubMesh): number | null {
  const metadata: unknown = subMesh.getMesh().metadata;
  if (typeof metadata !== "object" || metadata === null || !("nativeEmitterOrdinal" in metadata)) return null;
  const ordinal = (metadata as NativeEmitterMeshMetadata).nativeEmitterOrdinal;
  return Number.isSafeInteger(ordinal) ? ordinal : null;
}

export function compareTransparentSubMeshes(first: SubMesh, second: SubMesh): number {
  const firstRank = queueRankOfSubMesh.get(first), secondRank = queueRankOfSubMesh.get(second);
  if (firstRank !== undefined && secondRank !== undefined) return firstRank - secondRank;
  if (first._distanceToCamera !== second._distanceToCamera) return first._distanceToCamera > second._distanceToCamera ? -1 : 1;
  const firstOrdinal = emitterOrdinalOf(first), secondOrdinal = emitterOrdinalOf(second);
  if (firstOrdinal === null || secondOrdinal === null || firstOrdinal === secondOrdinal) return 0;
  return firstOrdinal < secondOrdinal ? -1 : 1;
}

export function installTransparentRenderingOrder(scene: Scene): () => void {
  if (installedScenes.has(scene)) throw new Error("This scene already has the transparent rendering order installed.");
  installedScenes.add(scene);
  const renderingGroupIds = Array.from({ length: RenderingManager.MAX_RENDERINGGROUPS - RenderingManager.MIN_RENDERINGGROUPS },
    (_, offset) => RenderingManager.MIN_RENDERINGGROUPS + offset);
  for (const renderingGroupId of renderingGroupIds) scene.setRenderingOrder(renderingGroupId, null, null, compareTransparentSubMeshes);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    installedScenes.delete(scene);
    if (scene.isDisposed) return;
    for (const renderingGroupId of renderingGroupIds) scene.setRenderingOrder(renderingGroupId, null, null, null);
  };
}
