import { baseRuntimeSettings, runtimeBoundaryMocks, useNativeSliceRuntimeHarness } from "../support/nativeSliceRuntimeHarness";
import { sandboxGreaterMusverenNpcId } from "../../src/runtime/sandboxTargetNpc";
import { npcCatalogKey } from "../../src/assets/native/nativeCatalogIndex";
import { describe, expect, it, vi } from "vitest";

const servedGreaterMusverenRecord = { npcId: sandboxGreaterMusverenNpcId, profileId: "npc:21622",
  modelCatalogId: "npc-model:b06bb592104f0267b3e496b8659c8ac2e04ca77f3f1ec0f4d17a2a07f4c38966", join: "model-catalog-id" } as const;

vi.mock("../../src/runtime/buildNativeCatalogIndexOrUnavailable", async importOriginal => {
  const original = await importOriginal<typeof import("../../src/runtime/buildNativeCatalogIndexOrUnavailable")>();
  return { buildNativeCatalogIndexOrUnavailable: async (...parameters: Parameters<typeof original.buildNativeCatalogIndexOrUnavailable>) => {
    const outcome = await original.buildNativeCatalogIndexOrUnavailable(...parameters);
    const greaterMusverenKey = npcCatalogKey(sandboxGreaterMusverenNpcId);
    return { ...outcome, catalogIndex: { ...outcome.catalogIndex, lookup: (key: string) => key === greaterMusverenKey
      ? { status: "converted", key, record: servedGreaterMusverenRecord, namedGaps: [] } : outcome.catalogIndex.lookup(key) } };
  } };
});

describe("native slice runtime readiness with the served sandbox target", () => {
  const { stops, startRuntime } = useNativeSliceRuntimeHarness();

  it("keeps runtime readiness pending while the served Greater Musveren visual is pending and resolves after it", async () => {
    let resolveTargetVisualReady!: () => void;
    const targetVisualReady = new Promise<void>(resolve => { resolveTargetVisualReady = resolve; });
    const entityIdsAwaitedByReadiness: string[][] = [];
    runtimeBoundaryMocks.assembly.mockImplementationOnce(async () => {
      const entities = runtimeBoundaryMocks.uis[0]!.adapter.getInitialState();
      entityIdsAwaitedByReadiness.push(entities.map(entity => entity.id));
      await Promise.all(entities.map(entity => entity.npcId === sandboxGreaterMusverenNpcId ? targetVisualReady : Promise.resolve()));
    });
    const completed = vi.fn();
    const pending = startRuntime(baseRuntimeSettings, new AbortController().signal).then(stop => { stops.push(stop); completed(); });
    await vi.waitFor(() => expect(runtimeBoundaryMocks.assembly).toHaveBeenCalledOnce());
    expect(entityIdsAwaitedByReadiness).toEqual([["local-player", "npc-21622-1"]]);
    expect(completed).not.toHaveBeenCalled();
    expect(window.__nativeSlice).toBeUndefined();
    resolveTargetVisualReady(); await pending;
    expect(completed).toHaveBeenCalledOnce();
    expect(window.__nativeSlice!.snapshot().sandboxTarget).toEqual({ status: "spawned", npcId: sandboxGreaterMusverenNpcId, profileId: "npc:21622",
      entityId: "npc-21622-1" });
  });
});
