import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Observer } from "@babylonjs/core/Misc/observable";
import { createNativeMaterial, type FogState, type MaterialLighting, type NativeMaterial } from "../../materials/ue2/babylon/material";
import type { FixedFunctionActorLights } from "../../environment/model/fixedFunctionActorLighting";
import type { SkinningVertexShaderRegisters } from "../../environment/model/skinningVertexShaderRegisters";
import type { LoadedNativeMaterial } from "../../materials/ue2/babylon/loadNativeMaterial";
import { actorSlotProvenanceAbsentReason, type ActorMaterialPrograms, type ActorModelSlotSourceObjects, type ActorSlotProgramJoin } from "./actorMaterialPrograms";
import { driveActorSlotMaterialFrame, type ActorMaterialFrameInspection, type ActorSlotMaterialFrame } from "./actorMaterialFrameDrive";
import type { ActorSectionKind } from "./nativeSectionKinds";

export type SkeletalSlotStatus = "library-compiled" | "library-diagnostic" | "program-gap";

export type ActorSectionLightingRoute =
  | { readonly route: "skinning-vertex-shader" }
  | { readonly route: "fixed-function" }
  | { readonly route: "unresolved"; readonly reason: string };

export interface SkeletalSlotInspection {
  readonly slot: string;
  readonly sourceObject: string | null;
  readonly status: SkeletalSlotStatus;
  readonly programMaterialId: string | null;
  readonly reasons: readonly string[];
  readonly materialFrame: ActorMaterialFrameInspection | null;
  readonly sectionLighting: ActorSectionLightingRoute;
  readonly meshes: number;
}

export interface SkeletalSlotMaterialBinding {
  readonly slots: readonly SkeletalSlotInspection[];
  setFog(fog: FogState): void;
  dispose(): void;
}

export type SkeletalSlotLighting =
  | { readonly kind: "unlit" }
  | { readonly kind: "actor-lit"; renderedRegisters(): SkinningVertexShaderRegisters; renderedFixedFunctionLights(): FixedFunctionActorLights };

export interface SkeletalSlotMaterialOptions {
  readonly lighting: SkeletalSlotLighting;
  readonly sectionKindOf: (mesh: AbstractMesh) => ActorSectionKind;
  readonly loadProgram: (materialId: string, signal: AbortSignal) => Promise<LoadedNativeMaterial>;
  readonly slotSourceObjects: ActorModelSlotSourceObjects;
  readonly materialPrograms: ActorMaterialPrograms;
}

const gltfMaterialPointerPattern = /^\/materials\/(0|[1-9]\d*)$/;

function gltfMaterialIndex(material: Material): number {
  const pointers: unknown = material._internalMetadata?.gltf?.pointers;
  const indices = (Array.isArray(pointers) ? pointers : []).map(pointer => typeof pointer === "string" ? gltfMaterialPointerPattern.exec(pointer)?.[1] : undefined)
    .filter((index): index is string => index !== undefined);
  if (indices.length !== 1) throw new Error(`Native actor slot ${material.name} has no glTF material index.`);
  return Number(indices[0]);
}

function slotJoin(material: Material, options: SkeletalSlotMaterialOptions, signal: AbortSignal): Promise<ActorSlotProgramJoin> {
  if (options.slotSourceObjects.kind === "absent") return Promise.resolve({ kind: "gap", sourceObject: null, reasons: [actorSlotProvenanceAbsentReason] });
  const index = gltfMaterialIndex(material), sourceObjects = options.slotSourceObjects.sourceObjects;
  if (index >= sourceObjects.length) throw new Error(`Native actor slot ${material.name} is glTF material ${index}, beyond the ${sourceObjects.length} slots of its provenance.`);
  return options.materialPrograms.joinSlot(sourceObjects[index]!, options.slotSourceObjects.exportIndexes[index]!, signal);
}

export interface SkeletalSlotOwner {
  readonly materials: readonly Material[];
  readonly meshes: readonly AbstractMesh[];
}

function drawnSlotMeshes(meshes: readonly AbstractMesh[]): Mesh[] {
  return meshes.map(mesh => {
    if (!(mesh instanceof Mesh)) throw new Error(`Actor slot mesh ${mesh.name} is not a drawn Mesh, so its slot material has no render observer.`);
    return mesh;
  });
}

function observeSlotRenders(scene: Scene, meshes: readonly Mesh[], bindRenderedSlot: () => void): [Mesh, Observer<Mesh>][] {
  let boundRenderId = -1;
  const bindOncePerRender = () => {
    if (scene.getRenderId() === boundRenderId) return;
    boundRenderId = scene.getRenderId();
    bindRenderedSlot();
  };
  return meshes.map(mesh => [mesh, mesh.onBeforeRenderObservable.add(bindOncePerRender)]);
}

const skinningVertexShaderRoute: ActorSectionLightingRoute = { route: "skinning-vertex-shader" };
const fixedFunctionRoute: ActorSectionLightingRoute = { route: "fixed-function" };

export function actorSectionLightingRoute(section: ActorSectionKind): ActorSectionLightingRoute {
  if (section.kind === "smooth") return skinningVertexShaderRoute;
  if (section.kind === "rigid") return fixedFunctionRoute;
  return { route: "unresolved", reason: section.reason };
}

export function actorSectionMaterialLighting(lighting: SkeletalSlotLighting, route: ActorSectionLightingRoute): MaterialLighting {
  if (lighting.kind === "unlit") return "unlit";
  if (route.route === "skinning-vertex-shader") return "skinned-vertex-modulate2x";
  return route.route === "fixed-function" ? "actor-fixed-function-vertex-modulate2x" : "unlit";
}

interface SectionLightingGroup {
  readonly route: ActorSectionLightingRoute;
  readonly meshes: AbstractMesh[];
}

const routeKey = (route: ActorSectionLightingRoute) => route.route === "unresolved" ? `unresolved:${route.reason}` : route.route;

function sectionLightingGroups(users: readonly AbstractMesh[], sectionKindOf: SkeletalSlotMaterialOptions["sectionKindOf"]): SectionLightingGroup[] {
  const groups = new Map<string, SectionLightingGroup>();
  for (const mesh of users) {
    const route = actorSectionLightingRoute(sectionKindOf(mesh)), key = routeKey(route);
    const group = groups.get(key) ?? { route, meshes: [] };
    group.meshes.push(mesh);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function renderedLightingBinder(lighting: SkeletalSlotLighting, materialLighting: MaterialLighting, nativeMaterial: NativeMaterial): (() => void) | null {
  if (lighting.kind === "unlit") return null;
  if (materialLighting === "skinned-vertex-modulate2x") return () => nativeMaterial.setSkinnedLighting(lighting.renderedRegisters());
  if (materialLighting === "actor-fixed-function-vertex-modulate2x") return () => nativeMaterial.setActorFixedFunctionLights(lighting.renderedFixedFunctionLights());
  return null;
}

function renderedSlotBinder(bindLighting: (() => void) | null, materialFrame: ActorSlotMaterialFrame | null): (() => void) | null {
  const bindRenderedFrame = materialFrame?.bindRenderedFrame ?? null;
  if (bindLighting === null && bindRenderedFrame === null) return null;
  return () => {
    bindRenderedFrame?.();
    bindLighting?.();
  };
}

export async function bindSkeletalSlotMaterials(scene: Scene, slotOwner: SkeletalSlotOwner, options: SkeletalSlotMaterialOptions, signal: AbortSignal): Promise<SkeletalSlotMaterialBinding> {
  const created: NativeMaterial[] = [], slots: SkeletalSlotInspection[] = [];
  const renderObservers: [Mesh, Observer<Mesh>][] = [];
  const release = () => {
    for (const [mesh, observer] of renderObservers) mesh.onBeforeRenderObservable.remove(observer);
    renderObservers.length = 0;
    for (const nativeMaterial of created) nativeMaterial.dispose();
  };
  try {
    for (const slotMaterial of [...slotOwner.materials]) {
      const groups = sectionLightingGroups(slotOwner.meshes.filter(mesh => mesh.material === slotMaterial), options.sectionKindOf);
      const join = await slotJoin(slotMaterial, options, signal);
      signal.throwIfAborted();
      if (join.kind === "gap") {
        for (const group of groups) slots.push({ slot: slotMaterial.name, sourceObject: join.sourceObject, status: "program-gap", programMaterialId: null, reasons: join.reasons,
          materialFrame: null, sectionLighting: group.route, meshes: group.meshes.length });
        continue;
      }
      const loaded = await options.loadProgram(join.programMaterialId, signal);
      signal.throwIfAborted();
      for (const group of groups) {
        const materialLighting = actorSectionMaterialLighting(options.lighting, group.route);
        const nativeMaterial = createNativeMaterial(scene, loaded, { lighting: materialLighting });
        const inspection = nativeMaterial.inspect();
        if (inspection.status !== "compiled") {
          nativeMaterial.dispose();
          slots.push({ slot: slotMaterial.name, sourceObject: join.sourceObject, status: "library-diagnostic", programMaterialId: join.programMaterialId,
            reasons: inspection.reasons, materialFrame: null, sectionLighting: group.route, meshes: group.meshes.length });
          continue;
        }
        created.push(nativeMaterial);
        for (const mesh of group.meshes) mesh.material = nativeMaterial.material;
        const materialFrame = loaded.plan.status === "compiled" ? driveActorSlotMaterialFrame(scene, { program: loaded.program, plan: loaded.plan, nativeMaterial }) : null;
        const bindRenderedSlot = renderedSlotBinder(renderedLightingBinder(options.lighting, materialLighting, nativeMaterial), materialFrame);
        if (bindRenderedSlot !== null) renderObservers.push(...observeSlotRenders(scene, drawnSlotMeshes(group.meshes), bindRenderedSlot));
        slots.push({ slot: slotMaterial.name, sourceObject: join.sourceObject, status: "library-compiled", programMaterialId: join.programMaterialId,
          reasons: materialFrame?.inspection.reasons ?? [], materialFrame: materialFrame?.inspection ?? null, sectionLighting: group.route, meshes: group.meshes.length });
      }
    }
  } catch (error) {
    release();
    throw error;
  }
  let disposed = false;
  return {
    slots,
    setFog(fog) { for (const nativeMaterial of created) nativeMaterial.setFog(fog); },
    dispose() {
      if (disposed) return;
      disposed = true;
      release();
    },
  };
}
