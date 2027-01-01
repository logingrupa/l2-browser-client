import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { InstantiatedEntries } from "@babylonjs/core/assetContainer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Node } from "@babylonjs/core/node";
import type { AssetPackage } from "../package/readAssetPackage";
import type { NativeClipPlayback } from "../package/nativeClipPlayback";
import type { NativeClipTiming } from "../package/nativeClipStart";
import { instantiateNativeModel, leaseNativeModelTemplate, type NativeModelNodes } from "./nativeModelTemplates";
import { loadNativeMaterial } from "../../materials/ue2/babylon/loadNativeMaterial";
import { readActorModelSlotSourceObjects, type ActorMaterialPrograms } from "./actorMaterialPrograms";
import { bindSkeletalSlotMaterials, type SkeletalSlotLighting, type SkeletalSlotMaterialBinding } from "./nativeSkeletalMaterials";
import { readMeshSectionKinds } from "./nativeSectionKinds";

export interface NativeModel {
  readonly nodes: NativeModelNodes;
  readonly root: TransformNode;
  readonly clips: ReadonlyMap<string, { index: number; timing: NativeClipTiming }>;
  readonly parts: ReadonlyMap<string, readonly AbstractMesh[]>;
  readonly slotMaterials: SkeletalSlotMaterialBinding;
  playback?: NativeClipPlayback;
  dispose(): void;
}

export function worldMatrixThroughAncestors(node: TransformNode): Matrix {
  const ancestors: TransformNode[] = [];
  for (let current: Node | null = node; current instanceof TransformNode; current = current.parent) ancestors.unshift(current);
  for (const ancestor of ancestors) ancestor.computeWorldMatrix(true);
  return node.getWorldMatrix().clone();
}

export function gltfPointers(node: TransformNode): readonly string[] {
  const pointers: unknown = node._internalMetadata?.gltf?.pointers;
  return Array.isArray(pointers) ? pointers.filter((pointer): pointer is string => typeof pointer === "string") : [];
}

export async function loadNativeActorModel(scene: Scene, asset: AssetPackage, parent: TransformNode, materialPrograms: ActorMaterialPrograms, lighting: SkeletalSlotLighting,
  signal: AbortSignal): Promise<NativeModel> {
  const lease = await leaseNativeModelTemplate(scene, asset, signal);
  const { container: template, info, clips } = lease.template;
  let root: TransformNode | undefined, instance: InstantiatedEntries | undefined, slotMaterials: SkeletalSlotMaterialBinding | undefined;
  try {
    if (scene.isDisposed) throw new Error("Native actor scene was disposed during loading.");
    root = new TransformNode(asset.manifest.id, scene);
    root.parent = parent;
    root.setEnabled(false);
    const instantiated = instantiateNativeModel(lease.template);
    instance = instantiated.entries;
    for (const node of instance.rootNodes) node.parent = root;
    const nodes = instantiated.nodes;
    const parts = new Map<string, readonly AbstractMesh[]>();
    for (const [meshIndex, mesh] of info.meshes.entries()) {
      if (!mesh.name || parts.has(mesh.name)) throw new Error("Native mesh identity is missing or duplicated.");
      const primitives = nodes.meshes.filter(candidate => {
        const pointers: unknown = candidate._internalMetadata?.gltf?.pointers;
        return candidate.getTotalVertices() > 0 && Array.isArray(pointers) && pointers.some(pointer =>
          typeof pointer === "string" && pointer.startsWith(`/meshes/${meshIndex}/primitives/`));
      });
      if (primitives.length !== mesh.primitives) throw new Error("Native mesh primitive identity differs from the glTF loader.");
      parts.set(mesh.name, primitives);
    }
    slotMaterials = await bindSkeletalSlotMaterials(scene, { materials: template.materials, meshes: nodes.meshes }, { lighting,
      sectionKindOf: readMeshSectionKinds(asset, parts), loadProgram: loadNativeMaterial, slotSourceObjects: readActorModelSlotSourceObjects(asset), materialPrograms }, signal);
    signal.throwIfAborted();
    const ownedRoot = root, ownedInstance = instance, ownedSlotMaterials = slotMaterials;
    return { nodes, root, clips, parts, slotMaterials, dispose() { ownedSlotMaterials.dispose(); ownedInstance.dispose(); ownedRoot.dispose(); lease.release(); } };
  } catch (error) { slotMaterials?.dispose(); instance?.dispose(); root?.dispose(); lease.release(); throw error; }
}
