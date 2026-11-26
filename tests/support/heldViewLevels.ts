import type { ViewFrameLevels } from "../../src/scene/world/viewLevelOwnership";

export function heldViewLevels(tileId: string): ViewFrameLevels {
  return { controllerLevelTileId: tileId, levelSwitchUnported: false, volumeLevelSetUnresolved: false, selectDryFogLevelTileId: () => tileId };
}
