import { passCullMode, type DrawCullMode, type SceneCullMode } from "../../shared/drawCullMode";
import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";
import { sceneCullModeOfDeterminant } from "./bspVisibility/core/bspDrawCullMode";

const rm37Evidence = (evidence: string) =>
  `RM-37 base-cull.json c2512676, mixed-replay.json a2f1c6fc, manifest 4b37d380, claim audit verified-shader-two-sided-rm37.md; Engine.dll 4dd2f63c ${evidence}`;

export const STATIC_MESH_SECTION_CULL_CONSTANTS = {
  sortedSectionDistanceSquaredLimit: confirmedInterludeConstantRow("static-mesh.sorted-section-distance-squared-limit", 67108864,
    rm37Evidence("section loop 0x1067bf27..0x1067bfa1 fcomps SizeSquared(actor+0xa8 - scene+0x194) with [0x108de3ac] = 0000804c = 67108864.0 under jp, so a sorting section enters bucket 1 only when strictly nearer")),
} as const;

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
  readonly cull: DrawCullMode;
}

export interface NativePoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export function staticMeshActorCullMode(sceneDeterminant: number, actorDeterminant: number): SceneCullMode {
  return sceneCullModeOfDeterminant(sceneDeterminant * actorDeterminant);
}

export function actorWithinSortedSectionDistance(eye: NativePoint, actorCenter: NativePoint): boolean {
  const x = Math.fround(actorCenter.x - eye.x), y = Math.fround(actorCenter.y - eye.y), z = Math.fround(actorCenter.z - eye.z);
  return x * x + y * y + z * z < STATIC_MESH_SECTION_CULL_CONSTANTS.sortedSectionDistanceSquaredLimit.runtimeDefault;
}

export function staticMeshSectionDrawOrder(sections: readonly Pick<StaticMeshSectionPass, "requiresSorting">[], withinSortedDistance: boolean): StaticMeshSectionSlot[] {
  const slots = sections.map((pass, section): StaticMeshSectionSlot => ({ section, bucket: withinSortedDistance && pass.requiresSorting ? 1 : 0 }));
  return [...slots.filter(slot => slot.bucket === 0), ...slots.filter(slot => slot.bucket === 1)];
}

export function staticMeshSectionCulls(actorCull: SceneCullMode, sections: readonly StaticMeshSectionPass[], withinSortedDistance: boolean): StaticMeshSectionDraw[] {
  let savedCull: DrawCullMode = actorCull;
  return staticMeshSectionDrawOrder(sections, withinSortedDistance).map(slot => {
    savedCull = passCullMode(savedCull, sections[slot.section]!.passTwoSided);
    return { ...slot, cull: savedCull };
  });
}
