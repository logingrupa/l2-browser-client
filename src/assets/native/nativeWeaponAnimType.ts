import type { BodyPartEquipmentSlot, WorldEntity } from "../../world/worldTypes";
import { bothHandsEquipmentSlot, leftHandEquipmentSlot, rightHandEquipmentSlot } from "../../world/handEquipmentSlots";
import { equippedBodyPartItemIds } from "./equippedBodyPartItemIds";
import type { WeaponAnimTypeRead } from "./skillAnimationSelection";
import type { WeaponHandnessOfItem } from "./weapongrpHandness";

const weaponRecordTag = 0;
const shieldHandness = 0;
const oneHandedHandness = 1;
const bowHandness = 5;
const dualSwordHandness = 3;
const dualFistHandness = 7;
const oneHandedWeaponType = 1;
const noWeaponType = 0;
const rightSlotOwnWeaponTypeHandnesses: ReadonlySet<number> = new Set([shieldHandness, 2, 4, 6]);
const bothHandsLeftSlotHandnesses: ReadonlySet<number> = new Set([dualSwordHandness, bowHandness, dualFistHandness]);
const bowHandnessOnly: ReadonlySet<number> = new Set([bowHandness]);
const shieldHandnessOnly: ReadonlySet<number> = new Set([shieldHandness]);
const leftSlotHandnessesOfPawn: Readonly<Record<WeaponTypePawn, ReadonlySet<number>>> = {
  player: new Set([oneHandedHandness]), npc: new Set([oneHandedHandness, ...bothHandsLeftSlotHandnesses]),
};
const weaponHandSlots: ReadonlySet<BodyPartEquipmentSlot> = new Set([rightHandEquipmentSlot, leftHandEquipmentSlot, bothHandsEquipmentSlot]);

export type WeaponTypePawn = "player" | "npc";

export function weaponTypePawnOfEntityKind(kind: WorldEntity["kind"]): WeaponTypePawn {
  return kind === "local-player" || kind === "remote-player" ? "player" : "npc";
}

export interface EquippedHandSlotItem {
  readonly slot: BodyPartEquipmentSlot;
  readonly itemId: number;
}

interface HandFieldItem {
  readonly weaponHandness: number | null;
}

interface HandFields {
  readonly right: HandFieldItem | null;
  readonly left: HandFieldItem | null;
  readonly both: HandFieldItem | null;
}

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

function hasWeaponHandness(item: HandFieldItem | null, handnesses: ReadonlySet<number>): item is HandFieldItem & { readonly weaponHandness: number } {
  return item !== null && item.weaponHandness !== null && handnesses.has(item.weaponHandness);
}

function rightSlotHandness({ right, both }: HandFields): number | null {
  const item = right ?? both;
  return item === null || item.weaponHandness === bowHandness ? null : item.weaponHandness;
}

function leftSlotCandidate({ right, left, both }: HandFields, pawn: WeaponTypePawn): readonly [HandFieldItem | null, ReadonlySet<number>] {
  if (both !== null && left !== null) return [both, bowHandnessOnly];
  if (left !== null) return [left, leftSlotHandnessesOfPawn[pawn]];
  if (both !== null) return [both, bothHandsLeftSlotHandnesses];
  return [right, bowHandnessOnly];
}

function leftSlotHandness(fields: HandFields, pawn: WeaponTypePawn): number | null {
  const [item, handnesses] = leftSlotCandidate(fields, pawn);
  return hasWeaponHandness(item, handnesses) ? item.weaponHandness : null;
}

function weaponTypeOfSlots(right: number | null, left: number | null, shieldInLeftField: boolean): number {
  if (right !== null && left !== null) {
    if (right === shieldHandness) return noWeaponType;
    return right === left && (right === dualSwordHandness || right === dualFistHandness) ? right : oneHandedWeaponType;
  }
  if (right !== null) return rightSlotOwnWeaponTypeHandnesses.has(right) ? right : oneHandedWeaponType;
  if (left !== null) return left === bowHandness ? bowHandness : oneHandedWeaponType;
  return shieldInLeftField ? oneHandedWeaponType : noWeaponType;
}

async function readHandFields(equipment: WorldEntity["equipment"], handnessOfItem: WeaponHandnessOfItem): Promise<HandFields | WeaponAnimTypeRead> {
  const { rightHand, leftHand, bothHands } = equippedHandFieldItems(equipment);
  const fields: Record<keyof HandFields, HandFieldItem | null> = { right: null, left: null, both: null };
  for (const [field, item] of [["right", rightHand], ["left", leftHand], ["both", bothHands]] as const) {
    if (item === null) continue;
    const handness = await handnessOfItem(item.itemId);
    if (handness.status === "unresolved") return handness;
    fields[field] = { weaponHandness: handness.status === "listed" && handness.record.tag === weaponRecordTag ? handness.record.handness : null };
  }
  return fields;
}

export async function resolveEquippedWeaponAnimType(equipment: WorldEntity["equipment"], handnessOfItem: WeaponHandnessOfItem,
  pawn: WeaponTypePawn): Promise<WeaponAnimTypeRead> {
  const fields = await readHandFields(equipment, handnessOfItem);
  if ("status" in fields) return fields;
  return { status: "resolved", weaponType: weaponTypeOfSlots(rightSlotHandness(fields), leftSlotHandness(fields, pawn),
    hasWeaponHandness(fields.left, shieldHandnessOnly)) };
}
