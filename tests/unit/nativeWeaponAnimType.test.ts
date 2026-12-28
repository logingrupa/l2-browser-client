import { describe, expect, it, vi } from "vitest";
import type { ServedNativeTableRead } from "../../src/assets/native/fetchServedNativeTable";
import { equippedHandSlotItemsKey, resolveEquippedWeaponAnimType, sortedEquippedHandSlotItemIds } from "../../src/assets/native/nativeWeaponAnimType";
import { createWeapongrpHandnessOfItem, weapongrpTableId, type WeaponHandnessRead } from "../../src/assets/native/weapongrpHandness";
import { liveCaptures } from "../fixtures/liveCaptures20261227Fixture";

const manifest = "/l2/tables/6ee1dfa6c396b1f8bc969eeb48c8342028b7f551dbf8bb5ef106669937d50613/weapongrp.json";
const servedShortSwordRow = { object_id: 1, tag: 0, body_part: 7, handness: 1, weapon_type: 1, UNK_2: 0 };
const servedItem7826Row = { object_id: 7826, tag: 0, body_part: 7, handness: 1, weapon_type: 1, UNK_2: 0 };
const servedClubRow = { object_id: 4, tag: 0, body_part: 7, handness: 1, weapon_type: 2, UNK_2: 0 };
const servedWillowStaffRow = { object_id: 8, tag: 0, body_part: 14, handness: 4, weapon_type: 2, UNK_2: 0 };
const servedItem1299DualRow = { object_id: 1299, tag: 0, body_part: 14, handness: 3, weapon_type: 8, UNK_2: 0 };
const servedItem253DualFistRow = { object_id: 253, tag: 0, body_part: 14, handness: 7, weapon_type: 5, UNK_2: 0 };
const shortSwordRowWithNonWeaponTag = { ...servedShortSwordRow, tag: 1 };
const servedSmallShieldRow = { object_id: 20, tag: 0, body_part: 8, handness: 0, weapon_type: 0, UNK_2: 0 };
const servedItem13BowRow = { object_id: 13, tag: 0, body_part: 14, handness: 5, weapon_type: 6, UNK_2: 0 };

function servedWeapongrp(rows: readonly unknown[], recordCount = rows.length): ServedNativeTableRead {
  return { status: "converted", key: `table:${weapongrpTableId}`,
    bytes: new TextEncoder().encode(JSON.stringify({ kind: "native-table", recordCount: rows.length, records: { data: rows.length, item: rows } })),
    record: { table: weapongrpTableId, manifest, manifestSha256: "6ee1dfa6c396b1f8bc969eeb48c8342028b7f551dbf8bb5ef106669937d50613", manifestBytes: 1,
      recordCount, sourceSha256: "eea267ac21afa5f2e148349d5aaab9670dbc67cde3878f1a8db5aba2364550b9" } };
}

function handnessOver(rows: readonly unknown[]) {
  const readTable = vi.fn(() => Promise.resolve(servedWeapongrp(rows)));
  return { readTable, handnessOfItem: createWeapongrpHandnessOfItem(readTable, new AbortController().signal) };
}

describe("equipped weapon animation type", () => {
  it("gives WT_HAND with no hand item equipped and reads no weapon table", async () => {
    const { readTable, handnessOfItem } = handnessOver([servedShortSwordRow]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:10": 22 }, handnessOfItem)).toEqual({ status: "resolved", weaponType: 0 });
    expect(readTable).not.toHaveBeenCalled();
  });

  it("gives family 1 for a sole handness 1 weapon, which every hand slot the selector can fill turns into 1, reading the served table once", async () => {
    const { readTable, handnessOfItem } = handnessOver([servedShortSwordRow, servedItem7826Row]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": 7826 }, handnessOfItem)).toEqual({ status: "resolved", weaponType: 1 });
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": 1 }, handnessOfItem)).toEqual({ status: "resolved", weaponType: 1 });
    expect(readTable).toHaveBeenCalledOnce();
    expect(readTable).toHaveBeenCalledWith(weapongrpTableId, expect.any(AbortSignal));
  });

  it("reads only the right, left and both-hands slots, body parts 7, 8 and 14, so a head armor keeps WT_HAND bare and WT_1HS beside 7826", async () => {
    const { readTable, handnessOfItem } = handnessOver([servedItem7826Row]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:6": 26 }, handnessOfItem)).toEqual({ status: "resolved", weaponType: 0 });
    expect(readTable).not.toHaveBeenCalled();
    expect(await resolveEquippedWeaponAnimType({ "body-part:6": 26, "body-part:7": 7826 }, handnessOfItem)).toEqual({ status: "resolved", weaponType: 1 });
    expect(sortedEquippedHandSlotItemIds({ "body-part:10": 22, "body-part:6": 26, "body-part:14": 8, "body-part:8": 18, "body-part:7": 7826 })).toEqual([8, 18, 7826]);
  });

  it("gives family 1 for a sole handness 0 shield in the left hand field, as shield 20 at +0xb8 did live in the offline viewer through CharInfo (eq1-q1 d118bab8)", async () => {
    const pinned = liveCaptures.shieldAloneWeaponType;
    expect(liveCaptures.reports[pinned.report].slice(0, 8)).toBe("d118bab8");
    const { handnessOfItem } = handnessOver([servedSmallShieldRow]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:8": pinned.shieldItemId }, handnessOfItem)).toEqual({ status: "resolved", weaponType: pinned.weaponType });
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": pinned.shieldItemId }, handnessOfItem))
      .toEqual({ status: "unresolved", reason: `skill-anim-hand-slot-undecoded:${pinned.shieldItemId}` });
    expect(equippedHandSlotItemsKey({ "body-part:8": 20 })).not.toBe(equippedHandSlotItemsKey({ "body-part:7": 20 }));
  });

  it("gives WT_BOW 5 for a sole handness 5 bow in the both-hands field, as bow 13 at +0xd0 did live in the offline viewer through CharInfo (eq1-q1 d118bab8)", async () => {
    const pinned = liveCaptures.bowWeaponType;
    expect(liveCaptures.reports[pinned.report].slice(0, 8)).toBe("d118bab8");
    const { handnessOfItem } = handnessOver([servedItem13BowRow]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:14": pinned.bowItemId }, handnessOfItem)).toEqual({ status: "resolved", weaponType: pinned.weaponType });
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": pinned.bowItemId }, handnessOfItem))
      .toEqual({ status: "unresolved", reason: `skill-anim-hand-slot-undecoded:${pinned.bowItemId}` });
    expect(await resolveEquippedWeaponAnimType({ "body-part:8": pinned.bowItemId }, handnessOfItem))
      .toEqual({ status: "unresolved", reason: `skill-anim-hand-slot-undecoded:${pinned.bowItemId}` });
  });

  it("gives WT_1HS 1 for a handness 1 sword in the right hand field beside a handness 0 shield in the left, as 7826 at +0xb4 with 20 at +0xb8 did live (eq1-q1 d118bab8)", async () => {
    const pinned = liveCaptures.swordWithShieldWeaponType;
    const { readTable, handnessOfItem } = handnessOver([servedItem7826Row, servedSmallShieldRow]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": pinned.swordItemId, "body-part:8": pinned.shieldItemId }, handnessOfItem))
      .toEqual({ status: "resolved", weaponType: pinned.weaponType });
    expect(readTable).toHaveBeenCalledOnce();
    expect(await resolveEquippedWeaponAnimType({ "body-part:14": pinned.swordItemId, "body-part:8": pinned.shieldItemId }, handnessOfItem))
      .toEqual({ status: "unresolved", reason: `skill-anim-hand-slot-undecoded:${pinned.shieldItemId},${pinned.swordItemId}` });
  });

  it.each([
    ["a bow beside a shield", { "body-part:14": 13, "body-part:8": 20 }, "13,20"],
    ["a bow beside a sword", { "body-part:14": 13, "body-part:7": 7826 }, "13,7826"],
    ["two handness 1 swords", { "body-part:7": 1, "body-part:8": 7826 }, "1,7826"],
  ])("names the undecoded hand slots for %s, a combination the eq1-q1 capture does not show", async (_label, equipment, itemIds) => {
    const { handnessOfItem } = handnessOver([servedShortSwordRow, servedItem7826Row, servedSmallShieldRow, servedItem13BowRow]);
    expect(await resolveEquippedWeaponAnimType(equipment, handnessOfItem)).toEqual({ status: "unresolved", reason: `skill-anim-hand-slot-undecoded:${itemIds}` });
  });

  it("uses handness, not weapon_type, for the club", async () => {
    const { handnessOfItem } = handnessOver([servedClubRow]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": 4 }, handnessOfItem)).toEqual({ status: "resolved", weaponType: 1 });
  });

  it.each([
    ["the willow staff, handness 4", servedWillowStaffRow],
    ["dual sword item 1299, handness 3, which gives 1 from the right hand alone but 3 from the both-hands field", servedItem1299DualRow],
    ["dual fist item 253, handness 7, which gives 1 from the right hand alone but 7 from the both-hands field", servedItem253DualFistRow],
    ["a row whose tag is not the weapon tag 0", shortSwordRowWithNonWeaponTag],
  ])("names the undecoded hand slot for %s", async (_label, row) => {
    const { handnessOfItem } = handnessOver([row]);
    expect(await resolveEquippedWeaponAnimType({ [`body-part:${row.body_part}`]: row.object_id }, handnessOfItem))
      .toEqual({ status: "unresolved", reason: `skill-anim-hand-slot-undecoded:${row.object_id}` });
  });

  it("names the undecoded hand slots for two items and for an item without a weapon row", async () => {
    const { handnessOfItem } = handnessOver([servedShortSwordRow]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:14": 8, "body-part:7": 1 }, handnessOfItem))
      .toEqual({ status: "unresolved", reason: "skill-anim-hand-slot-undecoded:1,8" });
    expect(await resolveEquippedWeaponAnimType({ "body-part:14": 8 }, handnessOfItem)).toEqual({ status: "unresolved", reason: "skill-anim-hand-slot-undecoded:8" });
  });

  it("passes a weapon table the served catalog does not list through as unresolved", async () => {
    const handnessOfItem = createWeapongrpHandnessOfItem(() => Promise.resolve<ServedNativeTableRead>({ status: "not-in-catalog", key: "table:weapongrp",
      reason: "weapongrp has no tables record in the served catalog" }), new AbortController().signal);
    expect(await handnessOfItem(1)).toEqual<WeaponHandnessRead>({ status: "unresolved", reason: "weapongrp-not-in-catalog" });
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": 1 }, handnessOfItem)).toEqual({ status: "unresolved", reason: "weapongrp-not-in-catalog" });
  });

  it.each([
    ["a row without handness", [{ object_id: 1, tag: 0 }], "row 0 has no tag and handness"],
    ["a row without the UNK_2 add_bone column", [{ object_id: 1, tag: 0, handness: 1 }], "row 0 has no UNK_2 add_bone"],
    ["a repeated item", [servedShortSwordRow, servedShortSwordRow], "row 1 repeats item 1"],
  ])("refuses a weapon table with %s", async (_label, rows, problem) => {
    await expect(handnessOver(rows).handnessOfItem(1)).rejects.toThrow(problem);
  });
});
