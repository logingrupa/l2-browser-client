import { describe, expect, it } from "vitest";

describe("native armor render slots load order", () => {
  it("names an undecoded body part and the route gaps from the gap name module when the weapon attach slot module loads first", async () => {
    await import("../../src/assets/native/nativeWeaponAttachSlot");
    const { armorRenderSlotRule, resolveArmorRenderSlots } = await import("../../src/assets/native/nativeArmorRenderSlots");
    const resolution = resolveArmorRenderSlots({ "body-part:6": 26 }, { status: "resolved", meshType: 0 }, itemId => {
      throw new Error(`No lookup expected for item ${itemId}.`);
    });
    expect(resolution.gaps).toEqual([{ status: "gap", bodyPart: 6, itemId: 26, reason: "equipment-slot-meaning-undecoded:6" }]);
    expect(armorRenderSlotRule).toContain("(armor-equip-apply-action-end-queue-unported)");
    expect(resolution.namedGaps).toEqual(["get-mesh-type-user-ids-unwired", "get-pc-mesh-name-hard-coded-swaps-unported",
      "armor-equip-apply-action-end-queue-unported", "material-find-most-recent-in-memory-unported"]);
  });
});
