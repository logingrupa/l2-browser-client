import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { AssetContainer, InstantiatedEntries } from "@babylonjs/core/assetContainer";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import type { Scene } from "@babylonjs/core/scene";
import { GLTFLoaderAnimationStartMode } from "@babylonjs/loaders/glTF/glTFFileLoader";
import "@babylonjs/loaders/glTF";
import "../package/nativeSkinWeights";
import { validatePackageModel, type AssetPackage, type PackageModelInfo } from "../package/readAssetPackage";
import { validateNativeClipDuration } from "../package/nativeClipPlayback";

export interface NativeModelTemplate {
  readonly container: AssetContainer;
  readonly info: PackageModelInfo;
  readonly clips: ReadonlyMap<string, { index: number; duration: number }>;
}

export interface NativeModelTemplateLease {
  readonly template: NativeModelTemplate;
  release(): void;
}

export interface NativeModelNodes {
  readonly meshes: readonly AbstractMesh[];
  readonly transformNodes: readonly TransformNode[];
  readonly skeletons: readonly Skeleton[];
  readonly animationGroups: readonly AnimationGroup[];
}

interface TemplateEntry {
  readonly loaded: Promise<NativeModelTemplate>;
  template: NativeModelTemplate | null;
  leases: number;
}

const templatesByScene = new WeakMap<Scene, Map<string, TemplateEntry>>();

function templatesOf(scene: Scene): Map<string, TemplateEntry> {
  let templates = templatesByScene.get(scene);
  if (!templates) {
    const created = new Map<string, TemplateEntry>();
    scene.onDisposeObservable.addOnce(() => { for (const entry of created.values()) entry.template?.container.dispose(); created.clear(); });
    templatesByScene.set(scene, created);
    templates = created;
  }
  return templates;
}

function modelFileSha256(asset: AssetPackage, modelFile: string): string {
  const listed = asset.manifest.files.filter(file => file.path === modelFile);
  if (listed.length !== 1) throw new Error("Native model file identity is missing or ambiguous in its package.");
  return listed[0]!.sha256;
}

async function loadNativeModelTemplate(scene: Scene, bytes: Uint8Array): Promise<NativeModelTemplate> {
  const info = validatePackageModel(bytes);
  const container = await LoadAssetContainerAsync(bytes.slice(), scene, { pluginExtension: ".glb",
    pluginOptions: { gltf: { animationStartMode: GLTFLoaderAnimationStartMode.NONE } } });
  try {
    if (scene.isDisposed) throw new Error("Native actor scene was disposed during loading.");
    const clips = new Map<string, { index: number; duration: number }>();
    container.animationGroups.forEach((group, index) => {
      const source = info.animations[index];
      if (source?.name !== group.name || source.nativeDurationSeconds === null || clips.has(group.name)) throw new Error("Native animation names or durations are missing or ambiguous.");
      validateNativeClipDuration(group, source.nativeDurationSeconds);
      clips.set(group.name, { index, duration: source.nativeDurationSeconds });
      group.stop();
    });
    return { container, info, clips };
  } catch (error) { container.dispose(); throw error; }
}

export async function leaseNativeModelTemplate(scene: Scene, asset: AssetPackage, signal: AbortSignal): Promise<NativeModelTemplateLease> {
  if (asset.manifest.kind !== "model" || !asset.manifest.model) throw new Error("A native actor requires a model package.");
  signal.throwIfAborted();
  const modelFile = asset.manifest.model.file, bytes = asset.files.get(modelFile);
  if (!bytes) throw new Error("Native model bytes are missing.");
  const key = modelFileSha256(asset, modelFile), templates = templatesOf(scene);
  let entry = templates.get(key);
  if (!entry) {
    const created: TemplateEntry = { loaded: loadNativeModelTemplate(scene, bytes), template: null, leases: 0 };
    created.loaded.then(template => { created.template = template; }, () => { if (templates.get(key) === created) templates.delete(key); });
    templates.set(key, created);
    entry = created;
  }
  const leased = entry;
  leased.leases += 1;
  let released = false;
  const release = () => {
    if (released) return;
    released = true; leased.leases -= 1;
    if (leased.leases > 0) return;
    if (templates.get(key) === leased) templates.delete(key);
    if (leased.template) leased.template.container.dispose();
    else leased.loaded.then(template => template.container.dispose(), () => {});
  };
  try {
    const template = await leased.loaded;
    signal.throwIfAborted();
    return { template, release };
  } catch (error) { release(); throw error; }
}

export function instantiateNativeModel(template: NativeModelTemplate): { readonly entries: InstantiatedEntries; readonly nodes: NativeModelNodes } {
  const source = template.container;
  const entries = source.instantiateModelsToScene(name => name, false, { doNotInstantiate: true });
  try {
    const owned = entries.rootNodes.flatMap(root => [root, ...root.getDescendants(false)]);
    const meshes = owned.filter((node): node is AbstractMesh => node instanceof AbstractMesh);
    const transformNodes = owned.filter((node): node is TransformNode => node instanceof TransformNode && !(node instanceof AbstractMesh));
    if (entries.skeletons.length !== source.skeletons.length || entries.animationGroups.length !== source.animationGroups.length ||
      entries.animationGroups.some((group, index) => group.name !== source.animationGroups[index]!.name)) {
      throw new Error("Native model instance differs from its template rigs or clips.");
    }
    source.skeletons.forEach((skeleton, skeletonIndex) => {
      const clone = entries.skeletons[skeletonIndex]!;
      skeleton.bones.forEach((bone, boneIndex) => {
        const joint = bone.getTransformNode(), clonedJoint = clone.bones[boneIndex]?.getTransformNode();
        if (joint && clonedJoint && clonedJoint !== joint) clonedJoint._internalMetadata = joint._internalMetadata;
      });
    });
    const ownedTargets = new Set<unknown>(owned);
    if (entries.animationGroups.some(group => group.targetedAnimations.some(({ target }) => !ownedTargets.has(target)))) {
      throw new Error("Native model instance animates a node it does not own.");
    }
    return { entries, nodes: { meshes, transformNodes, skeletons: entries.skeletons, animationGroups: entries.animationGroups } };
  } catch (error) { entries.dispose(); throw error; }
}
