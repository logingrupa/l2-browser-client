import { describe, expect, it, vi } from "vitest";
import type { ServedNativeTableRead } from "../../src/assets/native/fetchServedNativeTable";
import { resolveEquippedWeaponAnimType } from "../../src/assets/native/nativeWeaponAnimType";
import { createWeapongrpHandnessOfItem, weapongrpTableId, type WeaponHandnessRead } from "../../src/assets/native/weapongrpHandness";

const manifest = "/l2/tables/6ee1dfa6c396b1f8bc969eeb48c8342028b7f551dbf8bb5ef106669937d50613/weapongrp.json";
const servedShortSwordRow = { object_id: 1, tag: 0, body_part: 7, handness: 1, weapon_type: 1 };
const servedItem7826Row = { object_id: 7826, tag: 0, body_part: 7, handness: 1, weapon_type: 1 };
const servedClubRow = { object_id: 4, tag: 0, body_part: 7, handness: 1, weapon_type: 2 };
const servedWillowStaffRow = { object_id: 8, tag: 0, body_part: 14, handness: 4, weapon_type: 2 };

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
    expect(await resolveEquippedWeaponAnimType({ upper: 22 }, handnessOfItem)).toEqual({ status: "resolved", weaponType: 0 });
    expect(readTable).not.toHaveBeenCalled();
  });

  it("gives family 1 for a sole handness 1 weapon in either hand, reading the served table once", async () => {
    const { readTable, handnessOfItem } = handnessOver([servedShortSwordRow, servedItem7826Row]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": 7826 }, handnessOfItem)).toEqual({ status: "resolved", weaponType: 1 });
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": 1 }, handnessOfItem)).toEqual({ status: "resolved", weaponType: 1 });
    expect(readTable).toHaveBeenCalledOnce();
    expect(readTable).toHaveBeenCalledWith(weapongrpTableId, expect.any(AbortSignal));
  });

  it("uses handness, not weapon_type, for the club", async () => {
    const { handnessOfItem } = handnessOver([servedClubRow]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": 4 }, handnessOfItem)).toEqual({ status: "resolved", weaponType: 1 });
  });

  it("names the undecoded hand slot when the right-hand and left-hand rules disagree", async () => {
    const { handnessOfItem } = handnessOver([servedWillowStaffRow]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:14": 8 }, handnessOfItem)).toEqual({ status: "unresolved", reason: "skill-anim-hand-slot-undecoded:8" });
  });

  it("names the undecoded hand slots for two items and for an item without a weapon row", async () => {
    const { handnessOfItem } = handnessOver([servedShortSwordRow]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:14": 8, "body-part:7": 1 }, handnessOfItem))
      .toEqual({ status: "unresolved", reason: "skill-anim-hand-slot-undecoded:1,8" });
    expect(await resolveEquippedWeaponAnimType({ "body-part:14": 8 }, handnessOfItem)).toEqual({ status: "unresolved", reason: "skill-anim-hand-slot-undecoded:8" });
  });

  it("names a weapon table the served catalog does not list", async () => {
    const handnessOfItem = createWeapongrpHandnessOfItem(() => Promise.resolve<ServedNativeTableRead>({ status: "not-in-catalog", key: "table:weapongrp",
      reason: "weapongrp has no tables record in the served catalog" }), new AbortController().signal);
    expect(await handnessOfItem(1)).toEqual<WeaponHandnessRead>({ status: "unresolved", reason: "weapongrp-not-in-catalog" });
  });

  it.each([
    ["a row without handness", [{ object_id: 1, tag: 0 }], "row 0 has no tag and handness"],
    ["a repeated item", [servedShortSwordRow, servedShortSwordRow], "row 1 repeats item 1"],
  ])("refuses a weapon table with %s", async (_label, rows, problem) => {
    await expect(handnessOver(rows).handnessOfItem(1)).rejects.toThrow(problem);
  });
});
