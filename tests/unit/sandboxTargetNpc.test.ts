import { describe, expect, it } from "vitest";
import type { NativeCatalogIndex, NativeCatalogLookup } from "../../src/assets/native/nativeCatalogIndex";
import { sandboxGreaterMusverenNpcId, sandboxTargetNpcUnservedGap, sandboxTargetSpawnRefusedGap, spawnSandboxTargetFromCatalog } from "../../src/runtime/sandboxTargetNpc";
import type { GameWorldAdapter } from "../../src/world/GameWorldAdapter";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import type { WorldEvent } from "../../src/world/worldTypes";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";

const origin = { x: 2, y: 3, z: 4 };
const servedFieldStalkerModelCatalogId = "npc-model:b06bb592104f0267b3e496b8659c8ac2e04ca77f3f1ec0f4d17a2a07f4c38966";
const greaterMusverenRecord = { npcId: 21622, profileId: "npc:21622", modelCatalogId: servedFieldStalkerModelCatalogId, join: "model-catalog-id" } as const;

function catalogIndexAnswering(lookupOfKey: (key: string) => NativeCatalogLookup): NativeCatalogIndex & { readonly lookedUp: string[] } {
  const lookedUp: string[] = [];
  return { lookedUp, lookup: key => { lookedUp.push(key); return lookupOfKey(key); }, keys: () => [] };
}

const servingGreaterMusveren = () => catalogIndexAnswering(key =>
  key === "npc:21622" ? { status: "converted", key, record: greaterMusverenRecord, namedGaps: [] } : { status: "not-in-catalog", key, reason: "not in catalog" });

describe("sandbox Greater Musveren target from the served catalog", () => {
  it("spawns npc 21622 through the adapter when the catalog index serves it", () => {
    const adapter = new NativeSliceAdapter(origin, servedCharacterZeroPresentation), events: WorldEvent[] = [];
    adapter.subscribe(event => events.push(event));
    const catalogIndex = servingGreaterMusveren();
    expect(spawnSandboxTargetFromCatalog(catalogIndex, adapter)).toEqual({ status: "spawned", npcId: sandboxGreaterMusverenNpcId, profileId: "npc:21622", entityId: "npc-21622-1" });
    expect(catalogIndex.lookedUp).toEqual(["npc:21622"]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "spawn", entity: { id: "npc-21622-1", npcId: 21622, kind: "monster", position: { x: origin.x + 1.4, y: origin.y, z: origin.z } } });
    adapter.dispose();
  });

  it.each([
    [{ status: "not-in-catalog", key: "npc:21622", reason: "not in catalog" }, "npc:21622 not in catalog"],
    [{ status: "gap", key: "npc:21622", reason: "npc model unconverted", coverageStatus: "gap" }, "npc:21622 gap: npc model unconverted"],
    [{ status: "converted", key: "npc:21622", record: { skillId: 3, level: 1, effectComponentId: "effect" }, namedGaps: [] }, "npc:21622 is not an npc profile record"],
  ] as const)("names the unserved gap and spawns no stand-in npc when the lookup is %o", (lookup, reason) => {
    const adapter = new NativeSliceAdapter(origin, servedCharacterZeroPresentation), events: WorldEvent[] = [];
    adapter.subscribe(event => events.push(event));
    expect(spawnSandboxTargetFromCatalog(catalogIndexAnswering(() => lookup as NativeCatalogLookup), adapter))
      .toEqual({ status: "gap", npcId: 21622, gap: sandboxTargetNpcUnservedGap, reason });
    expect(events).toEqual([]);
    expect(adapter.getInitialState().map(entity => entity.id)).toEqual(["local-player"]);
    adapter.dispose();
  });

  it("names a refused spawn when the adapter emits no spawn for the served npc and stops listening afterwards", () => {
    const listeners = new Set<(event: WorldEvent) => void>();
    const silentAdapter: Pick<GameWorldAdapter, "subscribe" | "dispatch"> = {
      subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      dispatch: () => {},
    };
    expect(spawnSandboxTargetFromCatalog(servingGreaterMusveren(), silentAdapter)).toEqual({ status: "gap", npcId: 21622,
      gap: sandboxTargetSpawnRefusedGap, reason: "the sandbox adapter emitted no spawn for npc 21622" });
    expect(listeners.size).toBe(0);
  });
});
