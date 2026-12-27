import type { BodyPartEquipmentSlot, WorldEntity } from "../../world/worldTypes";
import type { NativeArmorMeshTypeCell, NativeArmorMeshTypeRead } from "./nativeArmorMeshType";
import { parseItemModelRecordId, type NativeCatalogLookup, type NativeItemCatalogRecord } from "./nativeCatalogIndex";
import { equippedBodyPartItemIds } from "./nativeEquippedBodyPartItems";
import { equipmentSlotMeaningUndecodedReasonPrefix, userItemFieldWriterUnverifiedGap } from "./nativeEquipmentGapNames";
import type { NativePlayerProfile } from "./loadNativePlayerProfiles";
import { isWeaponHandSlot } from "./nativeWeaponAnimType";
import { playerMeshTypeOfClass } from "./playerMeshTypeOfClass";

export const armorRenderSlots = [0, 1, 2, 3] as const;
export type ArmorRenderSlot = typeof armorRenderSlots[number];

export const armorMeshTypeClassUnmappedReasonPrefix = "armor-mesh-type-class-unmapped:";
export const getMeshTypeUserIdsUnwiredGap = "get-mesh-type-user-ids-unwired";
export const getPcMeshNameHardCodedSwapsNotRunGap = "get-pc-mesh-name-hard-coded-swaps-not-run";
export const armorChestFieldTwoItemsReason = "armor-chest-field-two-items";

export const armorRenderSlotRule = "render slots 0 boots User+0xc8, 1 legs +0xc4, 2 chest +0xc0, 3 gloves +0xbc; without an item the slot draws the"
  + " chargrp default; cell mesh primary[q][k], texture tex[q][k], extra _add[q][k]; chest body_part 15 covers slot 1 with q 1, body_part 16 covers"
  + " slot 1 q 1, slot 3 q 2 and slot 0 q 3, a covered slot takes the chest item and skips its stored item, stored fields are not cleared; a None"
  + " cell draws no mesh and hides the default (verified-equipment.md Q6, EQ-1 q4 f84691ad, EQ-2 q6 c9d2fdc5); body part to User field 9 +0xbc,"
  + ` 10 +0xc0, 11 +0xc4, 12 +0xc8, 15 and 16 +0xc0 (${userItemFieldWriterUnverifiedGap}); k from the served profile mesh class through the`
  + ` skillsoundgrp caster mesh types (${getMeshTypeUserIdsUnwiredGap}); GetPcMeshName swaps (${getPcMeshNameHardCodedSwapsNotRunGap})`;

const armorRenderSlotNamedGaps = [userItemFieldWriterUnverifiedGap, getMeshTypeUserIdsUnwiredGap, getPcMeshNameHardCodedSwapsNotRunGap] as const;

const glovesBodyPart = 9;
const chestBodyPart = 10;
const legsBodyPart = 11;
const feetBodyPart = 12;
const onePieceBodyPart = 15;
const allDressBodyPart = 16;
const chestFieldBodyParts: readonly number[] = [chestBodyPart, onePieceBodyPart, allDressBodyPart];
const armorFieldBodyParts: ReadonlySet<number> = new Set([glovesBodyPart, chestBodyPart, legsBodyPart, feetBodyPart, onePieceBodyPart, allDressBodyPart]);

const storedBodyPartOfRenderSlot: Readonly<Record<Exclude<ArmorRenderSlot, 2>, number>> = { 0: feetBodyPart, 1: legsBodyPart, 3: glovesBodyPart };

const coveredElementOfSlotByChestBodyPart: Readonly<Record<number, Readonly<Partial<Record<ArmorRenderSlot, number>>>>> = {
  [chestBodyPart]: { 2: 0 },
  [onePieceBodyPart]: { 2: 0, 1: 1 },
  [allDressBodyPart]: { 2: 0, 1: 1, 3: 2, 0: 3 },
};

export type ArmorMeshTypeOfProfile =
  | { readonly status: "resolved"; readonly meshType: number }
  | { readonly status: "gap"; readonly reason: string };

export interface ArmorRenderSlotDefault {
  readonly status: "default";
  readonly slot: ArmorRenderSlot;
  readonly itemId: number | null;
  readonly reason: string | null;
}

export interface ArmorRenderSlotCell {
  readonly status: "cell";
  readonly slot: ArmorRenderSlot;
  readonly itemId: number;
  readonly catalogId: string;
  readonly element: number;
  readonly primaryMesh: string;
  readonly primaryTexture: string | null;
  readonly namedGaps: readonly string[];
}

export interface ArmorRenderSlotEmpty {
  readonly status: "empty";
  readonly slot: ArmorRenderSlot;
  readonly itemId: number;
  readonly catalogId: string;
  readonly element: number;
  readonly namedGaps: readonly string[];
}

export type ArmorRenderSlotRead = ArmorRenderSlotDefault | ArmorRenderSlotCell | ArmorRenderSlotEmpty;

export interface ArmorEquipmentGap {
  readonly status: "gap";
  readonly bodyPart: number;
  readonly itemId: number;
  readonly reason: string;
}

export interface ArmorRenderSlotsResolution {
  readonly slots: readonly ArmorRenderSlotRead[];
  readonly gaps: readonly ArmorEquipmentGap[];
  readonly rule: string;
  readonly namedGaps: readonly string[];
}

export interface ArmorCellPackageIdentity {
  readonly sourceObject: string;
  readonly materialZeroObject: string | null;
}

interface EquippedArmorItem {
  readonly bodyPart: number;
  readonly slot: BodyPartEquipmentSlot;
  readonly itemId: number;
}

interface ArmorSlotItem {
  readonly item: EquippedArmorItem;
  readonly element: number;
}

type ArmorItemRecordRead =
  | { readonly status: "record"; readonly armorMeshTypeByCatalogId: Readonly<Record<string, NativeArmorMeshTypeRead>>; readonly catalogIds: readonly string[] }
  | { readonly status: "default"; readonly reason: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readArmorMeshTypeOfProfile(profile: Pick<NativePlayerProfile, "id" | "sourceEvidence">): ArmorMeshTypeOfProfile {
  const { actorClassDefaults, animationFamilies } = profile.sourceEvidence;
  if (!isPlainObject(actorClassDefaults) || typeof actorClassDefaults.class !== "string" || actorClassDefaults.class.length === 0) {
    throw new Error(`Native player profile ${profile.id} sourceEvidence.actorClassDefaults has no mesh class.`);
  }
  if (!isPlainObject(animationFamilies) || !Number.isSafeInteger(animationFamilies.meshType)) {
    throw new Error(`Native player profile ${profile.id} sourceEvidence.animationFamilies has no integer meshType.`);
  }
  const meshClass = actorClassDefaults.class, meshType = playerMeshTypeOfClass.get(meshClass);
  if (meshType === undefined) return { status: "gap", reason: `${armorMeshTypeClassUnmappedReasonPrefix}${meshClass}` };
  if (meshType !== animationFamilies.meshType) {
    throw new Error(`Native player profile ${profile.id} mesh class ${meshClass} has mesh type ${meshType}, but its animationFamilies meshType is `
      + `${String(animationFamilies.meshType)}.`);
  }
  return { status: "resolved", meshType };
}

function bodyPartOfEquipmentSlot(slot: BodyPartEquipmentSlot): number {
  return Number(slot.slice(slot.indexOf(":") + 1));
}

function equippedArmorFieldItems(equipment: WorldEntity["equipment"]): { readonly armorItems: readonly EquippedArmorItem[]; readonly gaps: readonly ArmorEquipmentGap[] } {
  const armorItems: EquippedArmorItem[] = [], gaps: ArmorEquipmentGap[] = [];
  for (const [slot, itemId] of equippedBodyPartItemIds(equipment)) {
    if (itemId === 0 || isWeaponHandSlot(slot)) continue;
    const bodyPart = bodyPartOfEquipmentSlot(slot);
    if (armorFieldBodyParts.has(bodyPart)) armorItems.push({ bodyPart, slot, itemId });
    else gaps.push({ status: "gap", bodyPart, itemId, reason: `${equipmentSlotMeaningUndecodedReasonPrefix}${bodyPart}` });
  }
  return { armorItems, gaps };
}

function chestFieldItem(armorItems: readonly EquippedArmorItem[]): EquippedArmorItem | null {
  const chestItems = armorItems.filter(item => chestFieldBodyParts.includes(item.bodyPart));
  if (chestItems.length > 1) {
    throw new Error(`${armorChestFieldTwoItemsReason}: User+0xc0 holds one item, but ${chestItems.map(item => `${item.slot}=${item.itemId}`).join(" and ")} are equipped.`);
  }
  return chestItems[0] ?? null;
}

function armorSlotItem(slot: ArmorRenderSlot, armorItems: readonly EquippedArmorItem[], chest: EquippedArmorItem | null): ArmorSlotItem | null {
  const coveredElement = chest === null ? undefined : coveredElementOfSlotByChestBodyPart[chest.bodyPart]?.[slot];
  if (chest !== null && coveredElement !== undefined) return { item: chest, element: coveredElement };
  if (slot === 2) return null;
  const stored = armorItems.find(item => item.bodyPart === storedBodyPartOfRenderSlot[slot]);
  return stored === undefined ? null : { item: stored, element: 0 };
}

function isItemCatalogRecord(record: Extract<NativeCatalogLookup, { readonly status: "converted" }>["record"]): record is NativeItemCatalogRecord {
  return "itemId" in record && "catalogIds" in record;
}

function readArmorItemRecord(item: EquippedArmorItem, lookup: NativeCatalogLookup): ArmorItemRecordRead {
  if (lookup.status !== "converted") return { status: "default", reason: lookup.reason };
  const record = lookup.record;
  if (!isItemCatalogRecord(record)) throw new Error(`Native catalog ${lookup.key} does not hold an item catalog record.`);
  if (record.slot !== item.slot) return { status: "default", reason: `${lookup.key} converted for ${record.slot}, not ${item.slot}` };
  if (record.armorMeshTypeByCatalogId === undefined) throw new Error(`Native catalog ${lookup.key} in armor field ${item.slot} holds no armor item model records.`);
  return { status: "record", armorMeshTypeByCatalogId: record.armorMeshTypeByCatalogId, catalogIds: record.catalogIds };
}

function addMeshNamedGaps(itemId: number, cell: NativeArmorMeshTypeCell): readonly string[] {
  return cell.addMesh !== null || cell.addTexture !== null ? [`armor-add-mesh-route-unported:${itemId}:${cell.element}`] : [];
}

function resolveArmorSlot(slot: ArmorRenderSlot, slotItem: ArmorSlotItem | null, meshTypeOfProfile: ArmorMeshTypeOfProfile,
  lookupOfItem: (itemId: number) => NativeCatalogLookup): ArmorRenderSlotRead {
  if (slotItem === null) return { status: "default", slot, itemId: null, reason: null };
  const { item, element } = slotItem, itemId = item.itemId;
  const keepDefault = (reason: string): ArmorRenderSlotDefault => ({ status: "default", slot, itemId, reason });
  if (meshTypeOfProfile.status === "gap") return keepDefault(meshTypeOfProfile.reason);
  const record = readArmorItemRecord(item, lookupOfItem(itemId));
  if (record.status === "default") return keepDefault(record.reason);
  const primaryColumnOrdinal = 2 * meshTypeOfProfile.meshType;
  const catalogId = record.catalogIds.find(id => parseItemModelRecordId(id)?.raceColumnOrdinal === primaryColumnOrdinal);
  if (catalogId === undefined) return keepDefault(`armor-column-record-absent:${itemId}:${primaryColumnOrdinal}`);
  const armorMeshTypeRead = record.armorMeshTypeByCatalogId[catalogId];
  if (armorMeshTypeRead === undefined) throw new Error(`Native catalog item model ${catalogId} has no armorMeshType read.`);
  if (armorMeshTypeRead.status === "gap") return keepDefault(armorMeshTypeRead.reason);
  const cell = armorMeshTypeRead.armorMeshType.cells?.find(candidate => candidate.element === element);
  if (cell === undefined) return keepDefault(`armor-element-cell-unserved:${itemId}:${element}`);
  const namedGaps = addMeshNamedGaps(itemId, cell);
  if (cell.primaryMesh === null) return { status: "empty", slot, itemId, catalogId, element, namedGaps };
  return { status: "cell", slot, itemId, catalogId, element, primaryMesh: cell.primaryMesh, primaryTexture: cell.primaryTexture, namedGaps };
}

export function resolveArmorRenderSlots(equipment: WorldEntity["equipment"], meshTypeOfProfile: ArmorMeshTypeOfProfile,
  lookupOfItem: (itemId: number) => NativeCatalogLookup): ArmorRenderSlotsResolution {
  const { armorItems, gaps } = equippedArmorFieldItems(equipment);
  const chest = chestFieldItem(armorItems);
  const slots = armorRenderSlots.map(slot => resolveArmorSlot(slot, armorSlotItem(slot, armorItems, chest), meshTypeOfProfile, lookupOfItem));
  return { slots, gaps, rule: armorRenderSlotRule, namedGaps: armorRenderSlotNamedGaps };
}

function sameObjectName(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function isGroupOmittedFromArmorTexture(materialZero: string, primaryTexture: string): boolean {
  const materialSegments = materialZero.toLowerCase().split("."), textureSegments = primaryTexture.toLowerCase().split(".");
  return textureSegments.length === 2 && materialSegments.length >= 3 && materialSegments[0] === textureSegments[0]
    && materialSegments[materialSegments.length - 1] === textureSegments[1];
}

export function confirmArmorCellPackage(cell: ArmorRenderSlotCell, identity: ArmorCellPackageIdentity): ArmorRenderSlotCell | ArmorRenderSlotDefault {
  const { slot, itemId, element, catalogId, primaryTexture } = cell;
  if (!sameObjectName(identity.sourceObject, cell.primaryMesh)) {
    return { status: "default", slot, itemId, reason: `armor-element-model-record-unserved:${itemId}:${element}` };
  }
  const materialZero = identity.materialZeroObject;
  if (materialZero === null && primaryTexture === null) return cell;
  if (materialZero !== null && primaryTexture !== null) {
    if (sameObjectName(materialZero, primaryTexture)) return cell;
    if (isGroupOmittedFromArmorTexture(materialZero, primaryTexture)) {
      return { status: "default", slot, itemId, reason: `armor-texture-group-resolution-unverified:${itemId}:${element}` };
    }
  }
  throw new Error(`Native armor item model ${catalogId} element ${element} material slot 0 is ${String(materialZero)}, `
    + `but the served primaryTexture is ${String(primaryTexture)}.`);
}
