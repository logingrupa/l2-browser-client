import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { NativeMaterialInspection } from "../../../materials/ue2/babylon/material";
import { materialRequiresSortingUntracedReason } from "../../../materials/ue2/model/blendTable";
import type { DrawCullMode, SceneCullMode } from "../../../shared/drawCullMode";
import { nativeMatrixDeterminant } from "../bspVisibility/core/nativeViewFrustum";
import { staticMeshActorCullMode, staticMeshSectionCulls, type StaticMeshSectionPass } from "../staticMeshSectionCull";
import { gltfPrimitiveOf } from "./staticMeshGltfPrimitives";

export const staticMeshActorSortCenterUntracedReason = "static-mesh-actor-sort-center-untraced";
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

export interface StaticMeshPlacementCulls {
  readonly sectionsWithoutCulling: readonly boolean[];
  readonly meshesInheritingNoCulling: ReadonlySet<AbstractMesh>;
  readonly reason: string | null;
}

export function staticMeshSlotPassOf(inspected: NativeMaterialInspection): StaticMeshSlotPass | null {
  return inspected.blend === null ? null : { passTwoSided: inspected.blend.twoSided, requiresSorting: inspected.blend.requiresSorting };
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
  return { sectionsWithoutCulling: sections.map(section => section.pass?.passTwoSided ?? false), meshesInheritingNoCulling: new Set(), reason };
}

function sectionsDrawingWithoutCulling(actorCull: SceneCullMode, passes: readonly StaticMeshSectionPass[], withinSortedDistance: boolean): boolean[] {
  const withoutCulling = passes.map(() => false);
  for (const draw of staticMeshSectionCulls(actorCull, passes, withinSortedDistance)) withoutCulling[draw.section] = draw.cull === "none";
  return withoutCulling;
}

function sortingTraced(passes: readonly StaticMeshSlotPass[]): passes is readonly StaticMeshSectionPass[] {
  return passes.every(pass => pass.requiresSorting !== null);
}

function nearOrderReason(actorCull: SceneCullMode, passes: readonly StaticMeshSlotPass[], farOrder: readonly boolean[]): string | null {
  if (passes.every(pass => pass.passTwoSided) || passes.every(pass => !pass.passTwoSided)) return null;
  if (!sortingTraced(passes)) return materialRequiresSortingUntracedReason;
  const nearOrder = sectionsDrawingWithoutCulling(actorCull, passes, true);
  return nearOrder.every((withoutCulling, section) => withoutCulling === farOrder[section]) ? null : staticMeshActorSortCenterUntracedReason;
}

export function resolveStaticMeshPlacementCulls(sections: readonly StaticMeshPlacementSection[], actorCull: SceneCullMode): StaticMeshPlacementCulls {
  const ordered = sectionsInSubmittedOrder(sections);
  if (ordered === null) return isolatedCulls(sections, staticMeshSectionOrderUnjoinedReason);
  const passes = ordered.flatMap(section => section.pass === null ? [] : [section.pass]);
  if (passes.length !== ordered.length) return isolatedCulls(ordered, staticMeshSectionSlotUncompiledReason);
  const farOrder = sectionsDrawingWithoutCulling(actorCull, passes.map(pass => ({ passTwoSided: pass.passTwoSided, requiresSorting: false })), false);
  return { sectionsWithoutCulling: farOrder, reason: nearOrderReason(actorCull, passes, farOrder),
    meshesInheritingNoCulling: new Set(ordered.flatMap((section, index) => farOrder[index] && !passes[index]!.passTwoSided ? [section.mesh] : [])) };
}

export function staticMeshPlacementSectionCullModes(culls: StaticMeshPlacementCulls, placementMatrix: readonly number[], sceneDeterminant: number): DrawCullMode[] {
  const actorCull = staticMeshActorCullMode(sceneDeterminant, nativeMatrixDeterminant(placementMatrix));
  return culls.sectionsWithoutCulling.map(withoutCulling => withoutCulling ? "none" : actorCull);
}
