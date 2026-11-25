import type { SceneCullMode } from "../../shared/drawCullMode";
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

export function staticMeshActorCullMode(sceneDeterminant: number, actorDeterminant: number): SceneCullMode {
  return sceneCullModeOfDeterminant(sceneDeterminant * actorDeterminant);
}

export function staticMeshSectionDrawOrder(sections: readonly Pick<StaticMeshSectionPass, "requiresSorting">[], withinSortedDistance: boolean): StaticMeshSectionSlot[] {
  const slots = sections.map((pass, section): StaticMeshSectionSlot => ({ section, bucket: withinSortedDistance && pass.requiresSorting ? 1 : 0 }));
  return [...slots.filter(slot => slot.bucket === 0), ...slots.filter(slot => slot.bucket === 1)];
}

export function staticMeshSectionDraws(sections: readonly StaticMeshSectionPass[], withinSortedDistance: boolean): StaticMeshSectionDraw[] {
  let inheritedNoCulling = false;
  return staticMeshSectionDrawOrder(sections, withinSortedDistance).map(slot => {
    inheritedNoCulling ||= sections[slot.section]!.passTwoSided;
    return { ...slot, withoutCulling: inheritedNoCulling };
  });
}
