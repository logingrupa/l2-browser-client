import { attackProjectileArrivalUnportedReason } from "../../animation/meleeAttackAction";
import { combineLinkedSkeletalMeshReads, linkedSkeletalMeshOfItem, noLinkedSkeletalMesh, unresolvedLinkedSkeletalMesh,
  type PawnLinkedSkeletalMeshRead } from "../../animation/pawnLinkedSkeletalMesh";
import type { BodyPartEquipmentSlot, WorldEntity } from "../../world/worldTypes";
import type { ActorClassDefaultBoneProperty } from "./nativeCharacterBoneAnchor";
import { userItemFieldWriterUnverifiedGap } from "./nativeEquipmentGapNames";
import { equippedHandFieldItems, type EquippedHandSlotItem } from "./nativeWeaponAnimType";
import type { WeaponHandnessOfItem, WeaponHandnessRecord } from "./weapongrpHandness";
import { equipmentApplyWeaponRoutesUntracedGap } from "./pawnEquipmentApplyRule";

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
  "direct-class-id": "directClassIDMode (User+0x94 = 0, CharInfo 0x104366f0, EQ-1 q1 194ffb7b); live through CharInfo class IDs: sword 7826 at +0xb4 on"
    + " render slot 10, bow 13 at +0xd0 on 11, shield 20 at +0xb8 on 13, sword+shield on 10 and 13 (eq1-q1 d118bab8, manifest 49fbf800)",
  "object-id": "objectIDMode (User+0x94 = 1, UserInfo 0x104342f0, EQ-1 q1 194ffb7b); live through UserInfo object IDs resolved to class IDs: sword 2"
    + " in R on render slot 10, bow 13 in B on 11 with or without arrow 17 in L, shield 18 in L on 13, book 5802 in L on 11, sword 2 + shield 18 on 10"
    + " and 13, shield 18 (type 0) in R on 10 and 12 in the same frame, every set on mesh element 0 (EQ-2 q1 44d01dec, q3 37a9589e, manifest 300aa15e)",
};

const weaponSlotSkinLastTextureUnportedGap = "weapon-slot-skin-last-texture-unported";

const weaponSlotSkinLastTextureUnportedText = `${weaponSlotSkinLastTextureUnportedGap}: element e uses wpn_tex[e], and SetTexes 0x1061e7f0 keeps one`
  + " skin on slots 10, 11 and 12, so each texture call overwrites the last and the row's last texture wins, while slot 13 keeps three skins by index"
  + " 0..2 (EQ-2 q5 730c6fdc); live, type 0 row 18 in R drew its second texture round_shield_t01_sh on slots 10 and 12 (EQ-2 q3 37a9589e); our"
  + " item records bind texture i to material slot i (OVERNIGHT-DECISIONS row 609, unverified), so on slots 10..12 material slot 0 holds the"
  + " first texture where the client keeps the last; the converter gap mesh-texture-pairing-undecoded needs this rule on reseal";

const selectorSourceText = "R = User+0xb4 (body part 7), L = User+0xb8 (body part 8), B = User+0xd0 (body part 14), type = weapongrp handness"
  + " (row+0xd8); bones from pawn+0x434 (slot 10), +0x438 (11), +0x43c (12), +0x440 (13), which differ by class (MFighter Weapon_R_Bone, Weapon_L_Bone,"
  + " Shield_R_Bone, Shield_L_Bone; the Wolf NPC Sword Bone, Bow Bone, Shield Bone, Shield Bone), read from the served profile class defaults;"
  + " User+8 is the is-NPC flag (UserInfo, CharInfo and the User constructor write 0, NpcInfo, PetInfo, ServerObjectInfo and MonRaceInfo write 1,"
  + " copied to pawn+0x694 mask 4; EQ-2 q4 3e1a3d81), so a player pawn takes only type 1 from L in both ID modes and NPC pawns stay"
  + " weapon-attach-remote-pawn-class-id-path-unwired; scope: the chosen field must hold a weapon row (tag 0), a negative ID gaps every slot that"
  + " could choose it, add_bone row+0x160 gated after selection (finalMeshGate; DDF UNK_2, EQ-1 q4 f84691ad); selectorAlgorithm,"
  + " weapon-attach-bones.json 57e74460 via verified-equipment.md Q7; weapon-mesh-element-record-unserved: types 3 and 7 draw element 0 on slot 10"
  + " with wpn_tex[0] (+0xf4) and element 1 on slot 11 with wpn_tex[1] (+0xf8), 97 of the 210 two-mesh rows have two different textures (EQ-2 q5"
  + " 730c6fdc); " + weaponSlotSkinLastTextureUnportedText + "; weapon-attach-dual-fist-glove-alias-unserved:"
  + " type 7 reads the e_hand alias of the worn glove mesh (render slot 3, pawn+0x3c8), not as a transform: origin.x is the displacement along the"
  + " slot bone X (slot 10 -x, slot 11 pitch 0x8000 then +x) and origin.y / 2.9 the scale, the stored bone is ignored, MFighter default gloves"
  + " MFighter_m001_g x 0.8 y 2.3, 149 of 165 armorgrp glove meshes carry it and the other 16 keep the unit offset and scale 1 (EQ-2 q7 d59432d0,"
  + " live for item 253 on MFighter only); the worn glove mesh comes from GetPcMeshName, whose hard-coded swaps (MElf_m009_u and FElf_m006_u chests"
  + " to MElf_m000_g and FElf_m000_g gloves when the glove texture does not match the chest set, FDarkElf hair for chests m003, m006 and m009,"
  + " a young-user dark elf female swap in language 0; EQ-2 q6 c9d2fdc5) ran live through the getters (EQ-3 q3 56d1e402), the Elf glove swap resolves in"
  + " nativeArmorRenderSlots and the rest is get-pc-mesh-name-hard-coded-swaps-unported; live in the offline viewer with fixture packets and stubs for the"
  + " two UI calls (GL2Console vtable 0x6f0, engine+0x68 vtable 0x418), no server session";

const weaponHideRightHandThrowUnportedText = `weapon-hide-right-hand-throw-unported: pawn+0x5c 0x100 bHideRightHandMesh stops slots 10 and 12, 0x200`
  + ` bHideLeftHandMesh stops 11 and 13; only the throw attack 0x1062e600 sets 0x100 when the weapon leaves the hand (0x1062ea6f), APawn::PlayAnim`
  + ` and Pawn.AnimEnd clear both, nothing sets 0x200 (EQ-2 q8 7e7f1f06); the port releases no thrown weapon, ${attackProjectileArrivalUnportedReason}`;

const weaponHideRightHandThrowUnportedGap = "weapon-hide-right-hand-throw-unported";

export const weaponAttachRouteNamedGapsOfSlot: Readonly<Record<WeaponAttachRenderSlot, readonly string[]>> = {
  10: [userItemFieldWriterUnverifiedGap, weaponHideRightHandThrowUnportedGap, weaponSlotSkinLastTextureUnportedGap, equipmentApplyWeaponRoutesUntracedGap],
  11: [userItemFieldWriterUnverifiedGap, weaponSlotSkinLastTextureUnportedGap, equipmentApplyWeaponRoutesUntracedGap],
  12: [userItemFieldWriterUnverifiedGap, weaponHideRightHandThrowUnportedGap, weaponSlotSkinLastTextureUnportedGap, equipmentApplyWeaponRoutesUntracedGap],
  13: [userItemFieldWriterUnverifiedGap, equipmentApplyWeaponRoutesUntracedGap],
};

function hideFlagTextOfSlot(slot: WeaponAttachRenderSlot): string {
  return weaponAttachRouteNamedGapsOfSlot[slot].includes(weaponHideRightHandThrowUnportedGap) ? `; ${weaponHideRightHandThrowUnportedText}`
    : "; pawn+0x5c 0x200 bHideLeftHandMesh stops this slot and nothing sets it (EQ-2 q8 7e7f1f06)";
}

export function weaponAttachSelectorRule(idMode: WeaponAttachIdMode, slot: WeaponAttachRenderSlot): string {
  return `slot ${slot}: ${selectorAlgorithmTextOfIdMode[idMode][slot]} ${idModeSourceText[idMode]}; ${selectorSourceText}${hideFlagTextOfSlot(slot)}`;
}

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

export interface WeaponAttachRenderSlotsResolution {
  readonly slots: readonly WeaponAttachRenderSlotRead[];
  readonly linkedSkeletalMesh: PawnLinkedSkeletalMeshRead;
}

interface ResolvedRenderSlot {
  readonly read: WeaponAttachRenderSlotRead;
  readonly linkedSkeletalMesh: PawnLinkedSkeletalMeshRead;
}

type HandFieldRead =
  | { readonly scope: "inside"; readonly field: WeaponAttachField; readonly item: EquippedHandSlotItem; readonly record: WeaponHandnessRecord }
  | { readonly scope: "outside"; readonly field: WeaponAttachField; readonly item: EquippedHandSlotItem; readonly reason: string;
    readonly linkedSkeletalMesh: PawnLinkedSkeletalMeshRead };

type HandFieldReads = Readonly<Record<WeaponAttachField, HandFieldRead | null>>;
type MeshElementOfHandness = (handness: number) => WeaponAttachMeshElement | null;

interface SlotChoice {
  readonly chosen: HandFieldRead;
  readonly meshElementOf: MeshElementOfHandness;
}

const elementZeroWhen = (accepted: (handness: number) => boolean): MeshElementOfHandness => handness => accepted(handness) ? 0 : null;
const elementZeroForBow = elementZeroWhen(handness => handness === bowHandness);

function fieldsSlotCouldChoose(slot: WeaponAttachRenderSlot, idMode: WeaponAttachIdMode): readonly WeaponAttachField[] {
  if (slot === 10) return ["right-hand", "both-hands"];
  if (slot === 11) return ["both-hands", "left-hand", "right-hand"];
  if (slot === 12) return idMode === "direct-class-id" ? ["both-hands", "right-hand"] : ["right-hand", "both-hands"];
  return ["left-hand"];
}

async function readHandField(field: WeaponAttachField, item: EquippedHandSlotItem | null, rowOfItem: WeaponHandnessOfItem): Promise<HandFieldRead | null> {
  if (item === null || item.itemId === 0) return null;
  const outsideScope = (reason: string, linkedSkeletalMesh: PawnLinkedSkeletalMeshRead): HandFieldRead => ({ scope: "outside", field, item, reason,
    linkedSkeletalMesh });
  const outsideScopeReason = `weapon-attach-row-outside-selector-scope:${item.itemId}`;
  if (item.itemId < 0) return outsideScope(outsideScopeReason, unresolvedLinkedSkeletalMesh(`weapon item ${item.itemId} ${outsideScopeReason}`));
  const read = await rowOfItem(item.itemId);
  if (read.status === "unresolved") return outsideScope(read.reason, unresolvedLinkedSkeletalMesh(`weapon item ${item.itemId} ${read.reason}`));
  if (read.status === "unlisted" || read.record.tag !== weaponRecordTag) return outsideScope(outsideScopeReason, noLinkedSkeletalMesh);
  return { scope: "inside", field, item, record: read.record };
}

function bothHandsSlotElevenMeshElement(handness: number): WeaponAttachMeshElement | null {
  if (twoMeshHandnesses.has(handness)) return 1;
  return elementZeroForBow(handness);
}

function chooseSlotEleven(fields: HandFieldReads): SlotChoice | null {
  const { "right-hand": rightHand, "left-hand": leftHand, "both-hands": bothHands } = fields;
  if (bothHands && leftHand) return { chosen: bothHands, meshElementOf: elementZeroForBow };
  if (leftHand) return { chosen: leftHand, meshElementOf: elementZeroWhen(handness => handness === oneHandedHandness) };
  if (bothHands) return { chosen: bothHands, meshElementOf: bothHandsSlotElevenMeshElement };
  return rightHand && { chosen: rightHand, meshElementOf: elementZeroForBow };
}

function chooseFirstPresentField(fields: HandFieldReads, order: readonly WeaponAttachField[], meshElementOf: MeshElementOfHandness): SlotChoice | null {
  const chosen = order.map(field => fields[field]).find(read => read !== null) ?? null;
  return chosen && { chosen, meshElementOf };
}

function chooseSlotField(slot: WeaponAttachRenderSlot, fields: HandFieldReads, idMode: WeaponAttachIdMode): SlotChoice | null {
  if (slot === 10) return chooseFirstPresentField(fields, fieldsSlotCouldChoose(slot, idMode), elementZeroWhen(handness => handness !== bowHandness));
  if (slot === 11) return chooseSlotEleven(fields);
  return chooseFirstPresentField(fields, fieldsSlotCouldChoose(slot, idMode), elementZeroWhen(handness => handness === handTypeHandness));
}

function readRenderSlot(slot: WeaponAttachRenderSlot, fields: HandFieldReads, idMode: WeaponAttachIdMode): ResolvedRenderSlot {
  const withoutLinkedMesh = (read: WeaponAttachRenderSlotRead): ResolvedRenderSlot => ({ read, linkedSkeletalMesh: noLinkedSkeletalMesh });
  const negativeField = fieldsSlotCouldChoose(slot, idMode).map(field => fields[field]).find(read => read !== null && read.item.itemId < 0);
  if (negativeField?.scope === "outside") {
    return { read: { status: "gap", slot, itemId: negativeField.item.itemId, reason: negativeField.reason }, linkedSkeletalMesh: negativeField.linkedSkeletalMesh };
  }
  const choice = chooseSlotField(slot, fields, idMode);
  if (choice === null) return withoutLinkedMesh({ status: "empty", slot });
  const { chosen, meshElementOf } = choice, itemId = chosen.item.itemId;
  if (chosen.scope === "outside") return { read: { status: "gap", slot, itemId, reason: chosen.reason }, linkedSkeletalMesh: chosen.linkedSkeletalMesh };
  const meshElement = meshElementOf(chosen.record.handness);
  if (meshElement === null) return withoutLinkedMesh({ status: "empty", slot });
  if (chosen.record.addBone !== 0) {
    return { read: { status: "gap", slot, itemId, reason: `weapon-attach-add-bone-route-unported:${itemId}` }, linkedSkeletalMesh: linkedSkeletalMeshOfItem(itemId) };
  }
  if (chosen.record.handness === dualFistHandness) {
    return withoutLinkedMesh({ status: "gap", slot, itemId, reason: `weapon-attach-dual-fist-glove-alias-unserved:${itemId}` });
  }
  return withoutLinkedMesh({ status: "routed", slot, idMode, field: chosen.field, equipmentSlot: chosen.item.slot, itemId, handness: chosen.record.handness,
    boneProperty: bonePropertyOfRenderSlot[slot], meshElement, rule: weaponAttachSelectorRule(idMode, slot), namedGaps: weaponAttachRouteNamedGapsOfSlot[slot] });
}

export async function resolveWeaponAttachRenderSlots(equipment: WorldEntity["equipment"], rowOfItem: WeaponHandnessOfItem,
  idMode: WeaponAttachIdMode): Promise<WeaponAttachRenderSlotsResolution> {
  const items = equippedHandFieldItems(equipment);
  const [rightHand, leftHand, bothHands] = await Promise.all([readHandField("right-hand", items.rightHand, rowOfItem),
    readHandField("left-hand", items.leftHand, rowOfItem), readHandField("both-hands", items.bothHands, rowOfItem)]);
  const fields: HandFieldReads = { "right-hand": rightHand, "left-hand": leftHand, "both-hands": bothHands };
  const resolved = weaponAttachRenderSlots.map(slot => readRenderSlot(slot, fields, idMode));
  return { slots: resolved.map(({ read }) => read), linkedSkeletalMesh: combineLinkedSkeletalMeshReads(resolved.map(({ linkedSkeletalMesh }) => linkedSkeletalMesh)) };
}
