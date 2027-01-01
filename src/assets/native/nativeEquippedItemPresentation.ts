import type { AssetPackage } from "../package/readAssetPackage";
import { combineLinkedSkeletalMeshReads, unresolvedLinkedSkeletalMesh, type PawnLinkedSkeletalMeshRead } from "../../animation/pawnLinkedSkeletalMesh";
import type { BodyPartEquipmentSlot, WorldEntity } from "../../world/worldTypes";
import { describeNativeCatalogLookup, itemCatalogRecordSlotMismatchReason, parseItemModelRecordId, type NativeCatalogLookup } from "./nativeCatalogIndex";
import { resolveNativeCharacterBoneAnchor, type BoneAnchorProfile } from "./nativeCharacterBoneAnchor";
import { equipmentSlotMeaningUndecodedReasonPrefix } from "./nativeEquipmentGapNames";
import { remotePawnWeaponAttachUnwiredReason } from "./remotePawnWeaponAttachGap";
import { sortedEquippedHandSlotItemIds } from "./nativeWeaponAnimType";
import { resolveWeaponAttachRenderSlots, type WeaponAttachIdMode, type WeaponAttachRenderSlot,
  type WeaponAttachRenderSlotRoute } from "./nativeWeaponAttachSlot";
import { weaponAttachScale, type WeaponAttachScale, type WeaponAttachScaleInputs } from "./nativeWeaponAttachTransform";
import type { WeaponHandnessOfItem } from "./weapongrpHandness";
import type { ArmorRenderSlot, ArmorRenderSlotCell, ArmorRenderSlotsResolution } from "./nativeArmorRenderSlots";
import type { CharacterDefaultBodyPart } from "./nativeCharacterDefaultBodyParts";
import type { NativePlayerProfile } from "./loadNativePlayerProfiles";

export type EquippedItemPresentation =
  | { readonly kind: "weapon-attach"; readonly catalogId: string; readonly sourceObject: string; readonly boneName: string;
    readonly route: WeaponAttachRenderSlotRoute; readonly scale: WeaponAttachScale }
  | { readonly kind: "gap"; readonly reason: string };

export interface PawnWeaponAttachInputs {
  readonly rowOfItem: WeaponHandnessOfItem;
  readonly collision: WeaponAttachScaleInputs;
}

export type ArmorProfile = Pick<NativePlayerProfile, "id" | "sourceEvidence">;

export interface EquippedItemCharacter {
  readonly asset: AssetPackage;
  readonly boneAnchorProfile?: BoneAnchorProfile;
  readonly armorProfile?: ArmorProfile;
  readonly weaponAttach?: PawnWeaponAttachInputs & { readonly idMode: WeaponAttachIdMode };
}

export type WeaponRenderSlotStep =
  | { readonly kind: "present"; readonly route: WeaponAttachRenderSlotRoute; readonly scale: WeaponAttachScale }
  | { readonly kind: "gap"; readonly diagnostic: string };

export interface WeaponRenderSlotSteps {
  readonly steps: readonly WeaponRenderSlotStep[];
  readonly linkedSkeletalMesh: PawnLinkedSkeletalMeshRead;
}

const weaponBodyPartRouteUndecodedReasonPrefix = "weapon-attach-body-part-route-undecoded:";

export function renderSlotDiagnostic(slot: WeaponAttachRenderSlot | ArmorRenderSlot, diagnostic: string): string {
  return `slot ${slot} ${diagnostic}`;
}

export function renderSlotDiagnosticOf(diagnostics: readonly string[], slot: WeaponAttachRenderSlot | ArmorRenderSlot): string | null {
  const prefix = renderSlotDiagnostic(slot, "");
  return diagnostics.find(diagnostic => diagnostic.startsWith(prefix))?.slice(prefix.length) ?? null;
}

function gap(reason: string): EquippedItemPresentation {
  return { kind: "gap", reason };
}

type ItemModelRecordRead = { readonly catalogId: string; readonly isArmor: boolean; readonly bodyPart: number } | { readonly gapReason: string };

function readItemModelRecord(slot: BodyPartEquipmentSlot, lookup: NativeCatalogLookup): ItemModelRecordRead {
  if (lookup.status !== "converted") return { gapReason: describeNativeCatalogLookup(lookup) };
  const record = lookup.record;
  if (!("itemId" in record) || !("catalogIds" in record)) return { gapReason: `${lookup.key} does not hold an item catalog record` };
  const slotMismatchReason = itemCatalogRecordSlotMismatchReason(lookup.key, record, slot);
  if (slotMismatchReason !== null) return { gapReason: slotMismatchReason };
  const catalogId = record.catalogIds[0];
  const identity = catalogId === undefined ? null : parseItemModelRecordId(catalogId);
  if (catalogId === undefined || identity === null || identity.bodyPart === null) return { gapReason: `${lookup.key} names no item model record` };
  return { catalogId, isArmor: identity.unitKind === "armor", bodyPart: identity.bodyPart };
}

export function bodyPartItemGapReason(slot: BodyPartEquipmentSlot, lookup: NativeCatalogLookup): string {
  const read = readItemModelRecord(slot, lookup);
  if ("gapReason" in read) return read.gapReason;
  const reasonPrefix = read.isArmor ? equipmentSlotMeaningUndecodedReasonPrefix : weaponBodyPartRouteUndecodedReasonPrefix;
  return `${lookup.key} gap: ${reasonPrefix}${read.bodyPart}`;
}

export async function weaponRenderSlotSteps(equipment: WorldEntity["equipment"], character: EquippedItemCharacter): Promise<WeaponRenderSlotSteps> {
  const weaponAttach = character.weaponAttach;
  if (!weaponAttach) {
    const itemIds = sortedEquippedHandSlotItemIds(equipment);
    return { steps: itemIds.map(itemId => ({ kind: "gap", diagnostic: `item:${itemId} gap: ${remotePawnWeaponAttachUnwiredReason}` })),
      linkedSkeletalMesh: combineLinkedSkeletalMeshReads(itemIds.map(itemId =>
        unresolvedLinkedSkeletalMesh(`weapon item ${itemId} ${remotePawnWeaponAttachUnwiredReason}`))) };
  }
  const { slots, linkedSkeletalMesh } = await resolveWeaponAttachRenderSlots(equipment, weaponAttach.rowOfItem, weaponAttach.idMode);
  const scale = weaponAttachScale(weaponAttach.collision);
  const steps = slots.flatMap((read): WeaponRenderSlotStep[] => {
    if (read.status === "empty") return [];
    if (read.status === "gap") return [{ kind: "gap", diagnostic: renderSlotDiagnostic(read.slot, `item:${read.itemId} gap: ${read.reason}`) }];
    return [{ kind: "present", route: read, scale }];
  });
  return { steps, linkedSkeletalMesh };
}

export function presentWeaponAttachRoute(step: Extract<WeaponRenderSlotStep, { readonly kind: "present" }>, lookup: NativeCatalogLookup,
  character: Pick<EquippedItemCharacter, "asset" | "boneAnchorProfile">): EquippedItemPresentation {
  const { route, scale } = step;
  const read = readItemModelRecord(route.equipmentSlot, lookup);
  if ("gapReason" in read) return gap(read.gapReason);
  if (read.isArmor) return gap(`${lookup.key} gap: ${equipmentSlotMeaningUndecodedReasonPrefix}${read.bodyPart}`);
  if (route.meshElement !== 0) return gap(`${lookup.key} gap: weapon-mesh-element-record-unserved:${route.itemId}:${route.meshElement}`);
  const boneAnchor = resolveNativeCharacterBoneAnchor(character.boneAnchorProfile, character.asset, route.boneProperty);
  if (!boneAnchor.binding) return gap(`${lookup.key} gap: ${boneAnchor.reason}`);
  return { kind: "weapon-attach", catalogId: read.catalogId, sourceObject: boneAnchor.binding.sourceObject, boneName: boneAnchor.binding.boneName,
    route, scale };
}

export const armorPawnPlayerProfileAbsentReason = "armor-pawn-player-profile-absent";
const armorHardCodedSwapPackageUnservedReasonPrefix = "armor-hard-coded-swap-package-unserved:";

export type ArmorRenderSlotStep =
  | { readonly kind: "default"; readonly slot: ArmorRenderSlot; readonly itemId: number | null; readonly defaultSourceObject: string | null;
    readonly gap: string | null }
  | { readonly kind: "empty"; readonly slot: ArmorRenderSlot; readonly itemId: number; readonly defaultSourceObject: string; readonly catalogId: string;
    readonly element: number; readonly namedGaps: readonly string[] }
  | { readonly kind: "cell"; readonly slot: ArmorRenderSlot; readonly itemId: number; readonly defaultSourceObject: string; readonly cell: ArmorRenderSlotCell };

export function armorItemGap(itemId: number | null, reason: string): string {
  return `${itemId === null ? "item:none" : `item:${itemId}`} gap: ${reason}`;
}

export function armorRenderSlotSteps(resolution: ArmorRenderSlotsResolution, defaultBodyParts: readonly CharacterDefaultBodyPart[]): readonly ArmorRenderSlotStep[] {
  return resolution.slots.map((read): ArmorRenderSlotStep => {
    const { slot, itemId } = read, defaultBodyPart = defaultBodyParts.find(part => part.slot === slot);
    if (defaultBodyPart === undefined) throw new Error(`Character default body parts hold no render slot ${slot}.`);
    const defaultSourceObject = defaultBodyPart.status === "served" ? defaultBodyPart.sourceObject : null;
    if (read.status === "default") return { kind: "default", slot, itemId, defaultSourceObject, gap: read.reason === null ? null : armorItemGap(itemId, read.reason) };
    if (read.status === "hard-coded-swap") {
      return { kind: "default", slot, itemId, defaultSourceObject, gap: armorItemGap(itemId, `${armorHardCodedSwapPackageUnservedReasonPrefix}${read.primaryMesh}`) };
    }
    if (defaultBodyPart.status === "gap") return { kind: "default", slot, itemId, defaultSourceObject, gap: armorItemGap(itemId, defaultBodyPart.reason) };
    if (read.status === "empty") {
      return { kind: "empty", slot, itemId: read.itemId, defaultSourceObject: defaultBodyPart.sourceObject, catalogId: read.catalogId, element: read.element,
        namedGaps: read.namedGaps };
    }
    return { kind: "cell", slot, itemId: read.itemId, defaultSourceObject: defaultBodyPart.sourceObject, cell: read };
  });
}
