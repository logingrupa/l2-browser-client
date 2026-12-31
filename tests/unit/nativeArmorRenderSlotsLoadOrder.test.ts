import { describe, expect, it } from "vitest";

describe("native armor render slots load order", () => {
  it("names an undecoded body part and the route gaps from the gap name module when the weapon attach slot module loads first", async () => {
    await import("../../src/assets/native/nativeWeaponAttachSlot");
    const { armorRenderSlotRule, resolveArmorRenderSlots } = await import("../../src/assets/native/nativeArmorRenderSlots");
    const resolution = resolveArmorRenderSlots({ "body-part:6": 26 }, { status: "resolved", meshType: 0 }, itemId => {
      throw new Error(`No lookup expected for item ${itemId}.`);
    });
    expect(resolution.gaps).toEqual([{ status: "gap", bodyPart: 6, itemId: 26, reason: "equipment-slot-meaning-undecoded:6" }]);
    expect(armorRenderSlotRule).toContain("RW15-1 (rea-deliveries/20261231-equipment-meshes-rw15 (manifest de9ddae2");
    expect(resolution.namedGaps).toEqual(["get-mesh-type-user-ids-unwired", "get-pc-mesh-name-hard-coded-swaps-unported",
      "equipment-apply-store-observing-hold-unserved:pawn+0x62c-9-and-10:RW15-1",
      "equipment-apply-weapon-routes-untraced:CurWeaponType-and-attack-sounds-on-packet:RW15-1",
      "equipment-apply-throw-and-spelled-target-destroy-code-only:ThrowAttackProcess-state-6,SpelledTargetDestroyNotify-0x10513051:RW15-1",
      "equipment-apply-npc-pawn-uncovered:OnEquipItem-needs-User+0x204:RW15-1",
      "equipment-apply-remote-skill-cast-hold-unported:spawned-player-casts-unpresented-hold-no-+0x62c-5:RW15-1",
      "equipment-apply-unplayed-cast-selection-unheld:refused-or-unscheduled-cast-holds-no-+0x62c-5:RW15-1", "material-find-most-recent-in-memory-unported"]);
  });
});
