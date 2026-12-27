import type { BodyPartEquipmentSlot, WorldEntity } from "../../world/worldTypes";
import { equippedBodyPartItemIds } from "./nativeEquippedBodyPartItems";
import type { WeaponAnimTypeRead } from "./skillAnimationSelection";
import type { WeaponHandnessOfItem, WeaponHandnessRecord } from "./weapongrpHandness";

const handWeaponType = 0;
const weaponRecordTag = 0;
const handnessGivingOneHandedTypeInEveryHandSlot = 1;
const shieldHandness = 0;
const oneHandedWeaponType = 1;
const leftHandSlot: BodyPartEquipmentSlot = "body-part:8";
const weaponHandSlots: ReadonlySet<BodyPartEquipmentSlot> = new Set(["body-part:7", leftHandSlot, "body-part:14"]);

interface EquippedHandSlotItem {
  readonly slot: BodyPartEquipmentSlot;
  readonly itemId: number;
}

function equippedHandSlotItems(equipment: WorldEntity["equipment"]): readonly EquippedHandSlotItem[] {
  return [...equippedBodyPartItemIds(equipment)].filter(([slot]) => weaponHandSlots.has(slot)).map(([slot, itemId]) => ({ slot, itemId }))
    .sort((first, second) => first.itemId - second.itemId);
}

export function sortedEquippedHandSlotItemIds(equipment: WorldEntity["equipment"]): readonly number[] {
  return equippedHandSlotItems(equipment).map(item => item.itemId);
}

export function equippedHandSlotItemsKey(equipment: WorldEntity["equipment"]): string {
  return equippedHandSlotItems(equipment).map(item => `${item.slot}=${item.itemId}`).join(",");
}

function handSlotUndecodedReason(itemIds: readonly number[]): WeaponAnimTypeRead {
  return { status: "unresolved", reason: `skill-anim-hand-slot-undecoded:${itemIds.join(",")}` };
}

function givesOneHandedWeaponType(item: EquippedHandSlotItem, record: WeaponHandnessRecord): boolean {
  if (record.tag !== weaponRecordTag) return false;
  if (record.handness === handnessGivingOneHandedTypeInEveryHandSlot) return true;
  return item.slot === leftHandSlot && record.handness === shieldHandness;
}

export async function resolveEquippedWeaponAnimType(equipment: WorldEntity["equipment"], handnessOfItem: WeaponHandnessOfItem): Promise<WeaponAnimTypeRead> {
  const items = equippedHandSlotItems(equipment), itemIds = items.map(item => item.itemId);
  const [soleItem] = items;
  if (soleItem === undefined) return { status: "resolved", weaponType: handWeaponType };
  if (items.length > 1) return handSlotUndecodedReason(itemIds);
  const handness = await handnessOfItem(soleItem.itemId);
  if (handness.status === "unresolved") return handness;
  if (handness.status === "unlisted" || !givesOneHandedWeaponType(soleItem, handness.record)) return handSlotUndecodedReason(itemIds);
  return { status: "resolved", weaponType: oneHandedWeaponType };
}
