import type { NpcSpeedOfNpc } from "../../../src/assets/native/npcgrpNpcSpeed";
import type { SpawnedPawnLocomotion, SpawnedPawnLocomotionInspection } from "../../../src/runtime/spawnedPawnLocomotion";
import type { WorldEntity, WorldEvent } from "../../../src/world/worldTypes";

export function fakeSpawnedPawnAdapter() {
  const listeners = new Set<(event: WorldEvent) => void>();
  return {
    subscribe(listener: (event: WorldEvent) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    emit(event: WorldEvent) { for (const listener of [...listeners]) listener(event); },
    spawn(entity: WorldEntity) { this.emit({ type: "spawn", entity, collision: null }); },
  };
}

export const npcSpeedOfNoNpc: NpcSpeedOfNpc = npcId => Promise.reject(new Error(`npc ${npcId} has no npcgrp row in a character-only fixture`));

export const settleWeaponTypeReads = () => new Promise(resolve => setTimeout(resolve, 0));

export function spawnedPawnInspection(spawned: Pick<SpawnedPawnLocomotion, "inspection">, entityId: string): SpawnedPawnLocomotionInspection {
  const inspection = spawned.inspection().find(row => row.entityId === entityId);
  if (inspection === undefined) throw new Error(`${entityId} has no spawned pawn inspection`);
  return inspection;
}
