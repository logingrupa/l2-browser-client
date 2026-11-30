import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { readTileCatalogRecord } from "../../../src/assets/native/nativeCatalogRecords";
import { nativeTileCollisionCellId } from "../../../src/scene/world/movement/nativeTileCollisionCellId";
import { nativeFlameSourceMesh } from "../../../src/scene/world/nativeFlameGraphContract";
import { parseNativeTileChunkManifest } from "../../../src/scene/world/nativeTileChunkManifest";
import { readServedCatalog, type ServedStartTile } from "./servedSandboxRecords";

export const framedTileFlamePlacementId = "interlude:20_20.StaticMeshActor1495";

export function servedTileFlameCounts(startTile: ServedStartTile): {
  readonly placementCount: number;
  readonly placementIds: readonly string[];
} {
  const placementIds = startTile.placements.filter(placement => placement.sourceMesh === nativeFlameSourceMesh).map(placement => placement.id);
  return { placementCount: placementIds.length, placementIds };
}

export function servedFlameCountsForResidency(admittedTileIds: readonly string[], loadedCellIds: readonly string[]): {
  readonly declaredCount: number;
  readonly residentCount: number;
  readonly residentBindingCount: number;
} {
  const catalog = readServedCatalog();
  const loadedCells = new Set(loadedCellIds);
  let declaredCount = 0;
  let residentCount = 0;
  for (const tileId of new Set(admittedTileIds)) {
    const record = catalog.tiles.map(readTileCatalogRecord).find(tile => tile.tile === tileId);
    if (record === undefined) throw new Error(`Admitted tile ${tileId} is absent from the served catalog.`);
    const tile = JSON.parse(readFileSync(resolve("public", record.manifest.slice(1)), "utf8")) as {
      readonly chunks: readonly { readonly chunkId: string; readonly manifest: string }[];
    };
    for (const chunk of tile.chunks) {
      const parsed = parseNativeTileChunkManifest(JSON.parse(readFileSync(resolve("public", chunk.manifest.slice(1)), "utf8")));
      const flameCount = parsed.models.flatMap(model => model.placements).filter(placement => placement.sourceMesh === nativeFlameSourceMesh).length;
      declaredCount += flameCount;
      if (loadedCells.has(nativeTileCollisionCellId(tileId, chunk.chunkId))) residentCount += flameCount;
    }
  }
  return { declaredCount, residentCount, residentBindingCount: residentCount * 2 };
}
