import type { BodyPartEquipmentSlot, WorldEntity } from "../../world/worldTypes";
import { equippedHandFieldItems, isWeaponHandSlot, type EquippedHandFieldItems } from "./nativeWeaponAnimType";
import type { WeaponHandnessOfItem, WeaponHandnessRecord } from "./weapongrpHandness";

export const rightHandAttachSlot = 10;
const weaponRecordTag = 0;
const handTypeHandness = 0;
const oneHandedHandness = 1;
const dualHandness = 3;
const bowHandness = 5;
const dualFistHandness = 7;
const bodyPartSlotPrefix = "body-part:";

export const weaponAttachSlotRule = "slot 10 takes a positive R (User+0xb4, body part 7), else a positive B (User+0xd0, body part 14), and accepts weapongrp handness != 5"
  + " with mesh element 0, in both ID modes (selectorAlgorithm, weapon-attach-bones.json 57e74460 via verified-equipment.md Q7);"
  + " the row must be a weapon row (tag 0) with add_bone 0 (row+0x160, DDF UNK_2, EQ-1 q4 f84691ad); live in the offline viewer"
  + " sword 7826 landed at +0xb4 and render slot 10 through CharInfo class IDs (eq1-q1 d118bab8, manifest 49fbf800)";

export const weaponAttachRouteNamedGaps: readonly string[] = [
  "user-item-field-writer-unverified",
  "user-info-object-id-path-not-run-live",
];

export interface WeaponAttachSlotRoute {
  readonly status: "routed";
  readonly slot: typeof rightHandAttachSlot;
  readonly equipmentSlot: BodyPartEquipmentSlot;
  readonly field: "right-hand" | "both-hands";
  readonly itemId: number;
  readonly handness: number;
  readonly boneProperty: "RightHandBone";
  readonly meshElement: 0;
  readonly rule: string;
  readonly namedGaps: readonly string[];
}

export interface WeaponAttachSlotGap {
  readonly status: "gap";
  readonly equipmentSlot: BodyPartEquipmentSlot;
  readonly itemId: number;
  readonly reason: string;
}

export type WeaponAttachSlotRead = WeaponAttachSlotRoute | WeaponAttachSlotGap;

function slotGap(equipmentSlot: BodyPartEquipmentSlot, itemId: number, reason: string): WeaponAttachSlotGap {
  return { status: "gap", equipmentSlot, itemId, reason };
}

async function readWeaponRow(equipmentSlot: BodyPartEquipmentSlot, itemId: number, rowOfItem: WeaponHandnessOfItem): Promise<WeaponHandnessRecord | WeaponAttachSlotGap> {
  const read = await rowOfItem(itemId);
  if (read.status === "unresolved") return slotGap(equipmentSlot, itemId, read.reason);
  if (read.status === "unlisted" || read.record.tag !== weaponRecordTag) return slotGap(equipmentSlot, itemId, `weapon-attach-row-outside-selector-scope:${itemId}`);
  if (read.record.addBone !== 0) return slotGap(equipmentSlot, itemId, `weapon-attach-add-bone-route-unported:${itemId}`);
  return read.record;
}

function otherHandFieldGap(equipmentSlot: BodyPartEquipmentSlot, fields: EquippedHandFieldItems, itemId: number, handness: number): WeaponAttachSlotGap {
  const isLeftHandField = fields.leftHand?.slot === equipmentSlot;
  if (handness === bowHandness) return slotGap(equipmentSlot, itemId, `weapon-attach-bow-slot-11-unported:${itemId}`);
  if (isLeftHandField && handness === handTypeHandness) return slotGap(equipmentSlot, itemId, `weapon-attach-shield-left-arm-route-unported:${itemId}`);
  if (isLeftHandField && handness === oneHandedHandness) {
    return slotGap(equipmentSlot, itemId, `weapon-attach-left-hand-one-handed-route-unported:${itemId}`);
  }
  return slotGap(equipmentSlot, itemId, `weapon-attach-route-unverified:${equipmentSlot}:${handness}:${itemId}`);
}

export async function resolveWeaponAttachSlot(equipmentSlot: BodyPartEquipmentSlot, equipment: WorldEntity["equipment"],
  rowOfItem: WeaponHandnessOfItem): Promise<WeaponAttachSlotRead> {
  const itemId = equipment?.[equipmentSlot];
  if (itemId === undefined) throw new Error(`No item is equipped in ${equipmentSlot}.`);
  if (!isWeaponHandSlot(equipmentSlot)) {
    return slotGap(equipmentSlot, itemId, `weapon-attach-body-part-route-undecoded:${equipmentSlot.slice(bodyPartSlotPrefix.length)}`);
  }
  const row = await readWeaponRow(equipmentSlot, itemId, rowOfItem);
  if ("status" in row) return row;
  if (row.handness === dualHandness || row.handness === dualFistHandness) {
    return slotGap(equipmentSlot, itemId, `weapon-attach-dual-handness-unported:${row.handness}:${itemId}`);
  }
  const fields = equippedHandFieldItems(equipment), slotTenItem = fields.rightHand ?? fields.bothHands;
  if (slotTenItem?.slot !== equipmentSlot) return otherHandFieldGap(equipmentSlot, fields, itemId, row.handness);
  if (row.handness === bowHandness) return slotGap(equipmentSlot, itemId, `weapon-attach-bow-slot-11-unported:${itemId}`);
  const namedGaps = row.handness === handTypeHandness ? [...weaponAttachRouteNamedGaps, `weapon-attach-right-arm-slot-12-unported:${itemId}`] : weaponAttachRouteNamedGaps;
  return { status: "routed", slot: rightHandAttachSlot, equipmentSlot, field: slotTenItem === fields.rightHand ? "right-hand" : "both-hands",
    itemId, handness: row.handness, boneProperty: "RightHandBone", meshElement: 0, rule: weaponAttachSlotRule, namedGaps };
}
