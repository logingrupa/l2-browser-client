export type PawnLinkedSkeletalMeshRead =
  | { readonly status: "none" }
  | { readonly status: "linked"; readonly itemIds: readonly number[] }
  | { readonly status: "unresolved"; readonly reasons: readonly string[] };

export const noLinkedSkeletalMesh: PawnLinkedSkeletalMeshRead = { status: "none" };

export const linkedSkeletalMeshEquipmentReadPendingReason = "linked-skeletal-mesh-equipment-read-pending";

export function linkedSkeletalMeshOfItem(itemId: number): PawnLinkedSkeletalMeshRead {
  return { status: "linked", itemIds: [itemId] };
}

export function unresolvedLinkedSkeletalMesh(reason: string): PawnLinkedSkeletalMeshRead {
  return { status: "unresolved", reasons: [reason] };
}

export function combineLinkedSkeletalMeshReads(reads: readonly PawnLinkedSkeletalMeshRead[]): PawnLinkedSkeletalMeshRead {
  const itemIds = [...new Set(reads.flatMap(read => read.status === "linked" ? read.itemIds : []))];
  if (itemIds.length > 0) return { status: "linked", itemIds };
  const reasons = [...new Set(reads.flatMap(read => read.status === "unresolved" ? read.reasons : []))];
  return reasons.length > 0 ? { status: "unresolved", reasons } : noLinkedSkeletalMesh;
}
