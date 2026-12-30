import { describe, expect, it, vi } from "vitest";
import type { ServedNativeTableRead } from "../../src/assets/native/fetchServedNativeTable";
import {
  equippedHandSlotItemsKey, resolveEquippedWeaponAnimType, sortedEquippedHandSlotItemIds, weaponTypePawnOfEntityKind, type WeaponTypePawn,
} from "../../src/assets/native/nativeWeaponAnimType";
import { createWeapongrpHandnessOfItem, weapongrpTableId, type WeaponHandnessRead } from "../../src/assets/native/weapongrpHandness";
import type { WorldEntity } from "../../src/world/worldTypes";
import { emptyNpcHandItemId, npcHandItemPresets } from "../../src/ui/devSheet/npcHandItemPresets";
import { liveCaptures } from "../fixtures/liveCaptures20261227Fixture";

const manifest = "/l2/tables/6ee1dfa6c396b1f8bc969eeb48c8342028b7f551dbf8bb5ef106669937d50613/weapongrp.json";
const servedShortSwordRow = { object_id: 1, tag: 0, body_part: 7, handness: 1, weapon_type: 1, UNK_2: 0 };
const servedItem7826Row = { object_id: 7826, tag: 0, body_part: 7, handness: 1, weapon_type: 1, UNK_2: 0 };
const servedClubRow = { object_id: 4, tag: 0, body_part: 7, handness: 1, weapon_type: 2, UNK_2: 0 };
const servedSmallShieldRow = { object_id: 20, tag: 0, body_part: 8, handness: 0, weapon_type: 0, UNK_2: 0 };
const servedItem13BowRow = { object_id: 13, tag: 0, body_part: 14, handness: 5, weapon_type: 6, UNK_2: 0 };
const shortSwordRowWithNonWeaponTag = { ...servedShortSwordRow, tag: 1 };

const rw4Items = { shield: 18, "1HS": 1, "2HS": 70, "dual swords": 2516, pole: 15, bow: 13, throw: 2507, fists: 253, armor: 22, arrow: 17, adena: 57 } as const;
type Rw4ItemName = keyof typeof rw4Items;
const rw4ItemNames = Object.keys(rw4Items) as Rw4ItemName[];
const rw4WeaponRows = [[18, 0], [1, 1], [70, 2], [2516, 3], [15, 4], [13, 5], [2507, 6], [253, 7]]
  .map(([object_id, handness]) => ({ object_id, tag: 0, handness, UNK_2: 0 }));

const rw4BothHandsAlone: Readonly<Record<Rw4ItemName, number>> = { shield: 0, "1HS": 1, "2HS": 2, "dual swords": 3, pole: 4, bow: 5, throw: 6, fists: 7,
  armor: 0, arrow: 0, adena: 0 };
const rw4BothHandsWithLeft: Readonly<Partial<Record<Rw4ItemName, Readonly<Record<Rw4ItemName, number>>>>> = {
  "1HS": { shield: 1, "1HS": 1, "2HS": 1, "dual swords": 1, pole: 1, bow: 1, throw: 1, fists: 1, armor: 1, arrow: 1, adena: 1 },
  "dual swords": { shield: 1, "1HS": 1, "2HS": 1, "dual swords": 1, pole: 1, bow: 1, throw: 1, fists: 1, armor: 1, arrow: 1, adena: 1 },
  bow: { shield: 5, "1HS": 5, "2HS": 5, "dual swords": 5, pole: 5, bow: 5, throw: 5, fists: 5, armor: 5, arrow: 5, adena: 5 },
  armor: { shield: 1, "1HS": 0, "2HS": 0, "dual swords": 0, pole: 0, bow: 0, throw: 0, fists: 0, armor: 0, arrow: 0, adena: 0 },
};
const rw4BothHandsWithRight: Readonly<Partial<Record<Rw4ItemName, Readonly<Record<Rw4ItemName, number>>>>> = {
  "2HS": { shield: 0, "1HS": 1, "2HS": 2, "dual swords": 1, pole: 4, bow: 0, throw: 6, fists: 1, armor: 0, arrow: 0, adena: 0 },
  "dual swords": { shield: 0, "1HS": 1, "2HS": 1, "dual swords": 3, pole: 1, bow: 1, throw: 1, fists: 1, armor: 1, arrow: 1, adena: 1 },
  bow: { shield: 0, "1HS": 1, "2HS": 1, "dual swords": 1, pole: 1, bow: 5, throw: 1, fists: 1, armor: 5, arrow: 5, adena: 5 },
  fists: { shield: 0, "1HS": 1, "2HS": 1, "dual swords": 1, pole: 1, bow: 1, throw: 1, fists: 7, armor: 1, arrow: 1, adena: 1 },
};
const rw4BowInRightByLeftItem: Readonly<Record<WeaponTypePawn, Readonly<Record<Rw4ItemName | "none", number>>>> = {
  npc: { none: 5, shield: 1, "1HS": 1, "2HS": 0, "dual swords": 1, pole: 0, bow: 5, throw: 0, fists: 1, armor: 0, arrow: 0, adena: 0 },
  player: { none: 5, shield: 1, "1HS": 1, "2HS": 0, "dual swords": 0, pole: 0, bow: 0, throw: 0, fists: 0, armor: 0, arrow: 0, adena: 0 },
};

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

const rw4HandnessOfItem = handnessOver(rw4WeaponRows).handnessOfItem;

async function rw4WeaponType(equipment: WorldEntity["equipment"], pawn: WeaponTypePawn): Promise<number | string> {
  const read = await resolveEquippedWeaponAnimType(equipment, rw4HandnessOfItem, pawn);
  return read.status === "resolved" ? read.weaponType : read.reason;
}

describe("equipped weapon animation type, GetItemClassID 0x10482100 then GetAnimType 0x10485c10 in class-id mode", () => {
  it("gives WT_HAND with no hand item equipped and reads no weapon table", async () => {
    const { readTable, handnessOfItem } = handnessOver([servedShortSwordRow]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:10": 22 }, handnessOfItem, "player")).toEqual({ status: "resolved", weaponType: 0 });
    expect(readTable).not.toHaveBeenCalled();
  });

  it("gives family 1 for a sole handness 1 weapon in the right hand, reading the served table once", async () => {
    const { readTable, handnessOfItem } = handnessOver([servedShortSwordRow, servedItem7826Row]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": 7826 }, handnessOfItem, "player")).toEqual({ status: "resolved", weaponType: 1 });
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": 1 }, handnessOfItem, "npc")).toEqual({ status: "resolved", weaponType: 1 });
    expect(readTable).toHaveBeenCalledOnce();
    expect(readTable).toHaveBeenCalledWith(weapongrpTableId, expect.any(AbortSignal));
  });

  it("reads only the right, left and both-hands fields, body parts 7, 8 and 14, so a head armor keeps WT_HAND bare and WT_1HS beside 7826", async () => {
    const { readTable, handnessOfItem } = handnessOver([servedItem7826Row]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:6": 26 }, handnessOfItem, "player")).toEqual({ status: "resolved", weaponType: 0 });
    expect(readTable).not.toHaveBeenCalled();
    expect(await resolveEquippedWeaponAnimType({ "body-part:6": 26, "body-part:7": 7826 }, handnessOfItem, "player"))
      .toEqual({ status: "resolved", weaponType: 1 });
    expect(sortedEquippedHandSlotItemIds({ "body-part:10": 22, "body-part:6": 26, "body-part:14": 8, "body-part:8": 18, "body-part:7": 7826 })).toEqual([8, 18, 7826]);
  });

  it("keeps the eq1-q1 live results: shield 20 alone at +0xb8 gives 1, 7826 beside 20 gives 1, bow 13 at +0xd0 gives 5 (d118bab8)", async () => {
    const { shieldAloneWeaponType, swordWithShieldWeaponType, bowWeaponType } = liveCaptures;
    expect(liveCaptures.reports[bowWeaponType.report].slice(0, 8)).toBe("d118bab8");
    const { handnessOfItem } = handnessOver([servedItem7826Row, servedSmallShieldRow, servedItem13BowRow]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:8": shieldAloneWeaponType.shieldItemId }, handnessOfItem, "player"))
      .toEqual({ status: "resolved", weaponType: shieldAloneWeaponType.weaponType });
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": swordWithShieldWeaponType.swordItemId, "body-part:8": swordWithShieldWeaponType.shieldItemId },
      handnessOfItem, "player")).toEqual({ status: "resolved", weaponType: swordWithShieldWeaponType.weaponType });
    expect(await resolveEquippedWeaponAnimType({ "body-part:14": bowWeaponType.bowItemId }, handnessOfItem, "player"))
      .toEqual({ status: "resolved", weaponType: bowWeaponType.weaponType });
    expect(equippedHandSlotItemsKey({ "body-part:8": 20 })).not.toBe(equippedHandSlotItemsKey({ "body-part:7": 20 }));
  });

  it("resolves the player results the GetAnimType rule now decodes: a shield alone in the right gives 0, a bow alone in the right gives 5", async () => {
    const { handnessOfItem } = handnessOver([servedSmallShieldRow, servedItem13BowRow]);
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": 20 }, handnessOfItem, "player")).toEqual({ status: "resolved", weaponType: 0 });
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": 13 }, handnessOfItem, "player")).toEqual({ status: "resolved", weaponType: 5 });
    expect(await resolveEquippedWeaponAnimType({ "body-part:8": 13 }, handnessOfItem, "player")).toEqual({ status: "resolved", weaponType: 0 });
    expect(await resolveEquippedWeaponAnimType({ "body-part:8": 13 }, handnessOfItem, "npc")).toEqual({ status: "resolved", weaponType: 5 });
  });

  it.each(rw4ItemNames)("gives the RW-4 q5 both-hands-alone type for %s at +0xd0 (q5.json 77135608 bothAlone)", async name => {
    expect(await rw4WeaponType({ "body-part:14": rw4Items[name] }, "player")).toBe(rw4BothHandsAlone[name]);
  });

  it.each(Object.entries(rw4BothHandsWithLeft))("gives the RW-4 q5 type for %s at +0xd0 with each item at +0xb8 (q5.json bothWithLeft)", async (both, row) => {
    for (const left of rw4ItemNames) {
      expect([left, await rw4WeaponType({ "body-part:14": rw4Items[both as Rw4ItemName], "body-part:8": rw4Items[left] }, "player")]).toEqual([left, row[left]]);
    }
  });

  it.each(Object.entries(rw4BothHandsWithRight))("gives the RW-4 q5 type for %s at +0xd0 with each item at +0xb4 (q5.json bothWithRight)", async (both, row) => {
    for (const right of rw4ItemNames) {
      expect([right, await rw4WeaponType({ "body-part:14": rw4Items[both as Rw4ItemName], "body-part:7": rw4Items[right] }, "player")]).toEqual([right, row[right]]);
    }
  });

  it.each(["npc", "player"] as const)("drops a right-hand bow for the left item as the %s rows of RW-4 q7 (q7.json ba9a2e2b typeByLeftItem)", async pawn => {
    for (const [left, weaponType] of Object.entries(rw4BowInRightByLeftItem[pawn])) {
      const equipment = left === "none" ? { "body-part:7": rw4Items.bow } : { "body-part:7": rw4Items.bow, "body-part:8": rw4Items[left as Rw4ItemName] };
      expect([left, await rw4WeaponType(equipment, pawn)]).toEqual([left, weaponType]);
    }
  });

  it.each(npcHandItemPresets)("resolves rw2-npc row $rw2NpcRow, $caseName, to its live CurWeaponType $liveWeaponType in NPC mode (RW-2 q3 weaponTypeByHands)",
    async preset => {
      const equipment = { ...(preset.rightHandItemId === emptyNpcHandItemId ? {} : { "body-part:7": preset.rightHandItemId }),
        ...(preset.leftHandItemId === emptyNpcHandItemId ? {} : { "body-part:8": preset.leftHandItemId }) };
      expect(await rw4WeaponType(equipment, "npc")).toBe(preset.liveWeaponType);
    });

  it("lets a non-weapon fill its field and block the fallbacks, as the RW-4 q3 cases (q3.json eeaaceef)", async () => {
    expect(await rw4WeaponType({ "body-part:7": rw4Items.bow, "body-part:8": rw4Items.arrow }, "npc")).toBe(0);
    expect(await rw4WeaponType({ "body-part:14": rw4Items["2HS"], "body-part:7": rw4Items.adena }, "player")).toBe(0);
    expect(await rw4WeaponType({ "body-part:14": rw4Items["dual swords"], "body-part:8": rw4Items.arrow }, "player")).toBe(1);
    for (const field of ["body-part:7", "body-part:8", "body-part:14"] as const) {
      for (const item of [rw4Items.armor, rw4Items.arrow, rw4Items.adena]) expect(await rw4WeaponType({ [field]: item }, "npc")).toBe(0);
    }
  });

  it("gives dual swords and fists their type only with the same id in both hands for an NPC, whose NpcInfo carries no both-hands field (q5.json)", async () => {
    expect(await rw4WeaponType({ "body-part:7": rw4Items["dual swords"], "body-part:8": rw4Items["dual swords"] }, "npc")).toBe(3);
    expect(await rw4WeaponType({ "body-part:7": rw4Items.fists, "body-part:8": rw4Items.fists }, "npc")).toBe(7);
    expect(await rw4WeaponType({ "body-part:7": rw4Items["dual swords"] }, "npc")).toBe(1);
    expect(await rw4WeaponType({ "body-part:7": rw4Items["2HS"] }, "npc")).toBe(2);
  });

  it("uses handness, not weapon_type, for the club, and counts a row whose tag is not the weapon tag 0 as a filled non-weapon", async () => {
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": 4 }, handnessOver([servedClubRow]).handnessOfItem, "player"))
      .toEqual({ status: "resolved", weaponType: 1 });
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": 1 }, handnessOver([shortSwordRowWithNonWeaponTag]).handnessOfItem, "player"))
      .toEqual({ status: "resolved", weaponType: 0 });
  });

  it("reads player kinds in player mode and monsters and NPCs in NPC mode", () => {
    expect(["local-player", "remote-player", "monster", "npc"].map(kind => weaponTypePawnOfEntityKind(kind as WorldEntity["kind"])))
      .toEqual(["player", "player", "npc", "npc"]);
  });

  it("passes a weapon table the served catalog does not list through as unresolved", async () => {
    const handnessOfItem = createWeapongrpHandnessOfItem(() => Promise.resolve<ServedNativeTableRead>({ status: "not-in-catalog", key: "table:weapongrp",
      reason: "weapongrp has no tables record in the served catalog" }), new AbortController().signal);
    expect(await handnessOfItem(1)).toEqual<WeaponHandnessRead>({ status: "unresolved", reason: "weapongrp-not-in-catalog" });
    expect(await resolveEquippedWeaponAnimType({ "body-part:7": 1 }, handnessOfItem, "player")).toEqual({ status: "unresolved", reason: "weapongrp-not-in-catalog" });
  });

  it.each([
    ["a row without handness", [{ object_id: 1, tag: 0 }], "row 0 has no tag and handness"],
    ["a row without the UNK_2 add_bone column", [{ object_id: 1, tag: 0, handness: 1 }], "row 0 has no UNK_2 add_bone"],
    ["a repeated item", [servedShortSwordRow, servedShortSwordRow], "row 1 repeats item 1"],
  ])("refuses a weapon table with %s", async (_label, rows, problem) => {
    await expect(handnessOver(rows).handnessOfItem(1)).rejects.toThrow(problem);
  });
});
