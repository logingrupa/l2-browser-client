import type { ViewFrameLevels } from "../../src/scene/world/viewLevelOwnership";

export function heldViewLevels(tileId: string): ViewFrameLevels {
  return { controllerLevelTileId: tileId, pawnRenderLevelFlagUnresolved: false, volumeLevelSetUnresolved: false, selectDryFogLevelTileId: () => tileId };
}
