import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { InstantiatedEntries } from "@babylonjs/core/assetContainer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Node } from "@babylonjs/core/node";
import type { AssetPackage } from "../package/readAssetPackage";
import { createNativeClipPlayback, type NativeClipPlayback } from "../package/nativeClipPlayback";
import { instantiateNativeModel, leaseNativeModelTemplate, type NativeModelNodes } from "./nativeModelTemplates";
import { loadNativeMaterial } from "../../materials/ue2/babylon/loadNativeMaterial";
import { FOG_DISABLED, type FogState } from "../../materials/ue2/babylon/material";
import { sceneViewFogFor } from "../../scene/world/sceneViewFog";
import { readGlbSkinUsage, readRetainedGlbBoneIdentity } from "./nativeGlbBoneIdentity";
import { readActorModelSlotSourceObjects, type ActorMaterialPrograms } from "./actorMaterialPrograms";
import { bindSkeletalSlotMaterials, type SkeletalSlotLighting, type SkeletalSlotMaterialBinding } from "./nativeSkeletalMaterials";
import { readMeshSectionKinds } from "./nativeSectionKinds";
import { createSkinnedActorLightingDrive, type SkinnedActorLightingDrive } from "./skinnedActorLightingDrive";
import { resolveSkinnedActorLightingProfile } from "../../scene/world/lighting/skinnedActorLightingProfile";
import type { SkinnedActorPose } from "../../scene/world/lighting/skinnedActorLightSlots";
import { worldPositionToSource } from "../../world/sourceFrame";
import { sourcePacedClipPlay, type ActorClipPacing } from "../../animation/actorClipPlayback";

interface NativeModel {
  readonly nodes: NativeModelNodes;
  readonly root: TransformNode;
  readonly clips: ReadonlyMap<string, { index: number; duration: number }>;
  readonly parts: ReadonlyMap<string, readonly AbstractMesh[]>;
  readonly slotMaterials: SkeletalSlotMaterialBinding;
  playback?: NativeClipPlayback;
  dispose(): void;
}

export interface NativeActorClock {
  readonly clip: string | null;
  readonly mode: "loop" | "once";
  readonly elapsedSeconds: number;
  readonly durationSeconds: number;
  readonly playing: boolean;
  readonly completed: boolean;
}

export interface NativeBoneAnchorInspection {
  readonly sourceObject: string;
  readonly boneName: string;
  readonly status: "ready" | "ownership-lost" | "disposed";
  readonly ownershipIntact: boolean;
  readonly gltfMeshPointer: string;
  readonly gltfMeshNodePointer: string;
  readonly gltfSkinPointer: string;
  readonly gltfNodePointer: string;
  readonly jointIndex: number;
  readonly anchorId: string;
  readonly anchorUniqueId: number;
  readonly linkedNodeId: string;
  readonly linkedNodeUniqueId: number;
  readonly baseModelRootId: string;
  readonly baseModelRootUniqueId: number;
  readonly anchorLocalMatrix: readonly number[] | null;
  readonly anchorWorldMatrix: readonly number[] | null;
  readonly linkedJointWorldMatrix: readonly number[] | null;
  readonly baseModelRootWorldMatrix: readonly number[] | null;
  readonly attachedMeshNames: readonly string[];
  readonly clock: NativeActorClock & { readonly timeSeconds: number };
}

export interface NativeBoneAnchorView {
  readonly root: TransformNode;
  isValid(): boolean;
}

export interface NativeBoneAnchor extends NativeBoneAnchorView {
  inspection(): NativeBoneAnchorInspection;
  dispose(): void;
}

export type ArmorPartBinding = { readonly status: "bound" } | { readonly status: "gap"; readonly reason: string };

interface BoundArmorPart {
  readonly model: NativeModel | null;
  readonly armorSourceObject: string | null;
}

interface BodySkinZero {
  readonly skeleton: Skeleton;
  readonly jointCount: number;
  readonly meshParent: TransformNode;
}

export const armorMeshOriginDiffersFromBodySkinReasonPrefix = "armor-mesh-origin-differs-from-body-skin:";
export const armorPartRawBoneIndexRule = "0x106c5070 builds one set of skinning matrices from the character, its animated bones times the inverse"
  + " reference pose of its body mesh, and each armor vertex selects a matrix by its stored raw bone index; the armor's own bone names, count and"
  + " reference pose are never read (EQ-3 q1 894886cc); the served armor GLB keeps that raw index in _L2_NATIVE_JOINTS with its float weights in"
  + " _L2_NATIVE_WEIGHTS, and body skin 0 carries the inverse reference pose of the body mesh within 1e-5 (46-armor-raw-bone-index-check.md),"
  + " so armor joint i skins with body skin 0 bone i, never by joint name and never through JOINTS_0 and WEIGHTS_0; an armor mesh placed by another"
  + ` mesh origin than body skin 0 keeps the default with ${armorMeshOriginDiffersFromBodySkinReasonPrefix}<armor object>`;

const bodySkinIndex = 0;
const servedArmorSkinIndex = 0;
const withoutViewFog = () => {};

function worldMatrixThroughAncestors(node: TransformNode): Matrix {
  const ancestors: TransformNode[] = [];
  for (let current: Node | null = node; current instanceof TransformNode; current = current.parent) ancestors.unshift(current);
  for (const ancestor of ancestors) ancestor.computeWorldMatrix(true);
  return node.getWorldMatrix().clone();
}

function gltfPointers(node: TransformNode): readonly string[] {
  const pointers: unknown = node._internalMetadata?.gltf?.pointers;
  return Array.isArray(pointers) ? pointers.filter((pointer): pointer is string => typeof pointer === "string") : [];
}

async function loadModel(scene: Scene, asset: AssetPackage, parent: TransformNode, materialPrograms: ActorMaterialPrograms, lighting: SkeletalSlotLighting,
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

export class NativeActor {
  readonly root: TransformNode;
  private readonly lifetime = new AbortController();
  private readonly armorParts = new Map<string, BoundArmorPart>();
  private readonly pendingArmorParts = new Map<string, AbortController>();
  private bodySkinZero: BodySkinZero | undefined;
  private readonly boneAnchors = new Set<NativeBoneAnchor>();
  private currentClip: string | undefined;
  private currentMode: "loop" | "once" = "loop";
  private currentPacing: ActorClipPacing = sourcePacedClipPlay;
  private tweenRemainingSeconds = 0;
  private disposed = false;
  private fog: FogState = FOG_DISABLED;
  private releaseViewFog: () => void = withoutViewFog;

  private constructor(private readonly scene: Scene, private readonly asset: AssetPackage, private readonly materialPrograms: ActorMaterialPrograms,
    private readonly lighting: SkinnedActorLightingDrive, private readonly base: NativeModel, root: TransformNode) {
    this.root = root;
    base.root.setEnabled(true);
  }

  static async create(scene: Scene, asset: AssetPackage, materialPrograms: ActorMaterialPrograms, signal: AbortSignal): Promise<NativeActor> {
    let created: NativeActor | undefined;
    const lighting = createSkinnedActorLightingDrive(scene, resolveSkinnedActorLightingProfile({}), () => created?.sourcePose() ?? null);
    created = await NativeActor.load(scene, asset, materialPrograms, lighting, signal);
    return created;
  }

  async createAttachedActor(asset: AssetPackage, signal: AbortSignal): Promise<NativeActor> {
    if (this.disposed) throw new Error("Cannot attach a model to a disposed native actor.");
    return NativeActor.load(this.scene, asset, this.materialPrograms, this.lighting, signal);
  }

  private static async load(scene: Scene, asset: AssetPackage, materialPrograms: ActorMaterialPrograms, lighting: SkinnedActorLightingDrive,
    signal: AbortSignal): Promise<NativeActor> {
    const root = new TransformNode("Native actor", scene);
    root.id = `native-actor:${root.uniqueId}`;
    try {
      const base = await loadModel(scene, asset, root, materialPrograms, lighting.slotLighting, signal);
      const actor = new NativeActor(scene, asset, materialPrograms, lighting, base, root);
      actor.releaseViewFog = sceneViewFogFor(scene)?.observeFog(fog => actor.setFog(fog)) ?? withoutViewFog;
      return actor;
    } catch (error) { root.dispose(); throw error; }
  }

  get clips(): readonly { name: string; durationSeconds: number }[] {
    return [...this.base.clips].map(([name, clip]) => ({ name, durationSeconds: clip.duration }));
  }

  private models(): NativeModel[] {
    return [this.base, ...[...this.armorParts.values()].flatMap(part => part.model ? [part.model] : [])];
  }

  ownedMeshes(): readonly AbstractMesh[] {
    return this.disposed ? [] : this.models().flatMap(model => model.nodes.meshes);
  }

  private start(name: string, mode: "loop" | "once"): void {
    const base = this.base, clip = base.clips.get(name);
    if (!clip) throw new Error(`Native part has no exact clip ${name}.`);
    base.playback?.pause();
    base.playback = createNativeClipPlayback(base.nodes.animationGroups[clip.index]!, clip.duration, mode);
    base.playback.seek(0);
    base.playback.play();
  }

  play(name: string, mode: "loop" | "once", restart = true, pacing: ActorClipPacing = sourcePacedClipPlay): void {
    if (this.disposed) return;
    if (!(Number.isFinite(pacing.rate) && pacing.rate > 0 && Number.isFinite(pacing.tweenSeconds) && pacing.tweenSeconds >= 0)) {
      throw new Error("Native clip rate must be finite and positive and its tween finite and non-negative.");
    }
    if (!this.base.clips.has(name)) throw new Error(`Native part has no exact clip ${name}.`);
    if (restart || this.currentClip !== name || this.currentMode !== mode) {
      this.currentClip = name; this.currentMode = mode; this.currentPacing = pacing; this.tweenRemainingSeconds = pacing.tweenSeconds;
      this.start(name, mode);
    } else this.base.playback?.play();
  }

  get playRate(): number { return this.currentPacing.rate; }

  setPlayRate(rate: number): void {
    if (!(Number.isFinite(rate) && rate > 0)) throw new Error("Native clip rate must be finite and positive.");
    this.currentPacing = { ...this.currentPacing, rate };
  }

  setFog(fog: FogState): void {
    this.fog = fog;
    for (const model of this.models()) model.slotMaterials.setFog(fog);
  }

  pause(): void { this.base.playback?.pause(); }
  seek(timeSeconds: number): void { this.base.playback?.seek(timeSeconds); }
  update(deltaSeconds: number): void {
    if (this.disposed) return;
    const tweenSpentSeconds = this.base.playback?.playing ? Math.min(this.tweenRemainingSeconds, deltaSeconds) : 0;
    this.tweenRemainingSeconds -= tweenSpentSeconds;
    const clipSeconds = (deltaSeconds - tweenSpentSeconds) * this.currentPacing.rate;
    this.base.playback?.advance(clipSeconds);
  }

  clock(): NativeActorClock {
    const playback = this.base.playback;
    return { clip: this.currentClip ?? null, mode: this.currentMode, elapsedSeconds: playback?.elapsedSeconds ?? 0,
      durationSeconds: playback?.durationSeconds ?? 0, playing: playback?.playing ?? false, completed: playback?.completed ?? false };
  }

  private sourcePose(): SkinnedActorPose | null {
    const rootBone = this.base.nodes.skeletons[0]?.bones[0]?.getTransformNode();
    if (!rootBone || this.disposed) return null;
    const location = worldPositionToSource(this.root.getAbsolutePosition()), rootBoneOrigin = worldPositionToSource(rootBone.getAbsolutePosition());
    return { location: [location.x, location.y, location.z], rootBoneOrigin: [rootBoneOrigin.x, rootBoneOrigin.y, rootBoneOrigin.z] };
  }

  measureBounds() {
    for (const model of this.models()) {
      for (const skeleton of model.nodes.skeletons) { skeleton.computeAbsoluteMatrices(true); skeleton.prepare(); }
      for (const mesh of model.nodes.meshes) if (mesh.getTotalVertices()) { mesh.computeWorldMatrix(true); mesh.refreshBoundingInfo({ applySkeleton: true }); }
    }
    return this.root.getHierarchyBoundingVectors(true);
  }

  private originalPart(sourceObject: string): readonly AbstractMesh[] {
    const assembly: unknown = this.asset.manifest.source.assembly;
    const members = Array.isArray(assembly) ? assembly : [this.asset.manifest.source.object];
    if (!members.includes(sourceObject)) throw new Error("Equipment does not replace a declared native body part.");
    const name = sourceObject.split(".").at(-1);
    if (members.filter(member => typeof member === "string" && member.split(".").at(-1) === name).length !== 1) throw new Error("Native body part source identity is ambiguous.");
    const meshes = name ? this.base.parts.get(name) : undefined;
    if (!meshes?.length) throw new Error("Native body part identity is missing or ambiguous in the loaded model.");
    return meshes;
  }

  createBoneAnchor(sourceObject: string, boneName: string): NativeBoneAnchor {
    if (this.disposed || this.root.isDisposed() || this.scene.isDisposed) throw new Error("Cannot attach to a disposed native actor.");
    if (!boneName) throw new Error("A native bone anchor requires an exact bone name.");
    const primitives = this.originalPart(sourceObject);
    const skeleton = primitives[0]!.skeleton;
    if (!skeleton || !this.base.nodes.skeletons.includes(skeleton) || primitives.some(mesh => mesh.isDisposed() || mesh.skeleton !== skeleton)) {
      throw new Error("Native body part does not have one unique owned skeleton.");
    }
    const matches = skeleton.bones.filter(bone => bone.name === boneName);
    if (matches.length !== 1) throw new Error("Native bone name is missing or ambiguous in the loaded skeleton.");
    const bone = matches[0]!, linked = bone.getTransformNode(), binding = readRetainedGlbBoneIdentity(this.asset, sourceObject, boneName);
    const ownedNodes = [...this.base.nodes.transformNodes, ...this.base.nodes.meshes];
    const linkedOwned = () => !!linked && !linked.isDisposed() && linked.getScene() === this.scene && ownedNodes.includes(linked)
      && linked.isDescendantOf(this.base.root) && this.base.root.parent === this.root && bone.getTransformNode() === linked;
    if (!linked || !linkedOwned() || bone.getIndex() !== binding.jointIndex ||
      gltfPointers(linked).filter(pointer => /^\/nodes\/\d+$/.test(pointer)).join() !== binding.gltfNodePointer ||
      ownedNodes.filter(node => gltfPointers(node).includes(binding.gltfNodePointer)).length !== 1 ||
      primitives.some(mesh => !gltfPointers(mesh).some(pointer => pointer.startsWith(`${binding.gltfMeshPointer}/primitives/`)))) {
      throw new Error("Native bone linked node does not match the owned source hierarchy.");
    }
    const root = new TransformNode(`Native bone anchor: ${sourceObject}:${boneName}`, this.scene);
    root.id = `${this.root.id}:bone-anchor:${root.uniqueId}`;
    root.doNotSerialize = true;
    root.parent = linked;
    let disposed = false;
    const ownsRoot = () => !root.isDisposed() && root.parent === linked;
    const handle: NativeBoneAnchor = {
      root,
      isValid: () => !disposed && !this.disposed && ownsRoot() && linkedOwned(),
      inspection: () => {
        const dead = disposed || this.disposed || root.isDisposed();
        const ownershipIntact = handle.isValid();
        if (ownershipIntact) { this.base.root.computeWorldMatrix(true); linked.computeWorldMatrix(true); root.computeWorldMatrix(true); }
        return { sourceObject, boneName, ...binding, status: dead ? "disposed" : ownershipIntact ? "ready" : "ownership-lost", ownershipIntact,
          anchorId: root.id, anchorUniqueId: root.uniqueId, linkedNodeId: linked.id, linkedNodeUniqueId: linked.uniqueId,
          baseModelRootId: this.base.root.id, baseModelRootUniqueId: this.base.root.uniqueId,
          anchorLocalMatrix: ownershipIntact ? Array.from(root._localMatrix.asArray()) : null,
          anchorWorldMatrix: ownershipIntact ? Array.from(root.getWorldMatrix().asArray()) : null,
          linkedJointWorldMatrix: ownershipIntact ? Array.from(linked.getWorldMatrix().asArray()) : null,
          baseModelRootWorldMatrix: ownershipIntact ? Array.from(this.base.root.getWorldMatrix().asArray()) : null,
          attachedMeshNames: ownershipIntact ? root.getChildMeshes(false).filter(mesh => mesh.getTotalVertices() > 0).map(mesh => mesh.name) : [],
          clock: { ...this.clock(), timeSeconds: this.base.playback?.timeSeconds ?? 0 } };
      },
      dispose: () => {
        if (disposed) return;
        disposed = true; this.boneAnchors.delete(handle);
        const disposeOnlyTheAnchorNodeKeepingRigAndConsumerChildren = true;
        if (ownsRoot()) root.dispose(disposeOnlyTheAnchorNodeKeepingRigAndConsumerChildren);
      },
    };
    this.boneAnchors.add(handle);
    return handle;
  }

  private readBodySkinZero(): BodySkinZero {
    if (this.bodySkinZero) return this.bodySkinZero;
    const usage = readGlbSkinUsage(this.asset, bodySkinIndex);
    const meshes = this.base.nodes.meshes.filter(mesh => mesh.getTotalVertices() > 0
      && gltfPointers(mesh).some(pointer => usage.meshPointers.some(meshPointer => pointer.startsWith(`${meshPointer}/primitives/`))));
    const skeleton = meshes[0]?.skeleton, meshParent = meshes[0]?.parent;
    if (!skeleton || !(meshParent instanceof TransformNode) || meshes.some(mesh => mesh.skeleton !== skeleton || mesh.parent !== meshParent)
      || !this.base.nodes.skeletons.includes(skeleton)) {
      throw new Error(`Native character ${this.asset.manifest.id} glTF skin ${bodySkinIndex} has no one loaded skeleton and mesh parent.`);
    }
    this.bodySkinZero = { skeleton, jointCount: usage.jointCount, meshParent };
    return this.bodySkinZero;
  }

  private setDefaultPartShown(defaultSourceObject: string, shown: boolean): void {
    for (const mesh of this.originalPart(defaultSourceObject)) mesh.setEnabled(shown);
  }

  private replaceArmorPart(defaultSourceObject: string, part: BoundArmorPart | null): void {
    this.pendingArmorParts.get(defaultSourceObject)?.abort();
    this.pendingArmorParts.delete(defaultSourceObject);
    this.armorParts.get(defaultSourceObject)?.model?.dispose();
    if (part) this.armorParts.set(defaultSourceObject, part);
    else this.armorParts.delete(defaultSourceObject);
  }

  restoreDefaultPart(defaultSourceObject: string): void {
    if (this.disposed) return;
    this.originalPart(defaultSourceObject);
    this.replaceArmorPart(defaultSourceObject, null);
    this.setDefaultPartShown(defaultSourceObject, true);
  }

  hideDefaultPart(defaultSourceObject: string): void {
    if (this.disposed) return;
    this.originalPart(defaultSourceObject);
    this.replaceArmorPart(defaultSourceObject, { model: null, armorSourceObject: null });
    this.setDefaultPartShown(defaultSourceObject, false);
  }

  private pointArmorAtBodySkinZero(armor: AssetPackage, model: NativeModel, bodySkin: BodySkinZero): ArmorPartBinding {
    const skinnedMeshes = model.nodes.meshes.filter(mesh => mesh.getTotalVertices() > 0);
    const armorSkeleton = skinnedMeshes[0]?.skeleton;
    if (!armorSkeleton || skinnedMeshes.some(mesh => mesh.skeleton !== armorSkeleton)) {
      throw new Error(`Native armor ${armor.manifest.id} has no one skeleton over every primitive.`);
    }
    const armorJointCount = readGlbSkinUsage(armor, servedArmorSkinIndex).jointCount;
    if (armorJointCount > bodySkin.jointCount) {
      throw new Error(`Native armor ${armor.manifest.id} skins ${armorJointCount} raw bone indices, past the ${bodySkin.jointCount} bones of body skin ${bodySkinIndex}.`);
    }
    if (skinnedMeshes.some(mesh => mesh.metadata?.l2NativeSkinWeights?.applied !== true)) {
      throw new Error(`Native armor ${armor.manifest.id} serves a primitive without _L2_NATIVE_JOINTS and _L2_NATIVE_WEIGHTS.`);
    }
    const bodyMeshOrigin = worldMatrixThroughAncestors(bodySkin.meshParent);
    const armorMeshParents = new Set(skinnedMeshes.map(mesh => mesh.parent));
    for (const parent of armorMeshParents) {
      if (!(parent instanceof TransformNode) || !worldMatrixThroughAncestors(parent).equals(bodyMeshOrigin)) {
        return { status: "gap", reason: `${armorMeshOriginDiffersFromBodySkinReasonPrefix}${armor.manifest.source.object}` };
      }
    }
    for (const mesh of skinnedMeshes) mesh.skeleton = bodySkin.skeleton;
    for (const bone of armorSkeleton.bones) bone.getTransformNode()?.dispose(true);
    for (const group of model.nodes.animationGroups) group.dispose();
    armorSkeleton.dispose();
    return { status: "bound" };
  }

  async bindArmorPartByRawIndex(defaultSourceObject: string, armor: AssetPackage): Promise<ArmorPartBinding> {
    if (this.disposed) throw new Error("Cannot bind armor to a disposed native actor.");
    this.originalPart(defaultSourceObject);
    const bodySkin = this.readBodySkinZero();
    this.pendingArmorParts.get(defaultSourceObject)?.abort();
    const request = new AbortController(); this.pendingArmorParts.set(defaultSourceObject, request);
    const signal = AbortSignal.any([request.signal, this.lifetime.signal]);
    let candidate: NativeModel | undefined;
    try {
      candidate = await loadModel(this.scene, armor, this.root, this.materialPrograms, this.lighting.slotLighting, signal);
      signal.throwIfAborted();
      const binding = this.pointArmorAtBodySkinZero(armor, candidate, bodySkin);
      if (binding.status === "gap") return binding;
      candidate.slotMaterials.setFog(this.fog);
      const bound: NativeModel = { ...candidate, nodes: { meshes: candidate.nodes.meshes,
        transformNodes: candidate.nodes.transformNodes.filter(node => !node.isDisposed()), skeletons: [], animationGroups: [] } };
      this.replaceArmorPart(defaultSourceObject, { model: bound, armorSourceObject: armor.manifest.source.object });
      bound.root.setEnabled(true);
      this.setDefaultPartShown(defaultSourceObject, false);
      candidate = undefined;
      return binding;
    } finally {
      candidate?.dispose();
      if (this.pendingArmorParts.get(defaultSourceObject) === request) this.pendingArmorParts.delete(defaultSourceObject);
    }
  }

  snapshot() {
    const clock = this.base.playback;
    return { id: this.asset.manifest.id, clip: this.currentClip ?? null, mode: this.currentMode,
      timeSeconds: clock?.timeSeconds ?? 0, durationSeconds: clock?.durationSeconds ?? 0,
      playing: clock?.playing ?? false, completed: clock?.completed ?? false, unitScale: this.root.scaling.asArray(),
      armorParts: [...this.armorParts].map(([defaultSourceObject, part]) => ({ defaultSourceObject, armorSourceObject: part.armorSourceObject })),
      parts: this.models().flatMap(model => model.nodes.meshes.filter(mesh => mesh.getTotalVertices()).map(mesh => ({
        name: mesh.name, enabled: mesh.isEnabled(), material: mesh.material?.name ?? null,
        bones: mesh.skeleton?.bones.length ?? 0, nativeSkin: mesh.metadata?.l2NativeSkinWeights ?? null,
      }))),
      slotMaterials: this.models().flatMap(model => model.slotMaterials.slots),
      materialFrameUndrivenSlotCount: this.models().reduce((count, model) => count + model.slotMaterials.slots.filter(slot => slot.materialFrame?.driven === false).length, 0),
      lighting: this.lighting.inspection(),
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true; this.lifetime.abort(); this.releaseViewFog();
    for (const anchor of [...this.boneAnchors]) anchor.dispose();
    for (const request of this.pendingArmorParts.values()) request.abort();
    this.pause(); for (const model of this.models()) model.dispose();
    this.armorParts.clear(); this.pendingArmorParts.clear(); this.root.dispose();
  }
}
