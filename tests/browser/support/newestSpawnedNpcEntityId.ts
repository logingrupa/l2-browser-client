import type { Page } from "@playwright/test";

const spawnedNpcEntityIdPattern = /^npc-(\d+)-(\d+)$/;

export function newestSpawnedNpcEntityIdAmong(entityIds: readonly string[], npcId: number): string | null {
  let newest: { readonly entityId: string; readonly spawnSequence: number } | null = null;
  for (const entityId of entityIds) {
    const match = spawnedNpcEntityIdPattern.exec(entityId);
    if (match === null || Number(match[1]) !== npcId) continue;
    const spawnSequence = Number(match[2]);
    if (newest === null || spawnSequence > newest.spawnSequence) newest = { entityId, spawnSequence };
  }
  return newest?.entityId ?? null;
}

export async function newestSpawnedNpcEntityId(page: Page, npcId: number): Promise<string> {
  const presentedEntityIds = await page.waitForFunction(entityIdPrefix => {
    const entityIds = window.__nativeSlice?.snapshot().entities.map(entity => entity.id) ?? [];
    return entityIds.some(entityId => entityId.startsWith(entityIdPrefix)) ? entityIds : null;
  }, `npc-${npcId}-`).then(handle => handle.jsonValue());
  const entityId = newestSpawnedNpcEntityIdAmong(presentedEntityIds ?? [], npcId);
  if (entityId === null) throw new Error(`The sandbox presents no spawned entity for npc ${npcId}.`);
  return entityId;
}
