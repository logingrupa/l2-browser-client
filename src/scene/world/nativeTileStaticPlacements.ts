import type { NativeTileChunkManifest } from "./nativeTileChunkManifest";

export type StaticPlacementIdOfExport = (tileId: string, exportIndex: number) => string | null;

export const noStaticPlacementIds: StaticPlacementIdOfExport = () => null;

export function staticPlacementIdsByExportIndex(tileId: string, chunks: readonly Pick<NativeTileChunkManifest, "models">[]): ReadonlyMap<number, string> {
  const placementIdByExportIndex = new Map<number, string>();
  for (const placement of chunks.flatMap(chunk => chunk.models.flatMap(model => model.placements))) {
    const listed = placementIdByExportIndex.get(placement.exportIndex);
    if (listed !== undefined && listed !== placement.id) {
      throw new Error(`Native tile ${tileId} lists export ${placement.exportIndex} as both ${listed} and ${placement.id}.`);
    }
    placementIdByExportIndex.set(placement.exportIndex, placement.id);
  }
  return placementIdByExportIndex;
}

export function staticPlacementIdOfTiles(placementIdsOfTile: (tileId: string) => ReadonlyMap<number, string> | undefined): StaticPlacementIdOfExport {
  return (tileId, exportIndex) => placementIdsOfTile(tileId)?.get(exportIndex) ?? null;
}
