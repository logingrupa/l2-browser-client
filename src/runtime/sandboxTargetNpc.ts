import { describeNativeCatalogLookup, npcCatalogKey, type NativeCatalogIndex } from "../assets/native/nativeCatalogIndex";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";

export const sandboxGreaterMusverenNpcId = 21622;
export const sandboxTargetNpcUnservedGap = "sandbox-target-npc-21622-unserved";
export const sandboxTargetSpawnRefusedGap = "sandbox-target-spawn-refused";

export type SandboxTargetSpawn =
  | { readonly status: "spawned"; readonly npcId: number; readonly profileId: string; readonly entityId: string }
  | { readonly status: "gap"; readonly npcId: number; readonly gap: string; readonly reason: string };

export function spawnSandboxTargetFromCatalog(catalogIndex: NativeCatalogIndex,
  adapter: Pick<GameWorldAdapter, "subscribe" | "dispatch">): SandboxTargetSpawn {
  const npcId = sandboxGreaterMusverenNpcId;
  const lookup = catalogIndex.lookup(npcCatalogKey(npcId));
  if (lookup.status !== "converted") return { status: "gap", npcId, gap: sandboxTargetNpcUnservedGap, reason: describeNativeCatalogLookup(lookup) };
  if (!("profileId" in lookup.record)) return { status: "gap", npcId, gap: sandboxTargetNpcUnservedGap, reason: `${lookup.key} is not an npc profile record` };
  const { profileId } = lookup.record;
  const spawnedEntityIds: string[] = [];
  const stopListening = adapter.subscribe(event => {
    if (event.type === "spawn" && event.entity.npcId === npcId) spawnedEntityIds.push(event.entity.id);
  });
  try {
    adapter.dispatch({ type: "spawn-npc", npcId });
  } finally {
    stopListening();
  }
  const [entityId] = spawnedEntityIds;
  if (entityId === undefined) {
    return { status: "gap", npcId, gap: sandboxTargetSpawnRefusedGap, reason: `the sandbox adapter emitted no spawn for npc ${npcId}` };
  }
  return { status: "spawned", npcId, profileId, entityId };
}
