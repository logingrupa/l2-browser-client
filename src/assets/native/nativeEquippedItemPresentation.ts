import type { AssetPackage } from "../package/readAssetPackage";
import type { BodyPartEquipmentSlot, WorldEntity } from "../../world/worldTypes";
import { describeNativeCatalogLookup, parseItemModelRecordId, type NativeCatalogLookup } from "./nativeCatalogIndex";
import type { NativePlayerProfile } from "./loadNativePlayerProfiles";
import { resolveNativeCharacterHandAnchor } from "./nativeCharacterHandAnchor";
import { resolveWeaponAttachSlot, type WeaponAttachSlotRoute } from "./nativeWeaponAttachSlot";
import { weaponAttachScale, type WeaponAttachScale, type WeaponAttachScaleInputs } from "./nativeWeaponAttachTransform";
import type { WeaponHandnessOfItem } from "./weapongrpHandness";

export type EquippedItemPresentation =
  | { readonly kind: "weapon-attach"; readonly catalogId: string; readonly sourceObject: string; readonly boneName: string;
    readonly route: WeaponAttachSlotRoute; readonly scale: WeaponAttachScale }
  | { readonly kind: "gap"; readonly reason: string };

export type HandAnchorProfile = Pick<NativePlayerProfile, "sourceObject" | "sourceEvidence">;

export interface LocalPlayerWeaponAttachInputs {
  readonly rowOfItem: WeaponHandnessOfItem;
  readonly collision: WeaponAttachScaleInputs;
}

export interface EquippedItemCharacter {
  readonly asset: AssetPackage;
  readonly handAnchorProfile?: HandAnchorProfile;
  readonly localPlayerWeaponAttach?: LocalPlayerWeaponAttachInputs;
}

const equipmentSlotMeaningUndecodedReasonPrefix = "equipment-slot-meaning-undecoded:";
const remotePawnWeaponAttachReason = "weapon-attach-remote-pawn-class-id-path-unwired";

function gap(reason: string): EquippedItemPresentation {
  return { kind: "gap", reason };
}

export async function presentEquippedItem(slot: BodyPartEquipmentSlot, lookup: NativeCatalogLookup, equipment: WorldEntity["equipment"],
  character: EquippedItemCharacter): Promise<EquippedItemPresentation> {
  if (lookup.status !== "converted") return gap(describeNativeCatalogLookup(lookup));
  const record = lookup.record;
  if (!("itemId" in record) || !("catalogIds" in record)) return gap(`${lookup.key} does not hold an item catalog record`);
  if (record.slot !== slot) return gap(`${lookup.key} converted for ${record.slot}, not ${slot}`);
  const catalogId = record.catalogIds[0];
  const identity = catalogId === undefined ? null : parseItemModelRecordId(catalogId);
  if (catalogId === undefined || identity === null) return gap(`${lookup.key} names no item model record`);
  if (identity.unitKind === "armor") return gap(`${lookup.key} gap: ${equipmentSlotMeaningUndecodedReasonPrefix}${identity.bodyPart}`);
  const weaponAttach = character.localPlayerWeaponAttach;
  if (!weaponAttach) return gap(`${lookup.key} gap: ${remotePawnWeaponAttachReason}`);
  const route = await resolveWeaponAttachSlot(slot, equipment, weaponAttach.rowOfItem);
  if (route.status === "gap") return gap(`${lookup.key} gap: ${route.reason}`);
  const handAnchor = resolveNativeCharacterHandAnchor(character.handAnchorProfile, character.asset);
  if (!handAnchor.binding) return gap(`${lookup.key} gap: ${handAnchor.reason}`);
  return { kind: "weapon-attach", catalogId, sourceObject: handAnchor.binding.sourceObject, boneName: handAnchor.binding.boneName,
    route, scale: weaponAttachScale(weaponAttach.collision) };
}
