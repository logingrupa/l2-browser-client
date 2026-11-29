import type { WorldEntity } from "../../world/worldTypes";
import { equippedBodyPartItemIds } from "./nativeEquippedBodyPartItems";
import type { WeaponAnimTypeRead } from "./skillAnimationSelection";
import type { WeaponHandnessOfItem } from "./weapongrpHandness";

const handWeaponType = 0;
const weaponRecordTag = 0;
const handnessGivingOneHandedTypeInEveryHandSlot = 1;
const oneHandedWeaponType = 1;

function handSlotUndecodedReason(itemIds: readonly number[]): WeaponAnimTypeRead {
  return { status: "unresolved", reason: `skill-anim-hand-slot-undecoded:${itemIds.join(",")}` };
}

export async function resolveEquippedWeaponAnimType(equipment: WorldEntity["equipment"], handnessOfItem: WeaponHandnessOfItem): Promise<WeaponAnimTypeRead> {
  const itemIds = [...equippedBodyPartItemIds(equipment).values()].sort((first, second) => first - second);
  const [soleItemId] = itemIds;
  if (soleItemId === undefined) return { status: "resolved", weaponType: handWeaponType };
  if (itemIds.length > 1) return handSlotUndecodedReason(itemIds);
  const handness = await handnessOfItem(soleItemId);
  if (handness.status === "unresolved") return handness;
  if (handness.status === "unlisted" || handness.record.tag !== weaponRecordTag || handness.record.handness !== handnessGivingOneHandedTypeInEveryHandSlot) {
    return handSlotUndecodedReason(itemIds);
  }
  return { status: "resolved", weaponType: oneHandedWeaponType };
}
