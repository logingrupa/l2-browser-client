import type { MeleeAttackAnimation } from "../animation/meleeAttackAnimation";
import type { SkillCastAnimationWiring } from "../animation/skillCastAnimationWiring";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEntity, WorldEvent } from "../world/worldTypes";

type SpawnEvent = Extract<WorldEvent, { readonly type: "spawn" }>;

function followServedEntityRecords(adapter: Pick<GameWorldAdapter, "subscribe">, initialSpawns: readonly SpawnEvent[], entityId: string,
  followRecord: (entity: WorldEntity) => void): () => void {
  const followEntity = (entity: WorldEntity) => { if (entity.id === entityId) followRecord(entity); };
  const unsubscribe = adapter.subscribe(event => { if (event.type === "spawn" || event.type === "update") followEntity(event.entity); });
  for (const initialSpawn of initialSpawns) followEntity(initialSpawn.entity);
  return unsubscribe;
}

export function followServedAttackSpeedRate(adapter: Pick<GameWorldAdapter, "subscribe">, initialSpawns: readonly SpawnEvent[], entityId: string,
  meleeAttack: Pick<MeleeAttackAnimation, "setServedAttackSpeedRate">): () => void {
  return followServedEntityRecords(adapter, initialSpawns, entityId, entity => meleeAttack.setServedAttackSpeedRate(entity.attackSpeedRate));
}

export function followServedCastSpeedRate(adapter: Pick<GameWorldAdapter, "subscribe">, initialSpawns: readonly SpawnEvent[], entityId: string,
  skillCast: Pick<SkillCastAnimationWiring, "setServedCastSpeedRate">): () => void {
  return followServedEntityRecords(adapter, initialSpawns, entityId, entity => skillCast.setServedCastSpeedRate(entity.castSpeedRate));
}
