import { describe, expect, it } from "vitest";
import { resolveWeaponAttachSlot, weaponAttachRouteNamedGaps, weaponAttachSlotRule } from "../../src/assets/native/nativeWeaponAttachSlot";
import type { WeaponHandnessOfItem } from "../../src/assets/native/weapongrpHandness";
import type { BodyPartEquipmentSlot, WorldEntity } from "../../src/world/worldTypes";
import { servedWeapongrpRowOfItem } from "../fixtures/weaponAttachFixture";

const resolve = (slot: BodyPartEquipmentSlot, equipment: WorldEntity["equipment"], rowOfItem: WeaponHandnessOfItem = servedWeapongrpRowOfItem) =>
  resolveWeaponAttachSlot(slot, equipment, rowOfItem);

describe("weapon attach slot 10 route", () => {
  it("routes sword 7826 in the right-hand field (+0xb4) to slot 10 under RightHandBone with mesh element 0", async () => {
    expect(await resolve("body-part:7", { "body-part:7": 7826 })).toEqual({ status: "routed", slot: 10, equipmentSlot: "body-part:7", field: "right-hand",
      itemId: 7826, handness: 1, boneProperty: "RightHandBone", meshElement: 0, rule: weaponAttachSlotRule, namedGaps: weaponAttachRouteNamedGaps });
    expect(weaponAttachSlotRule).toContain("eq1-q1 d118bab8");
    expect(weaponAttachRouteNamedGaps).toEqual(["user-item-field-writer-unverified", "user-info-object-id-path-not-run-live"]);
  });

  it.each([[124, 2], [8, 4]])("routes two-hander %i (handness %i) in the both-hands field (+0xd0) to slot 10 when the right-hand field is empty", async (itemId, handness) => {
    expect(await resolve("body-part:14", { "body-part:14": itemId })).toMatchObject({ status: "routed", slot: 10, field: "both-hands", itemId, handness });
  });

  it.each([["body-part:7", { "body-part:7": 2505 }, "right-hand"], ["body-part:14", { "body-part:14": 2505 }, "both-hands"]] as const)(
    "routes a handness 0 row in %s to slot 10 and names its slot 12 RightArmBone route as a gap", async (slot, equipment, field) => {
      expect(await resolve(slot, equipment)).toMatchObject({ status: "routed", slot: 10, field, itemId: 2505, handness: 0,
        namedGaps: [...weaponAttachRouteNamedGaps, "weapon-attach-right-arm-slot-12-unported:2505"] });
    });

  it("keeps slot 10 on the right-hand item when the both-hands field also holds one and names the other route unverified", async () => {
    const equipment = { "body-part:7": 7826, "body-part:14": 124 };
    expect(await resolve("body-part:7", equipment)).toMatchObject({ status: "routed", field: "right-hand", itemId: 7826 });
    expect(await resolve("body-part:14", equipment)).toEqual({ status: "gap", equipmentSlot: "body-part:14", itemId: 124,
      reason: "weapon-attach-route-unverified:body-part:14:2:124" });
  });

  it("routes the sword beside shield 20 to slot 10 and names the shield's left-arm route (L +0xb8, slot 13) as a gap", async () => {
    const equipment = { "body-part:7": 7826, "body-part:8": 20 };
    expect(await resolve("body-part:7", equipment)).toMatchObject({ status: "routed", itemId: 7826 });
    expect(await resolve("body-part:8", equipment)).toMatchObject({ status: "gap", reason: "weapon-attach-shield-left-arm-route-unported:20" });
    expect(await resolve("body-part:8", { "body-part:8": 20 })).toMatchObject({ status: "gap", reason: "weapon-attach-shield-left-arm-route-unported:20" });
  });

  it.each([
    ["bow 13 in the both-hands field, which slot 10 refuses as type 5", "body-part:14", { "body-part:14": 13 }, "weapon-attach-bow-slot-11-unported:13"],
    ["the (8,1) one-handed item 5802 in the left-hand field", "body-part:8", { "body-part:8": 5802 }, "weapon-attach-left-hand-one-handed-route-unported:5802"],
    ["dual item 1299 (handness 3)", "body-part:14", { "body-part:14": 1299 }, "weapon-attach-dual-handness-unported:3:1299"],
    ["dual fist item 253 (handness 7)", "body-part:14", { "body-part:14": 253 }, "weapon-attach-dual-handness-unported:7:253"],
    ["weapon row 2505 equipped into body-part:0", "body-part:0", { "body-part:0": 2505 }, "weapon-attach-body-part-route-undecoded:0"],
    ["add_bone row 6529 (row+0x160 nonzero)", "body-part:14", { "body-part:14": 6529 }, "weapon-attach-add-bone-route-unported:6529"],
    ["an item weapongrp does not list", "body-part:7", { "body-part:7": 99999 }, "weapon-attach-row-outside-selector-scope:99999"],
  ] as const)("names a gap for %s", async (_label, slot, equipment, reason) => {
    expect(await resolve(slot, equipment)).toMatchObject({ status: "gap", equipmentSlot: slot, reason });
  });

  it("names a non-weapon row as outside the selector scope and passes an unresolved weapon table through", async () => {
    const nonWeaponRow: WeaponHandnessOfItem = () => Promise.resolve({ status: "listed", record: { tag: 1, handness: 1, addBone: 0 } });
    expect(await resolve("body-part:7", { "body-part:7": 1 }, nonWeaponRow)).toMatchObject({ reason: "weapon-attach-row-outside-selector-scope:1" });
    const unresolvedTable: WeaponHandnessOfItem = () => Promise.resolve({ status: "unresolved", reason: "weapongrp-not-in-catalog" });
    expect(await resolve("body-part:7", { "body-part:7": 1 }, unresolvedTable)).toMatchObject({ status: "gap", reason: "weapongrp-not-in-catalog" });
  });

  it("refuses a slot that holds no item", async () => {
    await expect(resolve("body-part:7", {})).rejects.toThrow("No item is equipped in body-part:7.");
  });
});
