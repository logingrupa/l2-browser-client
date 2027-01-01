import type { PawnLocomotionAnimation } from "../animation/pawnLocomotionAnimation";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { PawnWaitType, PrivateStoreType, WorldEntity, WorldEvent } from "../world/worldTypes";

type SpawnEvent = Extract<WorldEvent, { readonly type: "spawn" }>;
type PawnEntityEvent = Extract<WorldEvent, { readonly entityId: string }>;

export interface PawnLocomotionServerInputTarget extends Pick<PawnLocomotionAnimation, "setCombatStance" | "setServedMoveMultiplier" | "die" | "revive"
  | "acceptMove" | "acceptsWaitTypeChange" | "playAnimation"> {
  changeWaitType(change: PawnWaitType): void;
}

export interface PawnHandlerStops {
  stopMove(): void;
  stopNativeAction(): void;
}

export interface PawnPrivateStoreReader {
  readPrivateStoreType(storeType: PrivateStoreType): void;
}

export function followPawnLocomotionServerInputs(adapter: Pick<GameWorldAdapter, "subscribe">, initialSpawns: readonly SpawnEvent[], entityId: string,
  locomotion: PawnLocomotionServerInputTarget, handlerStops: PawnHandlerStops, privateStoreReader: PawnPrivateStoreReader): () => void {
  let lastServedPrivateStoreType: PrivateStoreType | undefined;
  const followPrivateStoreType = (storeType: PrivateStoreType | undefined, spawnsUser: boolean) => {
    const readsStoreType = storeType !== undefined && (spawnsUser || storeType !== lastServedPrivateStoreType);
    lastServedPrivateStoreType = storeType;
    if (readsStoreType) privateStoreReader.readPrivateStoreType(storeType);
  };
  const followEntity = (entity: WorldEntity, spawnsUser: boolean) => {
    if (entity.id !== entityId) return;
    locomotion.setServedMoveMultiplier(entity.moveMultiplier);
    followPrivateStoreType(entity.privateStoreType, spawnsUser);
  };
  const stopMoveAndNativeAction = () => { handlerStops.stopMove(); handlerStops.stopNativeAction(); };
  const followOwnPawnEvent = (event: PawnEntityEvent) => {
    switch (event.type) {
      case "auto-attack-start": return locomotion.setCombatStance(true);
      case "auto-attack-stop": return locomotion.setCombatStance(false);
      case "move": return locomotion.acceptMove();
      case "change-wait-type":
        if (locomotion.acceptsWaitTypeChange(event.waitType)) stopMoveAndNativeAction();
        return locomotion.changeWaitType(event.waitType);
      case "die": locomotion.die(); return stopMoveAndNativeAction();
      case "teleport": return stopMoveAndNativeAction();
      case "revive": return locomotion.revive();
      case "play-animation": return locomotion.playAnimation(event.kind, event.clip);
      default: return;
    }
  };
  const unsubscribe = adapter.subscribe(event => {
    if (event.type === "spawn" || event.type === "update") followEntity(event.entity, event.type === "spawn");
    else if (event.type === "attack") { if (event.attackerId === entityId) locomotion.setCombatStance(true); }
    else if ("entityId" in event && event.entityId === entityId) followOwnPawnEvent(event);
  });
  for (const initialSpawn of initialSpawns) followEntity(initialSpawn.entity, true);
  return unsubscribe;
}
