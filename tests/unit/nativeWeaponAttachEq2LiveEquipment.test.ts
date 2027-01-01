import { describe, expect, it } from "vitest";
import { resolveWeaponAttachRenderSlots, weaponAttachRenderSlots, type WeaponAttachRenderSlot,
  type WeaponAttachRenderSlotRead } from "../../src/assets/native/nativeWeaponAttachSlot";
import { unitXBoneShift, weaponAttachmentMatrix, weaponAttachScale, type WeaponAttachBoneShift,
  type WeaponAttachMatrix } from "../../src/assets/native/nativeWeaponAttachTransform";
import type { WorldEntity } from "../../src/world/worldTypes";
import { servedWeapongrpRowOfItem } from "../fixtures/weaponAttachFixture";
import { coordinateFrameOfStoredCoords, float32OfWord, weaponAttachEq2LiveEquipment, type WeaponAttachEq2LiveEquipmentSet,
  type WeaponAttachEq2LiveMatrix } from "../fixtures/weaponAttachEq2LiveEquipmentFixture";

const { equipmentSets, matrices, nativeTolerance, mfighterDefaultGloveAlias } = weaponAttachEq2LiveEquipment;
const dualFistItemId = 253;
const dualFistLeftSlotPitch = 32768;
const gloveAliasScaleDivisor = 2.9;
const axisWordIndices = [0, 1, 2, 4, 5, 6, 8, 9, 10] as const;
const originWordIndices = [12, 13, 14] as const;
const arrowItemIdWithoutWeapongrpRow = 17;

const liveSetDifferencesFromOurRoute: Readonly<Record<string, Partial<Record<WeaponAttachRenderSlot, string>>>> = {
  "dual fist 253 in LR": { 10: "weapon-attach-dual-fist-glove-alias-unserved:253", 11: "weapon-attach-dual-fist-glove-alias-unserved:253" },
  "bow 13 in LR + arrow in L": { 13: `weapon-attach-row-outside-selector-scope:${arrowItemIdWithoutWeapongrpRow}` },
};

function equipmentOfSet(classIdsByField: WeaponAttachEq2LiveEquipmentSet["classIdsByField"]): WorldEntity["equipment"] {
  const { rightHand, leftHand, bothHands } = classIdsByField;
  return { ...rightHand ? { "body-part:7": rightHand } : {}, ...leftHand ? { "body-part:8": leftHand } : {}, ...bothHands ? { "body-part:14": bothHands } : {} };
}

function renderSlotOutcome(read: WeaponAttachRenderSlotRead): number | string {
  return read.status === "routed" ? read.itemId : read.status === "gap" ? read.reason : 0;
}

async function objectIdRenderSlots(classIdsByField: WeaponAttachEq2LiveEquipmentSet["classIdsByField"]) {
  return (await resolveWeaponAttachRenderSlots(equipmentOfSet(classIdsByField), servedWeapongrpRowOfItem, "object-id")).slots;
}

function setOfMatrix(matrix: WeaponAttachEq2LiveMatrix): WeaponAttachEq2LiveEquipmentSet {
  const set = equipmentSets.find(candidate => candidate.label === matrix.label);
  if (!set) throw new Error(`No live equipment set for ${matrix.label}.`);
  return set;
}

function isDualFist(matrix: WeaponAttachEq2LiveMatrix): boolean {
  return setOfMatrix(matrix).classIdsByField.bothHands === dualFistItemId;
}

function dualFistBoneShift(slot: WeaponAttachRenderSlot): WeaponAttachBoneShift {
  return slot === 11 ? { displacement: mfighterDefaultGloveAlias.x, extraPitch: dualFistLeftSlotPitch } : { displacement: -mfighterDefaultGloveAlias.x, extraPitch: 0 };
}

function replayedMatrix(matrix: WeaponAttachEq2LiveMatrix): WeaponAttachMatrix {
  const dualFist = isDualFist(matrix);
  const scale = dualFist ? Math.fround(mfighterDefaultGloveAlias.y / Math.fround(gloveAliasScaleDivisor))
    : weaponAttachScale({ collisionRadius: matrix.radius, collisionHeight: matrix.height }).value;
  return weaponAttachmentMatrix({ boneCoords: coordinateFrameOfStoredCoords(matrix.boneCoords), rootCoords: coordinateFrameOfStoredCoords(matrix.rootCoords),
    scale, meshOrigin: matrix.meshOrigin, boneShift: dualFist ? dualFistBoneShift(matrix.slot) : unitXBoneShift });
}

function maximumDelta(ours: readonly number[], native: readonly number[], indices: readonly number[]): number {
  return Math.max(...indices.map(index => Math.abs(ours[index]! - native[index]!)));
}

function flatMatrixOf(matrix: WeaponAttachMatrix): readonly number[] {
  return [...matrix.axes.flatMap(axis => [...axis, 0]), ...matrix.translation, 1];
}

describe("EQ-2 q1 and q3 live UserInfo equipment in object-ID mode", () => {
  it("covers every equipped row of the capture with User+0x94 = 1 and the player User+8 = 0", () => {
    expect(equipmentSets.map(set => set.label)).toEqual(["nothing", "sword 2 in R", "bow 13 in LR", "shield 18 in L", "item 5802 in L", "sword 2 + shield 18",
      "type 0 row 18 in R", "dual 2517 in LR", "dual fist 253 in LR", "bow 13 in LR + arrow in L"]);
    for (const set of equipmentSets) expect([set.idMode94, set.flag8]).toEqual([1, 0]);
  });

  it.each(equipmentSets.map(set => [set.label, set] as const))("gives %s the live render slot class IDs, with only the named gaps differing",
    async (label, set) => {
      const reads = await objectIdRenderSlots(set.classIdsByField);
      const expected = Object.fromEntries(weaponAttachRenderSlots.map(slot => [slot, liveSetDifferencesFromOurRoute[label]?.[slot] ?? set.renderSlots[slot].classId]));
      expect(Object.fromEntries(reads.map(read => [read.slot, renderSlotOutcome(read)]))).toEqual(expected);
    });

  it("routes each live slot under the class-default bone property of its pawn bone field, never a literal bone name", async () => {
    const swordAndShield = equipmentSets.find(set => set.label === "sword 2 + shield 18")!;
    const routes = (await objectIdRenderSlots(swordAndShield.classIdsByField)).filter(read => read.status === "routed");
    expect(routes.map(route => [route.slot, route.boneProperty, route.meshElement])).toEqual([[10, "RightHandBone", 0], [13, "LeftArmBone", 0]]);
    expect(routes.map(route => swordAndShield.renderSlots[route.slot].bone)).toEqual(["Weapon_R_Bone", "Shield_L_Bone"]);
    for (const route of routes) expect(Object.values(route)).not.toContain(swordAndShield.renderSlots[route.slot].bone);
  });

  it("draws the type 0 row 18 in R on slot 10 and slot 12 in the same frame, as q3 rendered live", async () => {
    const shieldInRight = equipmentSets.find(set => set.label === "type 0 row 18 in R")!;
    const routes = (await objectIdRenderSlots(shieldInRight.classIdsByField)).filter(read => read.status === "routed");
    expect(routes.map(route => [route.slot, route.field, route.itemId, route.boneProperty])).toEqual([[10, "right-hand", 18, "RightHandBone"],
      [12, "right-hand", 18, "RightArmBone"]]);
    expect(shieldInRight.renderSlots["12"]).toMatchObject({ classId: 18, bone: "Shield_R_Bone" });
  });

  it("takes element 0 on slot 10 and element 1 on slot 11 for dual 2517", async () => {
    const dual = equipmentSets.find(set => set.label === "dual 2517 in LR")!;
    const reads = await objectIdRenderSlots(dual.classIdsByField);
    expect(reads.flatMap(read => read.status === "routed" ? [[read.slot, read.meshElement]] : [])).toEqual([[10, 0], [11, 1]]);
  });
});

describe("EQ-2 q2 13 live final attachment matrices", () => {
  it("pins the manifest, the reports and the live capture", () => {
    expect(weaponAttachEq2LiveEquipment.manifest.sha256.slice(0, 8)).toBe("300aa15e");
    expect(Object.fromEntries(Object.entries(weaponAttachEq2LiveEquipment.reports).map(([report, sha]) => [report, sha.slice(0, 8)])))
      .toEqual({ q1: "44d01dec", q2: "9904d5c3", q3: "37a9589e", q7: "d59432d0" });
    expect(weaponAttachEq2LiveEquipment.capture.sha256.slice(0, 8)).toBe("7f5d087f");
    expect(matrices).toHaveLength(13);
    expect([...new Set(matrices.map(matrix => matrix.slot))].sort()).toEqual([10, 11, 12, 13]);
    for (const matrix of matrices) expect([matrix.flag80, matrix.flag84, matrix.pawnScale4ec, ...matrix.meshOrigin]).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it.each(matrices.map(matrix => [matrix.label, matrix.slot, matrix] as const))("routes %s on slot %i or names its gap", async (_label, slot, matrix) => {
    const read = (await objectIdRenderSlots(setOfMatrix(matrix).classIdsByField)).find(candidate => candidate.slot === slot)!;
    if (isDualFist(matrix)) expect(read).toMatchObject({ status: "gap", reason: `weapon-attach-dual-fist-glove-alias-unserved:${dualFistItemId}` });
    else expect(read).toMatchObject({ status: "routed", slot });
  });

  it.each(matrices.map(matrix => [matrix.label, matrix.slot, matrix] as const))(
    "replays %s on slot %i with the native rotator, every axis within 0.0003 and every origin within the REA tolerance", (_label, _slot, matrix) => {
      const ours = replayedMatrix(matrix), native = matrix.matrixWords.map(float32OfWord), flat = flatMatrixOf(ours);
      expect([ours.rotator.pitch, ours.rotator.yaw, ours.rotator.roll]).toEqual(matrix.rotator);
      expect(maximumDelta(flat, native, axisWordIndices)).toBeLessThanOrEqual(nativeTolerance.axis);
      expect(maximumDelta(flat, native, originWordIndices)).toBeLessThanOrEqual(nativeTolerance.origin);
      expect(ours.scale).toBe(matrix.meshScale[0]);
      expect(ours.originCorrection.status).toBe("applied");
    });
});
