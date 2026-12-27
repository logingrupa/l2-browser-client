import type { PawnLocomotionAnimation } from "../animation/pawnLocomotionAnimation";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEntity, WorldEvent } from "../world/worldTypes";

type SpawnEvent = Extract<WorldEvent, { readonly type: "spawn" }>;

export function followPawnLocomotionServerInputs(adapter: Pick<GameWorldAdapter, "subscribe">, initialSpawns: readonly SpawnEvent[], entityId: string,
  locomotion: Pick<PawnLocomotionAnimation, "setCombatStance" | "setServedMoveMultiplier">): () => void {
  const followEntity = (entity: WorldEntity) => { if (entity.id === entityId) locomotion.setServedMoveMultiplier(entity.moveMultiplier); };
  const unsubscribe = adapter.subscribe(event => {
    if (event.type === "spawn" || event.type === "update") followEntity(event.entity);
    else if (event.type === "attack" && event.attackerId === entityId) locomotion.setCombatStance(true);
    else if (event.type === "auto-attack-start" && event.entityId === entityId) locomotion.setCombatStance(true);
    else if (event.type === "auto-attack-stop" && event.entityId === entityId) locomotion.setCombatStance(false);
  });
  for (const initialSpawn of initialSpawns) followEntity(initialSpawn.entity);
  return unsubscribe;
}
