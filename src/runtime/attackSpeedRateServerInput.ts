import type { MeleeAttackAnimation } from "../animation/meleeAttackAnimation";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEntity, WorldEvent } from "../world/worldTypes";

type SpawnEvent = Extract<WorldEvent, { readonly type: "spawn" }>;

export function followServedAttackSpeedRate(adapter: Pick<GameWorldAdapter, "subscribe">, initialSpawns: readonly SpawnEvent[], entityId: string,
  meleeAttack: Pick<MeleeAttackAnimation, "setServedAttackSpeedRate">): () => void {
  const followEntity = (entity: WorldEntity) => { if (entity.id === entityId) meleeAttack.setServedAttackSpeedRate(entity.attackSpeedRate); };
  const unsubscribe = adapter.subscribe(event => { if (event.type === "spawn" || event.type === "update") followEntity(event.entity); });
  for (const initialSpawn of initialSpawns) followEntity(initialSpawn.entity);
  return unsubscribe;
}
