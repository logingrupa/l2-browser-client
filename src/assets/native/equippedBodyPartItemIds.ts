import type { BodyPartEquipmentSlot, WorldEntity } from "../../world/worldTypes";
import { isEquipmentSlot } from "../../world/sandboxCommands";

export function equippedBodyPartItemIds(equipment: WorldEntity["equipment"]): ReadonlyMap<BodyPartEquipmentSlot, number> {
  const itemIds = new Map<BodyPartEquipmentSlot, number>();
  for (const [slot, itemId] of Object.entries(equipment ?? {})) if (isEquipmentSlot(slot) && itemId !== undefined) itemIds.set(slot, itemId);
  return itemIds;
}

export function sortedEquippedBodyPartItemIds(equipment: WorldEntity["equipment"]): readonly number[] {
  return [...equippedBodyPartItemIds(equipment).values()].sort((first, second) => first - second);
}
