import { describeNativeCatalogLookup, npcCatalogKey, type NativeCatalogIndex } from "../assets/native/nativeCatalogIndex";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";

export const sandboxGreaterMusverenNpcId = 21622;
export const sandboxTargetNpcUnservedGap = "sandbox-target-npc-21622-unserved";
export const sandboxTargetSpawnRefusedGap = "sandbox-target-spawn-refused";

export type SandboxTargetSpawn =
  | { readonly status: "spawned"; readonly npcId: number; readonly profileId: string; readonly entityId: string }
  | { readonly status: "gap"; readonly npcId: number; readonly gap: string; readonly reason: string };

export function spawnSandboxTargetFromCatalog(catalogIndex: NativeCatalogIndex,
  adapter: Pick<GameWorldAdapter, "getInitialState" | "dispatch">): SandboxTargetSpawn {
  const npcId = sandboxGreaterMusverenNpcId;
  const lookup = catalogIndex.lookup(npcCatalogKey(npcId));
  if (lookup.status !== "converted") return { status: "gap", npcId, gap: sandboxTargetNpcUnservedGap, reason: describeNativeCatalogLookup(lookup) };
  if (!("profileId" in lookup.record)) return { status: "gap", npcId, gap: sandboxTargetNpcUnservedGap, reason: `${lookup.key} is not an npc profile record` };
  const { profileId } = lookup.record;
  const entityIdsBeforeSpawn = new Set(adapter.getInitialState().map(entity => entity.id));
  adapter.dispatch({ type: "spawn-npc", npcId });
  const spawned = adapter.getInitialState().find(entity => entity.npcId === npcId && !entityIdsBeforeSpawn.has(entity.id));
  if (spawned === undefined) {
    return { status: "gap", npcId, gap: sandboxTargetSpawnRefusedGap, reason: `the sandbox adapter added no entity for npc ${npcId}` };
  }
  return { status: "spawned", npcId, profileId, entityId: spawned.id };
}
