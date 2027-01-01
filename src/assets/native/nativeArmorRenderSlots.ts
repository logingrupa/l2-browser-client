import type { BodyPartEquipmentSlot, WorldEntity } from "../../world/worldTypes";
import { combineLinkedSkeletalMeshReads, linkedSkeletalMeshOfItem, noLinkedSkeletalMesh, unresolvedLinkedSkeletalMesh,
  type PawnLinkedSkeletalMeshRead } from "../../animation/pawnLinkedSkeletalMesh";
import type { AssetPackage } from "../package/readAssetPackage";
import { readActorModelSlotZeroMaterialRoot, servedSlotMaterialRootRule } from "./actorMaterialPrograms";
import type { NativeArmorMeshTypeCell, NativeArmorMeshTypeRead } from "./nativeArmorMeshType";
import { itemCatalogRecordSlotMismatchReason, parseItemModelRecordId, type NativeCatalogLookup, type NativeItemCatalogRecord } from "./nativeCatalogIndex";
import { equippedBodyPartItemIds } from "./equippedBodyPartItemIds";
import { equipmentSlotMeaningUndecodedReasonPrefix } from "./nativeEquipmentGapNames";
import type { NativePlayerProfile } from "./loadNativePlayerProfiles";
import { isWeaponHandSlot } from "./nativeWeaponAnimType";
import { loadMaterialOfName, materialExportOfLoad, materialFindMostRecentInMemoryUnportedGap, materialLoadOfNameRule, packageObjectKeyOfName,
  type NativeMaterialLoadOfName } from "./nativeMaterialLoadOfName";
import { pawnEquipmentApplyNamedGaps, pawnEquipmentApplyQueueRule } from "./pawnEquipmentApplyRule";
import { playerMeshTypeOfClass } from "./playerMeshTypeOfClass";

export const armorRenderSlots = [0, 1, 2, 3] as const;
export type ArmorRenderSlot = typeof armorRenderSlots[number];

export const armorMeshTypeClassUnmappedReasonPrefix = "armor-mesh-type-class-unmapped:";
export const getMeshTypeUserIdsUnwiredGap = "get-mesh-type-user-ids-unwired";
export const getPcMeshNameHardCodedSwapsUnportedGap = "get-pc-mesh-name-hard-coded-swaps-unported";
export const armorAddMeshRouteUnportedReasonPrefix = "armor-add-mesh-route-unported:";
export const armorChestFieldTwoItemsReason = "armor-chest-field-two-items";
export const elfGloveSwapChestUnresolvedReasonPrefix = "elf-glove-swap-chest-unresolved:";
export const armorTextureNameAbsentInPackageReasonPrefix = "armor-texture-name-absent-in-package:";
export const armorTextureExportTableUnservedReasonPrefix = "armor-texture-export-table-unserved:";

const armorAddMeshRouteUnportedRule = `${armorAddMeshRouteUnportedReasonPrefix}<item>:<q>: SetPawnResource calls SetExMeshesNTexes 0x1062c880`
  + " (render slot, _add mesh, _add texture) for render slots 0 to 15 on every refresh; the pawn keeps a list at pawn+0x66c (count +0x670) of"
  + " {render slot, mesh, texture, instance}; None removes the first entry of that slot, the same mesh only swaps the texture, a new mesh is inserted"
  + " at the front without removing an older entry of the slot with a different mesh, so callers send None first; the list draws after the body"
  + " parts, so an _add mesh draws in addition to the part mesh (EQ-3 q2 ac3e29cb); only item 6408 uses _add in armorgrp (q 1 legs on the 7 female"
  + " bodies), and the 12 add_bone weapon rows use the same list (not run); 6408 on female bodies adds the 46-bone skirt Fighter.Skirt_FFighter with"
  + " 113 sequences that animates itself, PlayAnim starts the same sequence on the character and the skirt (channel times matched in 14 samples),"
  + " and each frame the character drives only the skirt root by copying Bip01_Spine into skirt bone 0 (EQ-3 q5 63557abb)";

const elfGloveSwapRule = "GetPcMeshName Elf glove swap: with a chest cell whose mesh holds MElf_m009_u or FElf_m006_u, the gloves keep their read only"
  + " when the chest and glove textures both hold MElf_m009_t or FElf_m006_t and the two characters after it match (t1003 and t1006 match),"
  + " otherwise, also with no gloves worn or a None glove cell, slot 3 draws Elf.MElf_m000_g with MElf.MElf_m000_t1000_g or Elf.FElf_m000_g with"
  + " FElf.FElf_m000_t1000_g; a glove item kept on its default by a gap stays that gap, and a chest kept on its default by a gap leaves the swap"
  + ` undecided, so the glove read carries ${elfGloveSwapChestUnresolvedReasonPrefix}<chest item> (EQ-3 q3 56d1e402, 12 live getter cases)`;

const hardCodedSwapsUnportedRule = `${getPcMeshNameHardCodedSwapsUnportedGap}: the Elf glove check on a chargrp default chest, which is not an input`
  + " here; the dark elf female hair swap, where chest m003, m006 or m009 with hair style 0 gives DarkElf.FDarkElf_m000_m00_bh_u00 and"
  + " DarkElf.FDarkElf_m000_m00_ah_u00 with the texture of the same _u00 ending and its colour kept, and hair style 1 keeps its mesh (no hair render"
  + " slot or hair style input); the young-user swap, dark elf female m001 textures t01 and t02 to m005_t12 with the mesh following to m005, only at"
  + " GLanguageType 0 with a young user, which never runs because this client runs language type 1 and the language type is not a served input"
  + " (EQ-3 q3 56d1e402)";

const eq3LimitsRule = "EQ-3 limits: offline viewer with fixture packets and no server session, only the UserInfo writer and the idle OnEquipItem"
  + " branch run (RW15-1 replays the busy branch), q3 through the getters only with nothing rendered, hair styles above 1, hair accessories and the"
  + " hair cloth branch not studied, bone names compared only for MFighter, and the 6408 skirt run on the MFighter pawn with a forced female animation";

const armorTextureConfirmationRule = `cell texture against the served material slot 0, where ${servedSlotMaterialRootRule}: ${materialLoadOfNameRule}; a name`
  + " EQ-4 loaded or the survey lists with one export must be served as that export and class and draws the cell, a name found absent keeps the default"
  + ` with ${armorTextureNameAbsentInPackageReasonPrefix}<item>:<q>, and any other name served with its package and object name keeps the default with`
  + ` ${armorTextureExportTableUnservedReasonPrefix}<item>:<q>, a converter input gap until the package material export table is served; every other`
  + " mismatch refuses";

export const armorRenderSlotRule = "render slots 0 boots User+0xc8, 1 legs +0xc4, 2 chest +0xc0, 3 gloves +0xbc; without an item the slot draws the"
  + " chargrp default; cell mesh primary[q][k], texture tex[q][k], extra _add[q][k]; chest body_part 15 covers slot 1 with q 1, body_part 16 covers"
  + " slot 1 q 1, slot 3 q 2 and slot 0 q 3, a covered slot takes the chest item and skips its stored item, stored fields are not cleared; a None"
  + " cell draws no mesh and hides the default (verified-equipment.md Q6, EQ-1 q4 f84691ad, EQ-2 q6 c9d2fdc5); User field 0x98 + 4 * body_part:"
  + " 9 gloves +0xbc slot 3, 10 chest, 15 onepiece and 16 alldress +0xc0 slot 2 and the covered slots, 11 legs +0xc4 slot 1, 12 feet +0xc8 slot 0;"
  + " UserInfo writes all four as object IDs and CharInfo as class IDs, NpcInfo, PetInfo and MonRaceInfo write only +0xc0, OnPreviewInfo writes"
  + ` class IDs, and this owner resolves player pawns (EQ-3 q4 c6da6140); ${pawnEquipmentApplyQueueRule};`
  + ` k from the served profile mesh class through the skillsoundgrp caster mesh types (${getMeshTypeUserIdsUnwiredGap}); ${elfGloveSwapRule};`
  + ` ${hardCodedSwapsUnportedRule}; ${armorAddMeshRouteUnportedRule}; ${eq3LimitsRule}; ${armorTextureConfirmationRule}`;

const armorRenderSlotNamedGaps = [getMeshTypeUserIdsUnwiredGap, getPcMeshNameHardCodedSwapsUnportedGap, ...pawnEquipmentApplyNamedGaps,
  materialFindMostRecentInMemoryUnportedGap] as const;

interface ElfGloveSwap {
  readonly chestMeshMarker: string;
  readonly textureMarker: string;
  readonly gloveMesh: string;
  readonly gloveTexture: string;
}

const elfGloveSwaps: readonly ElfGloveSwap[] = [
  { chestMeshMarker: "MElf_m009_u", textureMarker: "MElf_m009_t", gloveMesh: "Elf.MElf_m000_g", gloveTexture: "MElf.MElf_m000_t1000_g" },
  { chestMeshMarker: "FElf_m006_u", textureMarker: "FElf_m006_t", gloveMesh: "Elf.FElf_m000_g", gloveTexture: "FElf.FElf_m000_t1000_g" },
];
const elfGloveTextureSetCharacterCount = 2;
const glovesRenderSlot = 3;
const chestRenderSlot = 2;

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

export interface ArmorRenderSlotHardCodedSwap {
  readonly status: "hard-coded-swap";
  readonly slot: typeof glovesRenderSlot;
  readonly itemId: number | null;
  readonly primaryMesh: string;
  readonly primaryTexture: string;
}

export type ArmorRenderSlotRead = ArmorRenderSlotDefault | ArmorRenderSlotCell | ArmorRenderSlotEmpty | ArmorRenderSlotHardCodedSwap;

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
  readonly linkedSkeletalMesh: PawnLinkedSkeletalMeshRead;
}

interface ResolvedArmorSlot {
  readonly read: ArmorRenderSlotRead;
  readonly linkedSkeletalMesh: PawnLinkedSkeletalMeshRead;
}

export interface ArmorCellPackageIdentity {
  readonly sourceObject: string;
  readonly materialZeroObject: string | null;
  readonly materialZeroClass: string | null;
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

export function isArmorFieldEquipmentSlot(slot: BodyPartEquipmentSlot): boolean {
  return armorFieldBodyParts.has(bodyPartOfEquipmentSlot(slot));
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
  const slotMismatchReason = itemCatalogRecordSlotMismatchReason(lookup.key, record, item.slot);
  if (slotMismatchReason !== null) return { status: "default", reason: slotMismatchReason };
  if (record.armorMeshTypeByCatalogId === undefined) throw new Error(`Native catalog ${lookup.key} in armor field ${item.slot} holds no armor item model records.`);
  return { status: "record", armorMeshTypeByCatalogId: record.armorMeshTypeByCatalogId, catalogIds: record.catalogIds };
}

function addMeshNamedGaps(itemId: number, cell: NativeArmorMeshTypeCell): readonly string[] {
  return cell.addMesh !== null || cell.addTexture !== null ? [`${armorAddMeshRouteUnportedReasonPrefix}${itemId}:${cell.element}`] : [];
}

function resolveArmorSlot(slot: ArmorRenderSlot, slotItem: ArmorSlotItem | null, meshTypeOfProfile: ArmorMeshTypeOfProfile,
  lookupOfItem: (itemId: number) => NativeCatalogLookup): ResolvedArmorSlot {
  if (slotItem === null) return { read: { status: "default", slot, itemId: null, reason: null }, linkedSkeletalMesh: noLinkedSkeletalMesh };
  const { item, element } = slotItem, itemId = item.itemId;
  const keepDefault = (reason: string): ResolvedArmorSlot => ({ read: { status: "default", slot, itemId, reason },
    linkedSkeletalMesh: unresolvedLinkedSkeletalMesh(`armor item ${itemId} ${reason}`) });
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
  const linkedSkeletalMesh = cell.addMesh === null ? noLinkedSkeletalMesh : linkedSkeletalMeshOfItem(itemId);
  if (cell.primaryMesh === null) return { read: { status: "empty", slot, itemId, catalogId, element, namedGaps }, linkedSkeletalMesh };
  return { read: { status: "cell", slot, itemId, catalogId, element, primaryMesh: cell.primaryMesh, primaryTexture: cell.primaryTexture, namedGaps },
    linkedSkeletalMesh };
}

function textureSetCharactersAfterMarker(texture: string | null, marker: string): string | null {
  const markerStart = texture === null ? -1 : texture.indexOf(marker);
  if (texture === null || markerStart < 0) return null;
  const setStart = markerStart + marker.length;
  return texture.slice(setStart, setStart + elfGloveTextureSetCharacterCount);
}

function markElfGloveSwapUndecided(gloves: ArmorRenderSlotRead, chestItemId: number): ArmorRenderSlotRead {
  const reason = `${elfGloveSwapChestUnresolvedReasonPrefix}${chestItemId}`;
  if (gloves.status === "cell" || gloves.status === "empty") return { ...gloves, namedGaps: [...gloves.namedGaps, reason] };
  if (gloves.status === "default" && gloves.reason === null) return { ...gloves, reason };
  return gloves;
}

function applyElfGloveSwap(chest: ArmorRenderSlotRead | undefined, gloves: ArmorRenderSlotRead): ArmorRenderSlotRead {
  if (chest?.status === "default" && chest.reason !== null && chest.itemId !== null) return markElfGloveSwapUndecided(gloves, chest.itemId);
  if (chest?.status !== "cell") return gloves;
  const swap = elfGloveSwaps.find(candidate => chest.primaryMesh.includes(candidate.chestMeshMarker));
  if (swap === undefined || (gloves.status === "default" && gloves.reason !== null)) return gloves;
  const chestSet = textureSetCharactersAfterMarker(chest.primaryTexture, swap.textureMarker);
  const gloveSet = gloves.status === "cell" ? textureSetCharactersAfterMarker(gloves.primaryTexture, swap.textureMarker) : null;
  if (chestSet !== null && chestSet === gloveSet) return gloves;
  return { status: "hard-coded-swap", slot: glovesRenderSlot, itemId: gloves.itemId, primaryMesh: swap.gloveMesh, primaryTexture: swap.gloveTexture };
}

export function resolveArmorRenderSlots(equipment: WorldEntity["equipment"], meshTypeOfProfile: ArmorMeshTypeOfProfile,
  lookupOfItem: (itemId: number) => NativeCatalogLookup): ArmorRenderSlotsResolution {
  const { armorItems, gaps } = equippedArmorFieldItems(equipment);
  const chest = chestFieldItem(armorItems);
  const resolved = armorRenderSlots.map(slot => resolveArmorSlot(slot, armorSlotItem(slot, armorItems, chest), meshTypeOfProfile, lookupOfItem));
  const resolvedSlots = resolved.map(({ read }) => read);
  const slots = resolvedSlots.map(read => read.slot === glovesRenderSlot ? applyElfGloveSwap(resolvedSlots[chestRenderSlot], read) : read);
  return { slots, gaps, rule: armorRenderSlotRule, namedGaps: armorRenderSlotNamedGaps,
    linkedSkeletalMesh: combineLinkedSkeletalMeshReads(resolved.map(({ linkedSkeletalMesh }) => linkedSkeletalMesh)) };
}

function sameObjectName(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function describeMaterialLoad(load: NativeMaterialLoadOfName): string {
  const loadedExport = materialExportOfLoad(load);
  if (loadedExport === null) return load.status;
  return `${loadedExport.materialClass} ${loadedExport.object} export ${loadedExport.exportIndex} (${load.status})`;
}

function refuseArmorCellMaterial(cell: ArmorRenderSlotCell, identity: ArmorCellPackageIdentity, loadDescription: string): never {
  throw new Error(`Native armor item model ${cell.catalogId} element ${cell.element} material slot 0 is ${String(identity.materialZeroClass)}`
    + ` ${String(identity.materialZeroObject)}, but the served primaryTexture ${String(cell.primaryTexture)} loads ${loadDescription}.`);
}

function isServedMaterialZeroOfLoad(identity: ArmorCellPackageIdentity, load: NativeMaterialLoadOfName, primaryTexture: string): boolean {
  const object = identity.materialZeroObject;
  if (object === null || load.status === "absent") return false;
  const loadedExport = materialExportOfLoad(load);
  if (loadedExport !== null) return sameObjectName(object, loadedExport.object) && identity.materialZeroClass === loadedExport.materialClass;
  return packageObjectKeyOfName(object) === packageObjectKeyOfName(primaryTexture);
}

export function readArmorCellPackageIdentity(asset: AssetPackage): ArmorCellPackageIdentity {
  const materialZero = readActorModelSlotZeroMaterialRoot(asset);
  return { sourceObject: asset.manifest.source.object, materialZeroObject: materialZero?.object ?? null, materialZeroClass: materialZero?.materialClass ?? null };
}

export function confirmArmorCellPackage(cell: ArmorRenderSlotCell, identity: ArmorCellPackageIdentity): ArmorRenderSlotCell | ArmorRenderSlotDefault {
  const { slot, itemId, element, primaryTexture } = cell;
  if (!sameObjectName(identity.sourceObject, cell.primaryMesh)) {
    return { status: "default", slot, itemId, reason: `armor-element-model-record-unserved:${itemId}:${element}` };
  }
  if (primaryTexture === null) return identity.materialZeroObject === null ? cell : refuseArmorCellMaterial(cell, identity, "no material");
  const load = loadMaterialOfName(primaryTexture);
  if (load.status === "absent" && identity.materialZeroObject === null) {
    return { status: "default", slot, itemId, reason: `${armorTextureNameAbsentInPackageReasonPrefix}${itemId}:${element}` };
  }
  if (!isServedMaterialZeroOfLoad(identity, load, primaryTexture)) return refuseArmorCellMaterial(cell, identity, describeMaterialLoad(load));
  return materialExportOfLoad(load) !== null ? cell : { status: "default", slot, itemId, reason: `${armorTextureExportTableUnservedReasonPrefix}${itemId}:${element}` };
}
