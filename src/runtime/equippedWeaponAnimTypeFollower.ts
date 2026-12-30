import { equippedHandSlotItemsKey, resolveEquippedWeaponAnimType, type WeaponTypePawn } from "../assets/native/nativeWeaponAnimType";
import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import type { WeaponHandnessOfItem } from "../assets/native/weapongrpHandness";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEntity, WorldEvent } from "../world/worldTypes";
import { failureText } from "./settledTasks";

export interface EquippedWeaponAnimTypeFollower {
  follow(equipment: WorldEntity["equipment"]): boolean;
  current(): WeaponAnimTypeRead | null;
  stop(): void;
}

export function createEquippedWeaponAnimTypeFollower(handnessOfItem: WeaponHandnessOfItem, failureReasonPrefix: string, pawn: WeaponTypePawn,
  onRead: (read: WeaponAnimTypeRead) => void = () => undefined): EquippedWeaponAnimTypeFollower {
  let requestedHandSlotItems: string | null = null, read: WeaponAnimTypeRead | null = null, stopped = false;
  return {
    follow(equipment) {
      const handSlotItems = equippedHandSlotItemsKey(equipment);
      if (stopped || requestedHandSlotItems === handSlotItems) return false;
      requestedHandSlotItems = handSlotItems; read = null;
      const settle = (settled: WeaponAnimTypeRead) => {
        if (stopped || requestedHandSlotItems !== handSlotItems) return;
        read = settled; onRead(settled);
      };
      void resolveEquippedWeaponAnimType(equipment, handnessOfItem, pawn).then(settle,
        (error: unknown) => settle({ status: "unresolved", reason: `${failureReasonPrefix}: ${failureText(error, "the weapon type could not be read")}` }));
      return true;
    },
    current: () => read,
    stop() { stopped = true; },
  };
}

type SpawnEvent = Extract<WorldEvent, { readonly type: "spawn" }>;

export function followEntityEquippedWeaponAnimType(adapter: Pick<GameWorldAdapter, "subscribe">, initialSpawns: readonly SpawnEvent[], entityId: string,
  follower: EquippedWeaponAnimTypeFollower): () => void {
  const followEntity = (entity: WorldEntity) => { if (entity.id === entityId) follower.follow(entity.equipment); };
  const unsubscribe = adapter.subscribe(event => { if (event.type === "spawn" || event.type === "update") followEntity(event.entity); });
  for (const initialSpawn of initialSpawns) followEntity(initialSpawn.entity);
  return () => { unsubscribe(); follower.stop(); };
}
