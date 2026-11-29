import type { NativeCatalogIndex } from "../assets/native/nativeCatalogIndex";
import type { DevSection } from "../ui/devSheet/DevSheet";
import { readNativeTableNameIndex } from "../ui/nativeTables/readNativeTableNameIndex";
import { selectedNativeTileIdentity } from "../scene/world/selectedNativeTile";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import { attachSandboxCommandSheet, type SandboxCommandSheetContext } from "./attachSandboxCommandSheet";
import { mountSandboxWindowLayer, type SandboxWindowEntitySource } from "./mountSandboxWindowLayer";
import { createSandboxRuntimeActions, type SandboxRuntimeActionsOptions } from "./sandboxRuntimeActions";

export interface NativeSliceSandboxContext {
  readonly interfaceRoot: HTMLElement;
  readonly section: DevSection;
  readonly adapter: Pick<GameWorldAdapter, "subscribe" | "dispatch">;
  readonly registry: SandboxWindowEntitySource & { readonly selectedEntityId: string | null };
  readonly catalogIndex: NativeCatalogIndex;
  readonly indexFailure: string | null;
  readonly skillCast: SandboxCommandSheetContext["skillCast"];
  readonly skillCastFailure: string | null;
  readonly actorSounds: SandboxCommandSheetContext["actorSounds"];
  readonly clipListings: SandboxRuntimeActionsOptions["clipListings"];
}

export function attachNativeSliceSandbox(context: NativeSliceSandboxContext): () => void {
  const { adapter, registry } = context;
  const sandboxLifetime = new AbortController();
  const sandboxWindows = mountSandboxWindowLayer(context.interfaceRoot, adapter, registry);
  const detachCommandSheet = attachSandboxCommandSheet({ section: context.section, adapter, indexFailure: context.indexFailure,
    skillCast: context.skillCast, skillCastFailure: context.skillCastFailure, actorSounds: context.actorSounds, pickerContext: {
      host: createSandboxRuntimeActions({ adapter, windowLayer: sandboxWindows.layer, location: window.location, signal: sandboxLifetime.signal,
        clipListings: context.clipListings }),
      catalogIndex: context.catalogIndex, readNameIndex: readNativeTableNameIndex, selectedEntityId: () => registry.selectedEntityId,
      currentTileId: () => selectedNativeTileIdentity(window.location), signal: sandboxLifetime.signal,
    } });
  return () => {
    detachCommandSheet();
    sandboxWindows.release();
    sandboxLifetime.abort();
  };
}
