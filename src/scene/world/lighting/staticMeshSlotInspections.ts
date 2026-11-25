export type StaticMeshSlotStatus = "library-compiled" | "library-diagnostic" | "program-gap";

export interface StaticMeshSlotInspection {
  readonly sourceObject: string | null;
  readonly status: StaticMeshSlotStatus;
  readonly programMaterialId: string | null;
  readonly reasons: readonly string[];
  readonly meshes: number;
}

const compareSourceObjects = (left: string | null, right: string | null) =>
  left === right ? 0 : left === null ? -1 : right === null ? 1 : left.toLowerCase() < right.toLowerCase() ? -1 : 1;

export function slotInspections(slots: readonly Omit<StaticMeshSlotInspection, "meshes">[]): StaticMeshSlotInspection[] {
  const bySourceObject = new Map<string, StaticMeshSlotInspection>();
  for (const slot of slots) {
    const key = slot.sourceObject?.toLowerCase() ?? "";
    const listed = bySourceObject.get(key);
    bySourceObject.set(key, listed ? { ...listed, meshes: listed.meshes + 1 }
      : { sourceObject: slot.sourceObject, status: slot.status, programMaterialId: slot.programMaterialId, reasons: slot.reasons, meshes: 1 });
  }
  return [...bySourceObject.values()].sort((left, right) => compareSourceObjects(left.sourceObject, right.sourceObject));
}

export function countReasons(reasons: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const reason of reasons) counts[reason] = (counts[reason] ?? 0) + 1;
  return counts;
}
