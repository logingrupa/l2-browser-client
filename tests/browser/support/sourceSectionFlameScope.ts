import type { ServedStartTile } from "./servedSandboxRecords";

export const sourceFlameMesh = "FX_E_S.Flameset.Default_Flame01";
export const framedSourceFlamePlacementId = "interlude:20_20.StaticMeshActor1495";

export function servedTileFlameCounts(startTile: ServedStartTile): { readonly placementCount: number; readonly bindingCount: number } {
  const placementCount = startTile.placements.filter(placement => placement.sourceMesh === sourceFlameMesh).length;
  return { placementCount, bindingCount: placementCount * 2 };
}
