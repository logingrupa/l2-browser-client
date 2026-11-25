import type { NativeVector3 } from "../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import { drawListPassesWithoutCulling, type SceneCullMode } from "../../shared/drawCullMode";
import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";
import { sceneCullModeOfDeterminant } from "./bspVisibility/core/bspDrawCullMode";

export interface StaticMeshSectionPass {
  readonly passTwoSided: boolean;
  readonly requiresSorting: boolean;
}

export type StaticMeshSectionBucket = 0 | 1;

export interface StaticMeshSectionSlot {
  readonly section: number;
  readonly bucket: StaticMeshSectionBucket;
}

export interface StaticMeshSectionDraw extends StaticMeshSectionSlot {
  readonly withoutCulling: boolean;
}

export const STATIC_MESH_SECTION_SORT_CONSTANTS = {
  sortedDistanceSquared: confirmedInterludeConstantRow("static-mesh-section.sorted-distance-squared", 67108864,
    "RM-37 base-cull.json c2512676 and RM-38 section-bucket.json ddaf2c25 (manifest b770d6aa, verified-static-mesh-sort-inputs-rm38.md); Engine.dll 4dd2f63c 0x1067bf27..0x1067bfa1 subtracts the scene+0x194 eye from the dynActor+0xa8 sphere centre through Core FPlane::operator- 0x1010d8b0 (f32 per component), takes Core FVector::SizeSquared 0x1010ca60 ((Y*Y + X*X) + Z*Z, stored and reloaded as f32) and fcomp against 0x108de3ac = 0x4c800000 with test ah,5 / jp, so only strictly less selects bucket 1"),
} as const;

const f32 = Math.fround;

export function staticMeshActorWithinSortedDistance(sortCenter: NativeVector3, eye: NativeVector3): boolean {
  const x = f32(sortCenter[0] - eye[0]), y = f32(sortCenter[1] - eye[1]), z = f32(sortCenter[2] - eye[2]);
  return f32(y * y + x * x + z * z) < STATIC_MESH_SECTION_SORT_CONSTANTS.sortedDistanceSquared.value;
}

export function staticMeshActorCullMode(sceneDeterminant: number, actorDeterminant: number): SceneCullMode {
  return sceneCullModeOfDeterminant(sceneDeterminant * actorDeterminant);
}

export function staticMeshSectionDrawOrder(sections: readonly Pick<StaticMeshSectionPass, "requiresSorting">[], withinSortedDistance: boolean): StaticMeshSectionSlot[] {
  const slots = sections.map((pass, section): StaticMeshSectionSlot => ({ section, bucket: withinSortedDistance && pass.requiresSorting ? 1 : 0 }));
  return [...slots.filter(slot => slot.bucket === 0), ...slots.filter(slot => slot.bucket === 1)];
}

export function staticMeshSectionDraws(sections: readonly StaticMeshSectionPass[], withinSortedDistance: boolean): StaticMeshSectionDraw[] {
  const order = staticMeshSectionDrawOrder(sections, withinSortedDistance);
  const withoutCulling = drawListPassesWithoutCulling(false, order.map(slot => sections[slot.section]!.passTwoSided));
  return order.map((slot, position) => ({ ...slot, withoutCulling: withoutCulling[position]! }));
}
