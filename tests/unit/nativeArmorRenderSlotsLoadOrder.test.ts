import { describe, expect, it } from "vitest";

describe("native armor render slots load order", () => {
  it("names user-item-field-writer-unverified in the rule and named gaps when the weapon attach slot module loads first", async () => {
    await import("../../src/assets/native/nativeWeaponAttachSlot");
    const { armorRenderSlotRule, resolveArmorRenderSlots } = await import("../../src/assets/native/nativeArmorRenderSlots");
    const resolution = resolveArmorRenderSlots({}, { status: "resolved", meshType: 0 }, itemId => {
      throw new Error(`No lookup expected for item ${itemId}.`);
    });
    expect(armorRenderSlotRule).toContain("15 and 16 +0xc0 (user-item-field-writer-unverified)");
    expect(resolution.namedGaps[0]).toBe("user-item-field-writer-unverified");
  });
});
