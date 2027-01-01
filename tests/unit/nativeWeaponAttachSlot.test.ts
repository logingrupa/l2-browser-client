import { describe, expect, it } from "vitest";
import { resolveWeaponAttachRenderSlots, weaponAttachRouteNamedGapsOfSlot, weaponAttachSelectorRule, type WeaponAttachIdMode,
  type WeaponAttachRenderSlotRead } from "../../src/assets/native/nativeWeaponAttachSlot";
import type { WeaponHandnessOfItem, WeaponHandnessRecord } from "../../src/assets/native/weapongrpHandness";
import type { WorldEntity } from "../../src/world/worldTypes";
import { servedWeapongrpRowOfItem, servedWeapongrpRowsByItem } from "../fixtures/weaponAttachFixture";
import { equipmentApplyWeaponRoutesUntracedGap } from "../../src/assets/native/pawnEquipmentApplyRule";

const idModes: readonly WeaponAttachIdMode[] = ["direct-class-id", "object-id"];
const nonWeaponItemId = 9001;
const unresolvedItemId = 9002;

const rowsWith = (extraRows: ReadonlyMap<number, WeaponHandnessRecord>): WeaponHandnessOfItem => itemId => {
  if (itemId === unresolvedItemId) return Promise.resolve({ status: "unresolved", reason: "weapongrp-not-in-catalog" });
  const record = extraRows.get(itemId) ?? servedWeapongrpRowsByItem.get(itemId);
  return Promise.resolve(record ? { status: "listed", record } : { status: "unlisted" });
};
const rowsWithNonWeapon = rowsWith(new Map([[nonWeaponItemId, { tag: 1, handness: 1, addBone: 0 }]]));

function renderSlotItems(reads: readonly WeaponAttachRenderSlotRead[]): Record<number, number | string> {
  return Object.fromEntries(reads.map(read => [read.slot, read.status === "routed" ? read.itemId : read.status === "gap" ? read.reason : 0]));
}

const resolveItems = async (equipment: WorldEntity["equipment"], idMode: WeaponAttachIdMode, rowOfItem: WeaponHandnessOfItem = servedWeapongrpRowOfItem) =>
  renderSlotItems((await resolveWeaponAttachRenderSlots(equipment, rowOfItem, idMode)).slots);

describe("weapon attach render slots 10..13", () => {
  it.each([
    ["none", {}, { 10: 0, 11: 0, 12: 0, 13: 0 }],
    ["sword", { "body-part:7": 7826 }, { 10: 7826, 11: 0, 12: 0, 13: 0 }],
    ["bow", { "body-part:14": 13 }, { 10: 0, 11: 13, 12: 0, 13: 0 }],
    ["shield", { "body-part:8": 20 }, { 10: 0, 11: 0, 12: 0, 13: 20 }],
    ["sword+shield", { "body-part:7": 7826, "body-part:8": 20 }, { 10: 7826, 11: 0, 12: 0, 13: 20 }],
  ] as const)("gives the live eq1-q1 CharInfo render slots for the %s step in direct class-id mode and the same static result in object-id mode",
    async (_step, equipment, renderSlots) => {
      for (const idMode of idModes) expect(await resolveItems(equipment, idMode)).toEqual(renderSlots);
    });

  it("routes each slot under its bone property with mesh element 0 and the selector rule of its id mode", async () => {
    const [ten, , , thirteen] = (await resolveWeaponAttachRenderSlots({ "body-part:7": 7826, "body-part:8": 20 }, servedWeapongrpRowOfItem, "direct-class-id")).slots;
    expect(ten).toEqual({ status: "routed", slot: 10, idMode: "direct-class-id", field: "right-hand", equipmentSlot: "body-part:7", itemId: 7826, handness: 1,
      boneProperty: "RightHandBone", meshElement: 0, rule: weaponAttachSelectorRule("direct-class-id", 10),
      namedGaps: ["user-item-field-writer-unverified", "weapon-hide-right-hand-throw-unported", "weapon-slot-skin-last-texture-unported", equipmentApplyWeaponRoutesUntracedGap] });
    expect(thirteen).toMatchObject({ status: "routed", slot: 13, field: "left-hand", equipmentSlot: "body-part:8", itemId: 20, handness: 0,
      boneProperty: "LeftArmBone", meshElement: 0 });
    const [bow] = (await resolveWeaponAttachRenderSlots({ "body-part:14": 13 }, servedWeapongrpRowOfItem, "object-id")).slots.filter(read => read.status === "routed");
    expect(bow).toMatchObject({ slot: 11, field: "both-hands", boneProperty: "LeftHandBone", meshElement: 0,
      namedGaps: ["user-item-field-writer-unverified", "weapon-slot-skin-last-texture-unported", equipmentApplyWeaponRoutesUntracedGap] });
    expect(thirteen).toMatchObject({ namedGaps: ["user-item-field-writer-unverified", equipmentApplyWeaponRoutesUntracedGap] });
    expect(weaponAttachRouteNamedGapsOfSlot[12]).toContain("weapon-slot-skin-last-texture-unported");
    expect(Object.values(weaponAttachRouteNamedGapsOfSlot).flat()).not.toEqual(expect.arrayContaining([expect.stringMatching(
      /^user-info-object-id-path-not-run-live$|^pawn-weapon-render-mask-unserved$|^user-left-exception-flag-unserved$|^weapon-mesh-texture-pairing-undecoded$/)]));
    for (const slot of [10, 11, 12, 13] as const) {
      expect(weaponAttachSelectorRule("object-id", slot)).toContain("weapon-slot-skin-last-texture-unported: element e uses wpn_tex[e], and SetTexes 0x1061e7f0"
        + " keeps one skin on slots 10, 11 and 12, so each texture call overwrites the last and the row's last texture wins, while slot 13 keeps three skins by index 0..2");
    }
    expect(weaponAttachSelectorRule("object-id", 12)).toContain("type 0 row 18 in R drew its second texture round_shield_t01_sh on slots 10 and 12 (EQ-2 q3 37a9589e)");
    expect(weaponAttachSelectorRule("direct-class-id", 11)).toContain("MElf_m009_u and FElf_m006_u chests to MElf_m000_g and FElf_m000_g gloves when the glove"
      + " texture does not match the chest set");
    expect(weaponAttachSelectorRule("object-id", 10)).toContain("EQ-2 q1 44d01dec, q3 37a9589e, manifest 300aa15e");
    expect(weaponAttachSelectorRule("object-id", 12)).toContain("only the throw attack 0x1062e600 sets 0x100");
    expect(weaponAttachSelectorRule("object-id", 12)).toContain("the port releases no thrown weapon, attack-projectile-arrival-unported");
    expect(weaponAttachSelectorRule("object-id", 13)).toContain("0x200 bHideLeftHandMesh stops this slot and nothing sets it");
    expect(weaponAttachSelectorRule("direct-class-id", 11)).toContain("Else if L positive: choose L and accept type 1, or User+8 != 0 with type in {3,5,7}.");
    expect(weaponAttachSelectorRule("object-id", 12)).toContain("Choose positive R, else positive B. Accept type 0.");
    expect(weaponAttachSelectorRule("direct-class-id", 10)).toContain("eq1-q1 d118bab8");
  });

  it.each([
    ["the (8,1) one-hander 5802 in L", { "body-part:8": 5802 }, { 10: 0, 11: 5802, 12: 0, 13: 0 }, { 10: 0, 11: 5802, 12: 0, 13: 0 }],
    ["bow 13 in R", { "body-part:7": 13 }, { 10: 0, 11: 13, 12: 0, 13: 0 }, { 10: 0, 11: 13, 12: 0, 13: 0 }],
    ["bow 13 in B beside shield 20 in L", { "body-part:14": 13, "body-part:8": 20 }, { 10: 0, 11: 13, 12: 0, 13: 20 }, { 10: 0, 11: 13, 12: 0, 13: 20 }],
    ["handness 0 row 2505 in R", { "body-part:7": 2505 }, { 10: 2505, 11: 0, 12: 2505, 13: 0 }, { 10: 2505, 11: 0, 12: 2505, 13: 0 }],
    ["handness 0 row 2505 in R beside two-hander 124 in B", { "body-part:7": 2505, "body-part:14": 124 }, { 10: 2505, 11: 0, 12: 0, 13: 0 },
      { 10: 2505, 11: 0, 12: 2505, 13: 0 }],
    ["handness 0 row 2505 in B beside sword 7826 in R", { "body-part:7": 7826, "body-part:14": 2505 }, { 10: 7826, 11: 0, 12: 2505, 13: 0 },
      { 10: 7826, 11: 0, 12: 0, 13: 0 }],
    ["dual 1299 in L of a player pawn, User+8 = 0", { "body-part:8": 1299 }, { 10: 0, 11: 0, 12: 0, 13: 0 }, { 10: 0, 11: 0, 12: 0, 13: 0 }],
    ["bow 13 in L of a player pawn, User+8 = 0", { "body-part:8": 13 }, { 10: 0, 11: 0, 12: 0, 13: 0 }, { 10: 0, 11: 0, 12: 0, 13: 0 }],
    ["bow 13 in B beside an unlisted arrow in L", { "body-part:14": 13, "body-part:8": 99999 }, { 10: 0, 11: 13, 12: 0, 13: "weapon-attach-row-outside-selector-scope:99999" },
      { 10: 0, 11: 13, 12: 0, 13: "weapon-attach-row-outside-selector-scope:99999" }],
    ["dual fist 253 in B", { "body-part:14": 253 }, { 10: "weapon-attach-dual-fist-glove-alias-unserved:253", 11: "weapon-attach-dual-fist-glove-alias-unserved:253",
      12: 0, 13: 0 }, { 10: "weapon-attach-dual-fist-glove-alias-unserved:253", 11: "weapon-attach-dual-fist-glove-alias-unserved:253", 12: 0, 13: 0 }],
    ["add_bone row 6529 in B", { "body-part:14": 6529 }, { 10: "weapon-attach-add-bone-route-unported:6529", 11: 0, 12: 0, 13: 0 },
      { 10: "weapon-attach-add-bone-route-unported:6529", 11: 0, 12: 0, 13: 0 }],
  ] as const)("applies the selectorAlgorithm verbatim to %s in direct and object-id mode", async (_label, equipment, direct, object) => {
    expect(await resolveItems(equipment, "direct-class-id")).toEqual(direct);
    expect(await resolveItems(equipment, "object-id")).toEqual(object);
  });

  it("routes a handness 3 row in B to slot 10 with mesh element 0 and to slot 11 with mesh element 1", async () => {
    for (const idMode of idModes) {
      const reads = (await resolveWeaponAttachRenderSlots({ "body-part:14": 1299 }, servedWeapongrpRowOfItem, idMode)).slots;
      expect(reads.map(read => read.status === "routed" ? [read.slot, read.meshElement, read.boneProperty] : read.status))
        .toEqual([[10, 0, "RightHandBone"], [11, 1, "LeftHandBone"], "empty", "empty"]);
    }
  });

  it.each([
    ["a non-weapon item in R beside a sword in B", { "body-part:7": nonWeaponItemId, "body-part:14": 7826 }, nonWeaponItemId,
      `weapon-attach-row-outside-selector-scope:${nonWeaponItemId}`, [10], [10, 12]],
    ["an unlisted item in L beside a sword in R", { "body-part:7": 7826, "body-part:8": 99999 }, 99999, "weapon-attach-row-outside-selector-scope:99999", [11, 13], [11, 13]],
    ["an unresolved row in L beside a sword in R", { "body-part:7": 7826, "body-part:8": unresolvedItemId }, unresolvedItemId, "weapongrp-not-in-catalog", [11, 13], [11, 13]],
    ["a negative item in R beside a sword in B", { "body-part:7": -5, "body-part:14": 7826 }, -5, "weapon-attach-row-outside-selector-scope:-5", [10, 11, 12], [10, 11, 12]],
    ["a negative item in L beside a sword in R", { "body-part:7": 7826, "body-part:8": -5 }, -5, "weapon-attach-row-outside-selector-scope:-5", [11, 13], [11, 13]],
    ["an unlisted item in B beside a shield in L", { "body-part:8": 20, "body-part:14": 99999 }, 99999, "weapon-attach-row-outside-selector-scope:99999", [10, 11, 12], [10, 11, 12]],
  ] as const)("gives %s the scope gap on each render slot that chooses it, or on every slot that could choose a negative ID, never a skip to the next field",
    async (_label, equipment, itemId, reason, directGapSlots, objectGapSlots) => {
      for (const [idMode, gapSlots] of [["direct-class-id", directGapSlots], ["object-id", objectGapSlots]] as const) {
        const reads = (await resolveWeaponAttachRenderSlots(equipment, rowsWithNonWeapon, idMode)).slots;
        expect(reads.filter(read => read.status === "gap")).toEqual(gapSlots.map(slot => ({ status: "gap", slot, itemId, reason })));
      }
    });

  it("keeps slot 10 on the scope gap of a non-weapon R row, not on the sword in B", async () => {
    const [ten] = (await resolveWeaponAttachRenderSlots({ "body-part:7": nonWeaponItemId, "body-part:14": 7826 }, rowsWithNonWeapon, "object-id")).slots;
    expect(ten).toEqual({ status: "gap", slot: 10, itemId: nonWeaponItemId, reason: `weapon-attach-row-outside-selector-scope:${nonWeaponItemId}` });
  });

  it("RW16-3: reads the chosen add_bone row as a linked skeletal mesh, a weapon without one as none, and an unresolved row as unresolved", async () => {
    for (const idMode of idModes) {
      const linkedOf = async (equipment: WorldEntity["equipment"]) => (await resolveWeaponAttachRenderSlots(equipment, rowsWithNonWeapon, idMode)).linkedSkeletalMesh;
      expect(await linkedOf({ "body-part:14": 6529 })).toEqual({ status: "linked", itemIds: [6529] });
      expect(await linkedOf({ "body-part:7": 7826, "body-part:8": 20 })).toEqual({ status: "none" });
      expect(await linkedOf({ "body-part:14": 253 })).toEqual({ status: "none" });
      expect(await linkedOf({ "body-part:7": 7826, "body-part:8": 99999 })).toEqual({ status: "none" });
      expect(await linkedOf({ "body-part:7": 7826, "body-part:8": unresolvedItemId }))
        .toEqual({ status: "unresolved", reasons: [`weapon item ${unresolvedItemId} weapongrp-not-in-catalog`] });
      expect(await linkedOf({ "body-part:7": -5, "body-part:14": 7826 }))
        .toEqual({ status: "unresolved", reasons: ["weapon item -5 weapon-attach-row-outside-selector-scope:-5"] });
    }
  });

  it("ignores items outside the hand fields", async () => {
    expect(await resolveItems({ "body-part:6": 26, "body-part:0": 2505 }, "direct-class-id")).toEqual({ 10: 0, 11: 0, 12: 0, 13: 0 });
  });
});
