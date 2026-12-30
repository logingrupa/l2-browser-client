export interface TileCollisionChunkGap {
  readonly chunkId: string;
  readonly reason: string;
}

export interface TileCollisionLoad {
  readonly tileId: string;
  readonly residentCellIds: readonly string[];
  readonly chunkGaps: readonly TileCollisionChunkGap[];
  readonly placementIdByExportIndex: ReadonlyMap<number, string>;
}
