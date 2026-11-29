import type { NativeWindowBoundEntities } from "../../../src/ui/nativeWindows/nativeWindowRenderer";
import type { WorldEntity } from "../../../src/world/worldTypes";

export function boundLocalPlayerOnly(localPlayer: WorldEntity | null): NativeWindowBoundEntities {
  return { localPlayer, selectedTarget: null };
}
