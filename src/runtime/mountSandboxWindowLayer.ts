import type { EntityRegistry } from "../entities/EntityRegistry";
import { createNativeWindowLayer, type NativeWindowLayer } from "../ui/nativeWindows/nativeWindowLayer";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";

export interface MountedSandboxWindowLayer {
  readonly layer: NativeWindowLayer;
  release(): void;
}

export type SandboxWindowEntitySource = Pick<EntityRegistry, "localPlayer" | "selectedEntity" | "onSelectionChange">;

export function mountSandboxWindowLayer(interfaceRoot: HTMLElement, adapter: Pick<GameWorldAdapter, "subscribe">,
  entitySource: SandboxWindowEntitySource): MountedSandboxWindowLayer {
  const host = document.createElement("div");
  host.style.position = "absolute";
  host.style.inset = "0";
  interfaceRoot.prepend(host);
  const layer = createNativeWindowLayer(host, () => ({ localPlayer: entitySource.localPlayer, selectedTarget: entitySource.selectedEntity }));
  const unsubscribeAdapter = adapter.subscribe(event => { if (event.type === "update") layer.refresh(); });
  const unsubscribeSelection = entitySource.onSelectionChange(() => layer.refresh());
  let released = false;
  return {
    layer,
    release: () => {
      if (released) return;
      released = true;
      unsubscribeAdapter();
      unsubscribeSelection();
      layer.dispose();
      host.remove();
    },
  };
}
