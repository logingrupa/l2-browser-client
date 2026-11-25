import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { NativeVector3 } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { NativeMaterialInspection } from "../../../materials/ue2/babylon/material";
import { materialRequiresSortingInputUnreadReason } from "../../../materials/ue2/model/materialRequiresSorting";
import { passCullMode, type DrawCullMode } from "../../../shared/drawCullMode";
import { nativeMatrixDeterminant } from "../bspVisibility/core/nativeViewFrustum";
import { staticMeshActorCullMode, staticMeshSectionDraws, type StaticMeshSectionPass } from "../staticMeshSectionCull";
import type { StaticMeshHardwareReceivers } from "./decodeStaticMeshHardwareReceivers";
import { gltfPrimitiveOf } from "./staticMeshGltfPrimitives";
import type { StagedLightingInput } from "./stagedLightingInput";

export const staticMeshActorSortSphereUnstagedReason = "static-mesh-actor-sort-sphere-unstaged";
export const staticMeshSectionOrderUnjoinedReason = "static-mesh-section-order-unjoined";
export const staticMeshSectionSlotUncompiledReason = "static-mesh-section-slot-uncompiled";

export interface StaticMeshSlotPass {
  readonly passTwoSided: boolean;
  readonly requiresSorting: boolean | null;
}

export interface StaticMeshPlacementSection {
  readonly mesh: AbstractMesh;
  readonly pass: StaticMeshSlotPass | null;
}

export interface StaticMeshSectionCullOrder {
  readonly sectionsWithoutCulling: readonly boolean[];
  readonly meshesInheritingNoCulling: ReadonlySet<AbstractMesh>;
}

export interface StaticMeshSortedSectionCulls {
  readonly sortCenter: NativeVector3;
  readonly order: StaticMeshSectionCullOrder;
}

export interface StaticMeshPlacementCulls {
  readonly far: StaticMeshSectionCullOrder;
  readonly sorted: StaticMeshSortedSectionCulls | null;
  readonly reason: string | null;
}

export function staticMeshSlotPassOf(inspected: NativeMaterialInspection): StaticMeshSlotPass | null {
  return inspected.blend === null ? null : { passTwoSided: inspected.blend.twoSided, requiresSorting: inspected.blend.requiresSorting };
}

export function staticMeshActorSortCenter(receivers: StagedLightingInput<StaticMeshHardwareReceivers>, exportIndex: number): NativeVector3 | null {
  if (receivers.status !== "staged") return null;
  const receiver = receivers.value.receivers.get(exportIndex);
  return receiver ? [receiver.sphere[0], receiver.sphere[1], receiver.sphere[2]] : null;
}

function sectionsInSubmittedOrder(sections: readonly StaticMeshPlacementSection[]): StaticMeshPlacementSection[] | null {
  if (sections.length <= 1) return [...sections];
  const keyed = sections.flatMap(section => {
    const primitive = gltfPrimitiveOf(section.mesh);
    return primitive === null ? [] : [{ section, primitive }];
  });
  if (keyed.length !== sections.length) return null;
  return keyed.sort((left, right) => left.primitive.mesh - right.primitive.mesh || left.primitive.primitive - right.primitive.primitive).map(entry => entry.section);
}

function isolatedCulls(sections: readonly StaticMeshPlacementSection[], reason: string): StaticMeshPlacementCulls {
  return { far: { sectionsWithoutCulling: sections.map(section => section.pass?.passTwoSided ?? false), meshesInheritingNoCulling: new Set() }, sorted: null, reason };
}

function sectionCullOrder(ordered: readonly StaticMeshPlacementSection[], passes: readonly StaticMeshSectionPass[], withinSortedDistance: boolean): StaticMeshSectionCullOrder {
  const sectionsWithoutCulling = passes.map(() => false);
  for (const draw of staticMeshSectionDraws(passes, withinSortedDistance)) sectionsWithoutCulling[draw.section] = draw.withoutCulling;
  return { sectionsWithoutCulling,
    meshesInheritingNoCulling: new Set(ordered.flatMap((section, index) => sectionsWithoutCulling[index] && !passes[index]!.passTwoSided ? [section.mesh] : [])) };
}

function sortingTraced(passes: readonly StaticMeshSlotPass[]): passes is readonly StaticMeshSectionPass[] {
  return passes.every(pass => pass.requiresSorting !== null);
}

function sameCulls(left: StaticMeshSectionCullOrder, right: StaticMeshSectionCullOrder): boolean {
  return left.sectionsWithoutCulling.every((withoutCulling, section) => withoutCulling === right.sectionsWithoutCulling[section]);
}

export function resolveStaticMeshPlacementCulls(sections: readonly StaticMeshPlacementSection[], sortCenter: NativeVector3 | null): StaticMeshPlacementCulls {
  const ordered = sectionsInSubmittedOrder(sections);
  if (ordered === null) return isolatedCulls(sections, staticMeshSectionOrderUnjoinedReason);
  const passes = ordered.flatMap(section => section.pass === null ? [] : [section.pass]);
  if (passes.length !== ordered.length) return isolatedCulls(ordered, staticMeshSectionSlotUncompiledReason);
  const far = sectionCullOrder(ordered, passes.map(pass => ({ passTwoSided: pass.passTwoSided, requiresSorting: false })), false);
  if (passes.every(pass => pass.passTwoSided) || passes.every(pass => !pass.passTwoSided)) return { far, sorted: null, reason: null };
  if (!sortingTraced(passes)) return { far, sorted: null, reason: materialRequiresSortingInputUnreadReason };
  const near = sectionCullOrder(ordered, passes, true);
  if (sameCulls(near, far)) return { far, sorted: null, reason: null };
  if (sortCenter === null) return { far, sorted: null, reason: staticMeshActorSortSphereUnstagedReason };
  return { far, sorted: { sortCenter, order: near }, reason: null };
}

export function staticMeshPlacementCullOrder(culls: StaticMeshPlacementCulls, withinSortedDistance: boolean): StaticMeshSectionCullOrder {
  return withinSortedDistance && culls.sorted !== null ? culls.sorted.order : culls.far;
}

export function staticMeshPlacementSectionCullModes(order: StaticMeshSectionCullOrder, placementMatrix: readonly number[], sceneDeterminant: number): DrawCullMode[] {
  const actorCull = staticMeshActorCullMode(sceneDeterminant, nativeMatrixDeterminant(placementMatrix));
  return order.sectionsWithoutCulling.map(withoutCulling => passCullMode(actorCull, withoutCulling));
}
