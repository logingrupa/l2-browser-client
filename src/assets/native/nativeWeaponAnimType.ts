import type { WorldEntity } from "../../world/worldTypes";
import { equippedBodyPartItemIds } from "./nativeEquippedBodyPartItems";
import type { WeaponHandnessOfItem, WeaponHandnessRecord } from "./weapongrpHandness";

const handWeaponType = 0;
const weaponRecordTag = 0;
const oneHandedWeaponType = 1;
const rightHandWeaponTypesKeptFromHandness: ReadonlySet<number> = new Set([0, 2, 4, 6]);
const leftHandWeaponTypesKeptFromHandness: ReadonlySet<number> = new Set([5]);

export type WeaponAnimTypeRead =
  | { readonly status: "resolved"; readonly weaponType: number }
  | { readonly status: "unresolved"; readonly reason: string };

function handSlotUndecodedReason(itemIds: readonly number[]): WeaponAnimTypeRead {
  return { status: "unresolved", reason: `skill-anim-hand-slot-undecoded:${itemIds.join(",")}` };
}

function animTypeOfSoleRightHandWeapon(record: WeaponHandnessRecord): number {
  return rightHandWeaponTypesKeptFromHandness.has(record.handness) ? record.handness : oneHandedWeaponType;
}

function animTypeOfSoleLeftHandWeapon(record: WeaponHandnessRecord): number {
  return leftHandWeaponTypesKeptFromHandness.has(record.handness) ? record.handness : oneHandedWeaponType;
}

export async function resolveEquippedWeaponAnimType(equipment: WorldEntity["equipment"], handnessOfItem: WeaponHandnessOfItem): Promise<WeaponAnimTypeRead> {
  const itemIds = [...equippedBodyPartItemIds(equipment).values()].sort((first, second) => first - second);
  const [soleItemId] = itemIds;
  if (soleItemId === undefined) return { status: "resolved", weaponType: handWeaponType };
  if (itemIds.length > 1) return handSlotUndecodedReason(itemIds);
  const handness = await handnessOfItem(soleItemId);
  if (handness.status === "unresolved") return handness;
  if (handness.status === "unlisted" || handness.record.tag !== weaponRecordTag) return handSlotUndecodedReason(itemIds);
  const rightHandType = animTypeOfSoleRightHandWeapon(handness.record), leftHandType = animTypeOfSoleLeftHandWeapon(handness.record);
  return rightHandType === leftHandType ? { status: "resolved", weaponType: rightHandType } : handSlotUndecodedReason(itemIds);
}
