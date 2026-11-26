import { seamlessTileIdOf } from "../../shared/seamlessMapIndex";
import type { SourcePosition } from "../../world/sourceFrame";

export function seamlessTableTileId(position: SourcePosition, loadedTileIds: ReadonlySet<string>): string | null {
  const tileId = seamlessTileIdOf(position.x, position.y);
  return loadedTileIds.has(tileId) ? tileId : null;
}

export function currentSeamlessTileId(position: SourcePosition, readyTileIds: ReadonlySet<string>, receivingTileId: string): string {
  return seamlessTableTileId(position, readyTileIds) ?? receivingTileId;
}
