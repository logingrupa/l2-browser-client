import { describe, expect, it } from "vitest";
import { resolveWeaponAttachRenderSlots, weaponAttachRouteNamedGapsOfIdMode, weaponAttachSelectorRule, type WeaponAttachIdMode,
  type WeaponAttachRenderSlotRead } from "../../src/assets/native/nativeWeaponAttachSlot";
import type { WeaponHandnessOfItem, WeaponHandnessRecord } from "../../src/assets/native/weapongrpHandness";
import type { WorldEntity } from "../../src/world/worldTypes";
import { servedWeapongrpRowOfItem, servedWeapongrpRowsByItem } from "../fixtures/weaponAttachFixture";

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
  renderSlotItems(await resolveWeaponAttachRenderSlots(equipment, rowOfItem, idMode));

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
    const [ten, , , thirteen] = await resolveWeaponAttachRenderSlots({ "body-part:7": 7826, "body-part:8": 20 }, servedWeapongrpRowOfItem, "direct-class-id");
    expect(ten).toEqual({ status: "routed", slot: 10, idMode: "direct-class-id", field: "right-hand", equipmentSlot: "body-part:7", itemId: 7826, handness: 1,
      boneProperty: "RightHandBone", meshElement: 0, rule: weaponAttachSelectorRule("direct-class-id", 10),
      namedGaps: ["user-item-field-writer-unverified", "pawn-weapon-render-mask-unserved"] });
    expect(thirteen).toMatchObject({ status: "routed", slot: 13, field: "left-hand", equipmentSlot: "body-part:8", itemId: 20, handness: 0,
      boneProperty: "LeftArmBone", meshElement: 0 });
    const [bow] = (await resolveWeaponAttachRenderSlots({ "body-part:14": 13 }, servedWeapongrpRowOfItem, "object-id")).filter(read => read.status === "routed");
    expect(bow).toMatchObject({ slot: 11, field: "both-hands", boneProperty: "LeftHandBone", meshElement: 0,
      namedGaps: weaponAttachRouteNamedGapsOfIdMode["object-id"] });
    expect(weaponAttachRouteNamedGapsOfIdMode["object-id"]).toContain("user-info-object-id-path-not-run-live");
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
    ["dual 1299 in L", { "body-part:8": 1299 }, { 10: 0, 11: "user-left-exception-flag-unserved:1299", 12: 0, 13: 0 }, { 10: 0, 11: 0, 12: 0, 13: 0 }],
    ["bow 13 in L", { "body-part:8": 13 }, { 10: 0, 11: "user-left-exception-flag-unserved:13", 12: 0, 13: 0 }, { 10: 0, 11: 0, 12: 0, 13: 0 }],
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
      const reads = await resolveWeaponAttachRenderSlots({ "body-part:14": 1299 }, servedWeapongrpRowOfItem, idMode);
      expect(reads.map(read => read.status === "routed" ? [read.slot, read.meshElement, read.boneProperty] : read.status))
        .toEqual([[10, 0, "RightHandBone"], [11, 1, "LeftHandBone"], "empty", "empty"]);
    }
  });

  it.each([
    ["a non-weapon item in R beside a sword in B", { "body-part:7": nonWeaponItemId, "body-part:14": 7826 }, nonWeaponItemId,
      `weapon-attach-row-outside-selector-scope:${nonWeaponItemId}`, [10, 11, 12], [13]],
    ["an unlisted item in L beside a sword in R", { "body-part:7": 7826, "body-part:8": 99999 }, 99999, "weapon-attach-row-outside-selector-scope:99999", [11, 13], [10, 12]],
    ["an unresolved row in L beside a sword in R", { "body-part:7": 7826, "body-part:8": unresolvedItemId }, unresolvedItemId, "weapongrp-not-in-catalog", [11, 13], [10, 12]],
    ["a negative item in R beside a sword in B", { "body-part:7": -5, "body-part:14": 7826 }, -5, "weapon-attach-row-outside-selector-scope:-5", [10, 11, 12], [13]],
    ["a negative item in L beside a sword in R", { "body-part:7": 7826, "body-part:8": -5 }, -5, "weapon-attach-row-outside-selector-scope:-5", [11, 13], [10, 12]],
    ["an unlisted item in B beside a shield in L", { "body-part:8": 20, "body-part:14": 99999 }, 99999, "weapon-attach-row-outside-selector-scope:99999", [10, 11, 12], [13]],
  ] as const)("gives %s the scope gap on every render slot that could choose it, never the next field", async (_label, equipment, itemId, reason, gapSlots, otherSlots) => {
    for (const idMode of idModes) {
      const reads = await resolveWeaponAttachRenderSlots(equipment, rowsWithNonWeapon, idMode);
      expect(reads.filter(read => read.status === "gap")).toEqual(gapSlots.map(slot => ({ status: "gap", slot, itemId, reason })));
      expect(reads.filter(read => read.status !== "gap").map(read => read.slot)).toEqual(otherSlots);
    }
  });

  it("keeps slot 10 on the scope gap of a non-weapon R row, not on the sword in B", async () => {
    const [ten] = await resolveWeaponAttachRenderSlots({ "body-part:7": nonWeaponItemId, "body-part:14": 7826 }, rowsWithNonWeapon, "object-id");
    expect(ten).toEqual({ status: "gap", slot: 10, itemId: nonWeaponItemId, reason: `weapon-attach-row-outside-selector-scope:${nonWeaponItemId}` });
  });

  it("ignores items outside the hand fields", async () => {
    expect(await resolveItems({ "body-part:6": 26, "body-part:0": 2505 }, "direct-class-id")).toEqual({ 10: 0, 11: 0, 12: 0, 13: 0 });
  });
});
