import type { BodyPartEquipmentSlot, WorldEntity } from "../../world/worldTypes";
import type { ActorClassDefaultBoneProperty } from "./nativeCharacterBoneAnchor";
import { equippedHandFieldItems, type EquippedHandSlotItem } from "./nativeWeaponAnimType";
import type { WeaponHandnessOfItem, WeaponHandnessRecord } from "./weapongrpHandness";

export const weaponAttachRenderSlots = [10, 11, 12, 13] as const;
export type WeaponAttachRenderSlot = typeof weaponAttachRenderSlots[number];
export type WeaponAttachIdMode = "direct-class-id" | "object-id";
export type WeaponAttachField = "right-hand" | "left-hand" | "both-hands";
type WeaponAttachMeshElement = 0 | 1;

const weaponRecordTag = 0;
const handTypeHandness = 0;
const oneHandedHandness = 1;
const dualHandness = 3;
const bowHandness = 5;
const dualFistHandness = 7;
const leftExceptionHandnesses: ReadonlySet<number> = new Set([dualHandness, bowHandness, dualFistHandness]);
const twoMeshHandnesses: ReadonlySet<number> = new Set([dualHandness, dualFistHandness]);

const bonePropertyOfRenderSlot: Readonly<Record<WeaponAttachRenderSlot, ActorClassDefaultBoneProperty>> = {
  10: "RightHandBone", 11: "LeftHandBone", 12: "RightArmBone", 13: "LeftArmBone",
};

const selectorAlgorithmTextOfIdMode: Readonly<Record<WeaponAttachIdMode, Readonly<Record<WeaponAttachRenderSlot, string>>>> = {
  "direct-class-id": {
    10: "Choose positive R, else positive B. Accept type != 5.",
    11: "If B and L are positive: choose B and accept type 5. Else if L positive: choose L and accept type 1, or User+8 != 0 with type in {3,5,7}."
      + " Else if B positive: choose B and accept type in {3,5,7}. Else choose positive R and accept type 5.",
    12: "Choose positive B, else positive R. Accept type 0.",
    13: "Choose positive L. Accept type 0.",
  },
  "object-id": {
    10: "Choose positive R, else positive B. Accept type != 5.",
    11: "If B and L are positive: choose B and accept type 5. Else if L positive: choose L and accept type 1. Else if B positive: choose B and accept type"
      + " in {3,5,7}. Else choose positive R and accept type 5.",
    12: "Choose positive R, else positive B. Accept type 0.",
    13: "Choose positive L. Accept type 0.",
  },
};

const idModeSourceText: Readonly<Record<WeaponAttachIdMode, string>> = {
  "direct-class-id": "directClassIDMode (User+0x94 = 0, CharInfo 0x104366f0, EQ-1 q1 194ffb7b)",
  "object-id": "objectIDMode (User+0x94 = 1, UserInfo 0x104342f0, EQ-1 q1 194ffb7b)",
};

const selectorSourceText = "R = User+0xb4 (body part 7), L = User+0xb8 (body part 8), B = User+0xd0 (body part 14), type = weapongrp handness"
  + " (row+0xd8); element 1 on slot 11 for type 3 and 7 (weapon-mesh-element); scope: positive IDs of weapon rows (tag 0), add_bone row+0x160 gated"
  + " after selection (finalMeshGate; DDF UNK_2, EQ-1 q4 f84691ad); selectorAlgorithm, weapon-attach-bones.json 57e74460 via verified-equipment.md Q7;"
  + " live through CharInfo class IDs in the offline viewer: sword 7826 at +0xb4 on render slot 10, bow 13 at +0xd0 on 11, shield 20 at +0xb8 on 13,"
  + " sword+shield on 10 and 13 (eq1-q1 d118bab8, manifest 49fbf800)";

export function weaponAttachSelectorRule(idMode: WeaponAttachIdMode, slot: WeaponAttachRenderSlot): string {
  return `slot ${slot}: ${selectorAlgorithmTextOfIdMode[idMode][slot]} ${idModeSourceText[idMode]}; ${selectorSourceText}`;
}

const weaponAttachRouteNamedGapsOfBothIdModes: readonly string[] = ["user-item-field-writer-unverified", "pawn-weapon-render-mask-unserved"];

export const weaponAttachRouteNamedGapsOfIdMode: Readonly<Record<WeaponAttachIdMode, readonly string[]>> = {
  "direct-class-id": weaponAttachRouteNamedGapsOfBothIdModes,
  "object-id": [...weaponAttachRouteNamedGapsOfBothIdModes, "user-info-object-id-path-not-run-live"],
};

export interface WeaponAttachRenderSlotRoute {
  readonly status: "routed";
  readonly slot: WeaponAttachRenderSlot;
  readonly idMode: WeaponAttachIdMode;
  readonly field: WeaponAttachField;
  readonly equipmentSlot: BodyPartEquipmentSlot;
  readonly itemId: number;
  readonly handness: number;
  readonly boneProperty: ActorClassDefaultBoneProperty;
  readonly meshElement: WeaponAttachMeshElement;
  readonly rule: string;
  readonly namedGaps: readonly string[];
}

export interface WeaponAttachRenderSlotGap {
  readonly status: "gap";
  readonly slot: WeaponAttachRenderSlot;
  readonly itemId: number;
  readonly reason: string;
}

export interface WeaponAttachRenderSlotEmpty {
  readonly status: "empty";
  readonly slot: WeaponAttachRenderSlot;
}

export type WeaponAttachRenderSlotRead = WeaponAttachRenderSlotRoute | WeaponAttachRenderSlotGap | WeaponAttachRenderSlotEmpty;

type HandFieldRead =
  | { readonly scope: "inside"; readonly field: WeaponAttachField; readonly item: EquippedHandSlotItem; readonly record: WeaponHandnessRecord }
  | { readonly scope: "outside"; readonly item: EquippedHandSlotItem; readonly reason: string };

type InScopeHandField = Extract<HandFieldRead, { readonly scope: "inside" }>;
type HandFieldReads = Readonly<Record<WeaponAttachField, HandFieldRead | null>>;
type InScopeHandFields = Readonly<Record<WeaponAttachField, InScopeHandField | null>>;
type SlotAcceptance = { readonly meshElement: WeaponAttachMeshElement } | { readonly gapReason: string } | null;

interface SlotChoice {
  readonly chosen: InScopeHandField;
  readonly acceptance: SlotAcceptance;
}

const elementZero: SlotAcceptance = { meshElement: 0 };

function fieldsSlotCouldChoose(slot: WeaponAttachRenderSlot, idMode: WeaponAttachIdMode): readonly WeaponAttachField[] {
  if (slot === 10) return ["right-hand", "both-hands"];
  if (slot === 11) return ["both-hands", "left-hand", "right-hand"];
  if (slot === 12) return idMode === "direct-class-id" ? ["both-hands", "right-hand"] : ["right-hand", "both-hands"];
  return ["left-hand"];
}

async function readHandField(field: WeaponAttachField, item: EquippedHandSlotItem | null, rowOfItem: WeaponHandnessOfItem): Promise<HandFieldRead | null> {
  if (item === null || item.itemId === 0) return null;
  if (item.itemId < 0) return { scope: "outside", item, reason: `weapon-attach-row-outside-selector-scope:${item.itemId}` };
  const read = await rowOfItem(item.itemId);
  if (read.status === "unresolved") return { scope: "outside", item, reason: read.reason };
  if (read.status === "unlisted" || read.record.tag !== weaponRecordTag) {
    return { scope: "outside", item, reason: `weapon-attach-row-outside-selector-scope:${item.itemId}` };
  }
  return { scope: "inside", field, item, record: read.record };
}

function insideScope(read: HandFieldRead | null): InScopeHandField | null {
  return read?.scope === "inside" ? read : null;
}

function insideScopeFields(fields: HandFieldReads): InScopeHandFields {
  return { "right-hand": insideScope(fields["right-hand"]), "left-hand": insideScope(fields["left-hand"]), "both-hands": insideScope(fields["both-hands"]) };
}

function acceptedWhen(condition: boolean): SlotAcceptance {
  return condition ? elementZero : null;
}

function chooseSlotTen(fields: InScopeHandFields): SlotChoice | null {
  const chosen = fields["right-hand"] ?? fields["both-hands"];
  return chosen && { chosen, acceptance: acceptedWhen(chosen.record.handness !== bowHandness) };
}

function leftHandAcceptance(chosen: InScopeHandField, idMode: WeaponAttachIdMode): SlotAcceptance {
  if (chosen.record.handness === oneHandedHandness) return elementZero;
  if (idMode === "direct-class-id" && leftExceptionHandnesses.has(chosen.record.handness)) {
    return { gapReason: `user-left-exception-flag-unserved:${chosen.item.itemId}` };
  }
  return null;
}

function bothHandsSlotElevenAcceptance(chosen: InScopeHandField): SlotAcceptance {
  if (twoMeshHandnesses.has(chosen.record.handness)) return { meshElement: 1 };
  return acceptedWhen(chosen.record.handness === bowHandness);
}

function chooseSlotEleven(fields: InScopeHandFields, idMode: WeaponAttachIdMode): SlotChoice | null {
  const { "right-hand": rightHand, "left-hand": leftHand, "both-hands": bothHands } = fields;
  if (bothHands && leftHand) return { chosen: bothHands, acceptance: acceptedWhen(bothHands.record.handness === bowHandness) };
  if (leftHand) return { chosen: leftHand, acceptance: leftHandAcceptance(leftHand, idMode) };
  if (bothHands) return { chosen: bothHands, acceptance: bothHandsSlotElevenAcceptance(bothHands) };
  return rightHand && { chosen: rightHand, acceptance: acceptedWhen(rightHand.record.handness === bowHandness) };
}

function chooseFirstHandTypeField(fields: InScopeHandFields, order: readonly WeaponAttachField[]): SlotChoice | null {
  const chosen = order.map(field => fields[field]).find(read => read !== null) ?? null;
  return chosen && { chosen, acceptance: acceptedWhen(chosen.record.handness === handTypeHandness) };
}

function chooseSlotField(slot: WeaponAttachRenderSlot, fields: InScopeHandFields, idMode: WeaponAttachIdMode): SlotChoice | null {
  if (slot === 10) return chooseSlotTen(fields);
  if (slot === 11) return chooseSlotEleven(fields, idMode);
  return chooseFirstHandTypeField(fields, fieldsSlotCouldChoose(slot, idMode));
}

function readRenderSlot(slot: WeaponAttachRenderSlot, fields: HandFieldReads, idMode: WeaponAttachIdMode): WeaponAttachRenderSlotRead {
  const outsideScope = fieldsSlotCouldChoose(slot, idMode).map(field => fields[field]).find(read => read?.scope === "outside");
  if (outsideScope?.scope === "outside") return { status: "gap", slot, itemId: outsideScope.item.itemId, reason: outsideScope.reason };
  const choice = chooseSlotField(slot, insideScopeFields(fields), idMode);
  if (choice === null || choice.acceptance === null) return { status: "empty", slot };
  const { chosen, acceptance } = choice, itemId = chosen.item.itemId;
  if ("gapReason" in acceptance) return { status: "gap", slot, itemId, reason: acceptance.gapReason };
  if (chosen.record.addBone !== 0) return { status: "gap", slot, itemId, reason: `weapon-attach-add-bone-route-unported:${itemId}` };
  if (chosen.record.handness === dualFistHandness) return { status: "gap", slot, itemId, reason: `weapon-attach-dual-fist-glove-alias-unserved:${itemId}` };
  return { status: "routed", slot, idMode, field: chosen.field, equipmentSlot: chosen.item.slot, itemId, handness: chosen.record.handness,
    boneProperty: bonePropertyOfRenderSlot[slot], meshElement: acceptance.meshElement, rule: weaponAttachSelectorRule(idMode, slot),
    namedGaps: weaponAttachRouteNamedGapsOfIdMode[idMode] };
}

export async function resolveWeaponAttachRenderSlots(equipment: WorldEntity["equipment"], rowOfItem: WeaponHandnessOfItem,
  idMode: WeaponAttachIdMode): Promise<readonly WeaponAttachRenderSlotRead[]> {
  const items = equippedHandFieldItems(equipment);
  const [rightHand, leftHand, bothHands] = await Promise.all([readHandField("right-hand", items.rightHand, rowOfItem),
    readHandField("left-hand", items.leftHand, rowOfItem), readHandField("both-hands", items.bothHands, rowOfItem)]);
  const fields: HandFieldReads = { "right-hand": rightHand, "left-hand": leftHand, "both-hands": bothHands };
  return weaponAttachRenderSlots.map(slot => readRenderSlot(slot, fields, idMode));
}
