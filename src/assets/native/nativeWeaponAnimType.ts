import type { BodyPartEquipmentSlot, WorldEntity } from "../../world/worldTypes";
import { bothHandsEquipmentSlot, leftHandEquipmentSlot, rightHandEquipmentSlot } from "../../world/handEquipmentSlots";
import { equippedBodyPartItemIds } from "./equippedBodyPartItemIds";
import type { WeaponAnimTypeRead } from "./skillAnimationSelection";
import type { WeaponHandnessOfItem } from "./weapongrpHandness";

const handWeaponType = 0;
const oneHandedWeaponType = 1;
const bowWeaponType = 5;
const weaponRecordTag = 0;
const shieldHandness = 0;
const oneHandedHandness = 1;
const bowHandness = 5;
const weaponHandSlots: ReadonlySet<BodyPartEquipmentSlot> = new Set([rightHandEquipmentSlot, leftHandEquipmentSlot, bothHandsEquipmentSlot]);

export interface EquippedHandSlotItem {
  readonly slot: BodyPartEquipmentSlot;
  readonly itemId: number;
}

type HandSlotHandness = readonly [slot: BodyPartEquipmentSlot, handness: number];

interface DecodedHandSlotCombination {
  readonly handnessBySlot: readonly HandSlotHandness[];
  readonly weaponType: number;
}

function handSlotHandnessKey(handnessBySlot: readonly HandSlotHandness[]): string {
  return [...handnessBySlot].sort(([firstSlot], [secondSlot]) => firstSlot.localeCompare(secondSlot))
    .map(([slot, handness]) => `${slot}=${handness}`).join(",");
}

const decodedHandSlotCombinations: readonly DecodedHandSlotCombination[] = [
  ...[...weaponHandSlots].map(slot => ({ handnessBySlot: [[slot, oneHandedHandness]] as const, weaponType: oneHandedWeaponType })),
  { handnessBySlot: [[leftHandEquipmentSlot, shieldHandness]], weaponType: oneHandedWeaponType },
  { handnessBySlot: [[bothHandsEquipmentSlot, bowHandness]], weaponType: bowWeaponType },
  { handnessBySlot: [[rightHandEquipmentSlot, oneHandedHandness], [leftHandEquipmentSlot, shieldHandness]], weaponType: oneHandedWeaponType },
];

const weaponTypeOfHandSlotHandness: ReadonlyMap<string, number> = new Map(decodedHandSlotCombinations
  .map(combination => [handSlotHandnessKey(combination.handnessBySlot), combination.weaponType]));

function equippedHandSlotItems(equipment: WorldEntity["equipment"]): readonly EquippedHandSlotItem[] {
  return [...equippedBodyPartItemIds(equipment)].filter(([slot]) => weaponHandSlots.has(slot)).map(([slot, itemId]) => ({ slot, itemId }))
    .sort((first, second) => first.itemId - second.itemId);
}

export interface EquippedHandFieldItems {
  readonly rightHand: EquippedHandSlotItem | null;
  readonly leftHand: EquippedHandSlotItem | null;
  readonly bothHands: EquippedHandSlotItem | null;
}

export function equippedHandFieldItems(equipment: WorldEntity["equipment"]): EquippedHandFieldItems {
  const items = equippedHandSlotItems(equipment), itemIn = (slot: BodyPartEquipmentSlot) => items.find(item => item.slot === slot) ?? null;
  return { rightHand: itemIn(rightHandEquipmentSlot), leftHand: itemIn(leftHandEquipmentSlot), bothHands: itemIn(bothHandsEquipmentSlot) };
}

export function isWeaponHandSlot(slot: BodyPartEquipmentSlot): boolean {
  return weaponHandSlots.has(slot);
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

export async function resolveEquippedWeaponAnimType(equipment: WorldEntity["equipment"], handnessOfItem: WeaponHandnessOfItem): Promise<WeaponAnimTypeRead> {
  const items = equippedHandSlotItems(equipment), itemIds = items.map(item => item.itemId);
  if (items.length === 0) return { status: "resolved", weaponType: handWeaponType };
  const handnessBySlot: HandSlotHandness[] = [];
  for (const item of items) {
    const handness = await handnessOfItem(item.itemId);
    if (handness.status === "unresolved") return handness;
    if (handness.status === "unlisted" || handness.record.tag !== weaponRecordTag) return handSlotUndecodedReason(itemIds);
    handnessBySlot.push([item.slot, handness.record.handness]);
  }
  const weaponType = weaponTypeOfHandSlotHandness.get(handSlotHandnessKey(handnessBySlot));
  return weaponType === undefined ? handSlotUndecodedReason(itemIds) : { status: "resolved", weaponType };
}
