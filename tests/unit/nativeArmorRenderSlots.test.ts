import { describe, expect, it } from "vitest";
import { armorMeshTypeUnservedReason, type NativeArmorMeshTypeCell, type NativeArmorMeshTypeRead } from "../../src/assets/native/nativeArmorMeshType";
import { armorChestFieldTwoItemsReason, armorTextureExportTableUnservedReasonPrefix, confirmArmorCellPackage,
  elfGloveSwapChestUnresolvedReasonPrefix,
  getMeshTypeUserIdsUnwiredGap, getPcMeshNameHardCodedSwapsUnportedGap, readArmorMeshTypeOfProfile, resolveArmorRenderSlots, type ArmorMeshTypeOfProfile, type ArmorRenderSlotCell,
  type ArmorRenderSlotRead,
} from "../../src/assets/native/nativeArmorRenderSlots";
import type { NativeCatalogLookup } from "../../src/assets/native/nativeCatalogIndex";
import { materialFindMostRecentInMemoryUnportedGap } from "../../src/assets/native/nativeMaterialLoadOfName";
import { playerMeshTypeOfClass } from "../../src/assets/native/playerMeshTypeOfClass";
import { pawnEquipmentApplyNamedGaps, pawnEquipmentApplyQueueRule } from "../../src/assets/native/pawnEquipmentApplyRule";
import type { BodyPartEquipmentSlot } from "../../src/world/worldTypes";

const integrationCatalogPath = "C:/Users/rolan/.t3/worktrees/l2-browser-client/autonomous-roadmap/artifacts/lane-store/integration/l2/catalog.json";
const integrationCatalogSha256 = "8e0e2ba5739cd47b151ae48d297707e8df67a13dcf7ebe11afc6b2d0533ba623";
const armorColumnMapSource = "REA EQ-2 q6 c9d2fdc5 (delivery manifest 300aa15e): armorgrp row Serialize 0x1044d1b0 column map";
const itemCensusPath = "docs/parts/items/item-census.json";

const servedItem22ChestOrdinals = [0, 6, 8, 10, 12, 14, 16, 20, 22, 24];
const servedItem1124BootsOrdinals = [0, 4, 6, 8, 10, 12, 14, 16, 20, 22, 24, 26];

const servedMaleFighterSourceEvidence = {
  actorClassDefaults: { HeadBone: "Bip01_head", LeftArmBone: "Shield_L_Bone", LeftHandBone: "Weapon_L_Bone", RightArmBone: "Shield_R_Bone",
    RightHandBone: "Weapon_R_Bone", class: "LineageWarrior.MFighter" },
  animationFamilies: { meshType: 0, path: "recipes/actors/character-animation-families.json" },
};
const servedFemaleFighterSourceEvidence = {
  ...servedMaleFighterSourceEvidence,
  actorClassDefaults: { ...servedMaleFighterSourceEvidence.actorClassDefaults, class: "LineageWarrior.FFighter" },
  animationFamilies: { ...servedMaleFighterSourceEvidence.animationFamilies, meshType: 1 },
};

const maleFighter: ArmorMeshTypeOfProfile = { status: "resolved", meshType: 0 };
const femaleFighter: ArmorMeshTypeOfProfile = { status: "resolved", meshType: 1 };

function cell(element: number, primaryMesh: string | null, primaryTexture: string | null, addMesh: string | null = null,
  addTexture: string | null = null): NativeArmorMeshTypeCell {
  return { element, primaryMesh, primaryTexture, addMesh, addTexture };
}

function servedPrimary(meshType: number, cells: readonly NativeArmorMeshTypeCell[]): NativeArmorMeshTypeRead {
  return { status: "served", armorMeshType: { meshType, matrix: "primary", cells, source: armorColumnMapSource } };
}

const unserved: NativeArmorMeshTypeRead = { status: "gap", reason: armorMeshTypeUnservedReason };

function recordId(itemId: number, bodyPart: number, ordinal: number): string {
  return `interlude:item:${itemId}:body-part:${bodyPart}:armor:${ordinal}`;
}

function armorLookup(itemId: number, bodyPart: number, armorMeshTypeOfOrdinal: ReadonlyMap<number, NativeArmorMeshTypeRead>): NativeCatalogLookup {
  const entries = [...armorMeshTypeOfOrdinal].map(([ordinal, read]) => [recordId(itemId, bodyPart, ordinal), read] as const);
  return { status: "converted", key: `item:${itemId}`, namedGaps: [], record: { itemId, slot: `body-part:${bodyPart}`,
    catalogIds: entries.map(([id]) => id).sort(), armorMeshTypeByCatalogId: Object.fromEntries(entries) } };
}

function servedTodayLookup(itemId: number, bodyPart: number, ordinals: readonly number[]): NativeCatalogLookup {
  return armorLookup(itemId, bodyPart, new Map(ordinals.map(ordinal => [ordinal, unserved])));
}

function censusGapLookup(itemId: number, reason: string): NativeCatalogLookup {
  return { status: "gap", key: `item:${itemId}`, reason, coverageStatus: "gap" };
}

function lookupsOf(lookups: Readonly<Record<number, NativeCatalogLookup>>): (itemId: number) => NativeCatalogLookup {
  return itemId => {
    const lookup = lookups[itemId];
    if (lookup === undefined) throw new Error(`fixture has no lookup for item ${itemId}`);
    return lookup;
  };
}

function slotsOf(equipment: Readonly<Partial<Record<BodyPartEquipmentSlot, number>>>, meshType: ArmorMeshTypeOfProfile,
  lookups: Readonly<Record<number, NativeCatalogLookup>>): readonly ArmorRenderSlotRead[] {
  return resolveArmorRenderSlots(equipment, meshType, lookupsOf(lookups)).slots;
}

const defaultSlot = (slot: number): ArmorRenderSlotRead => ({ status: "default", slot, itemId: null, reason: null } as ArmorRenderSlotRead);
const glovesUndecidedUnderChest = (chestItemId: number): ArmorRenderSlotRead =>
  ({ status: "default", slot: 3, itemId: null, reason: `${elfGloveSwapChestUnresolvedReasonPrefix}${chestItemId}` });

const pinnedItem22MaleFighter = servedPrimary(0, [cell(0, "Fighter.MFighter_m001_u", "MFighter.MFighter_m001_t04_u")]);
const pinnedItem22FemaleFighter = servedPrimary(1, [cell(0, "Fighter.FFighter_m001_u", "FFighter.FFighter_m001_t04_u")]);
const pinnedItem1124MaleFighter = servedPrimary(0, [cell(0, "Fighter.MFighter_m003_b", "MFighter.Boots.MFighter_m003_t40_b")]);

const syntheticOnePieceItemId = 60;
const syntheticAllDressItemId = 6408;
const syntheticOnePiece = armorLookup(syntheticOnePieceItemId, 15, new Map([[0, servedPrimary(0, [
  cell(0, "Fixture.OnePieceUpper", "Fixture.OnePieceUpperTexture"), cell(1, "Fixture.OnePieceLower", "Fixture.OnePieceLowerTexture")])]]));
const syntheticAllDress = armorLookup(syntheticAllDressItemId, 16, new Map([[2, servedPrimary(1, [
  cell(0, "Fixture.AllDressUpper", "Fixture.AllDressUpperTexture"),
  cell(1, "Fixture.AllDressLower", "Fixture.AllDressLowerTexture", "Fixture.AllDressLower_ad00", "Fixture.AllDressLowerAddTexture"),
  cell(2, "Fixture.AllDressGloves", "Fixture.AllDressGlovesTexture"), cell(3, "Fixture.AllDressBoots", "Fixture.AllDressBootsTexture")])]]));

function cellRead(slot: number, itemId: number, catalogId: string, element: number, primaryMesh: string, primaryTexture: string,
  namedGaps: readonly string[] = []): ArmorRenderSlotRead {
  return { status: "cell", slot, itemId, catalogId, element, primaryMesh, primaryTexture, namedGaps } as ArmorRenderSlotRead;
}

describe("armor mesh type of the served profile", () => {
  it("reads k 0 for the served MFighter profile and k 1 for the served FFighter profile", () => {
    expect(readArmorMeshTypeOfProfile({ id: "character-0", sourceEvidence: servedMaleFighterSourceEvidence })).toEqual(maleFighter);
    expect(readArmorMeshTypeOfProfile({ id: "character-1", sourceEvidence: servedFemaleFighterSourceEvidence })).toEqual(femaleFighter);
  });

  it("names a mesh class outside the mesh type table without falling back to k 5", () => {
    const sourceEvidence = { ...servedMaleFighterSourceEvidence,
      actorClassDefaults: { ...servedMaleFighterSourceEvidence.actorClassDefaults, class: "Fixture.UnlistedMeshClass" } };
    expect(readArmorMeshTypeOfProfile({ id: "character-fixture", sourceEvidence }))
      .toEqual({ status: "gap", reason: "armor-mesh-type-class-unmapped:Fixture.UnlistedMeshClass" });
  });

  it("refuses a profile whose animation family mesh type disagrees with its mesh class, or that has no class or mesh type", () => {
    const disagreeing = { ...servedMaleFighterSourceEvidence, animationFamilies: { ...servedMaleFighterSourceEvidence.animationFamilies, meshType: 1 } };
    expect(() => readArmorMeshTypeOfProfile({ id: "character-0", sourceEvidence: disagreeing }))
      .toThrow("Native player profile character-0 mesh class LineageWarrior.MFighter has mesh type 0, but its animationFamilies meshType is 1.");
    expect(() => readArmorMeshTypeOfProfile({ id: "character-0", sourceEvidence: { animationFamilies: { meshType: 0 } } }))
      .toThrow("sourceEvidence.actorClassDefaults has no mesh class");
    expect(() => readArmorMeshTypeOfProfile({ id: "character-0", sourceEvidence: { actorClassDefaults: { class: "LineageWarrior.MFighter" } } }))
      .toThrow("sourceEvidence.animationFamilies has no integer meshType");
  });
});

describe("armor render slots", () => {
  it(`keeps the default with armor-mesh-type-unserved and the absent FFighter column on the item 22 records served in ${integrationCatalogPath} ${integrationCatalogSha256}`, () => {
    const lookups = { 22: servedTodayLookup(22, 10, servedItem22ChestOrdinals) };
    expect(slotsOf({ "body-part:10": 22 }, maleFighter, lookups)).toEqual([defaultSlot(0), defaultSlot(1),
      { status: "default", slot: 2, itemId: 22, reason: armorMeshTypeUnservedReason }, glovesUndecidedUnderChest(22)]);
    expect(slotsOf({ "body-part:10": 22 }, femaleFighter, lookups)[2]).toEqual({ status: "default", slot: 2, itemId: 22, reason: "armor-column-record-absent:22:2" });
  });

  it("draws the A2 pinned item 22 chest cell for MFighter k 0 and FFighter k 1 with empty _add", () => {
    const lookups = { 22: armorLookup(22, 10, new Map([[0, pinnedItem22MaleFighter], [2, pinnedItem22FemaleFighter]])) };
    expect(slotsOf({ "body-part:10": 22 }, maleFighter, lookups)[2])
      .toEqual(cellRead(2, 22, recordId(22, 10, 0), 0, "Fighter.MFighter_m001_u", "MFighter.MFighter_m001_t04_u"));
    expect(slotsOf({ "body-part:10": 22 }, femaleFighter, lookups)[2])
      .toEqual(cellRead(2, 22, recordId(22, 10, 2), 0, "Fighter.FFighter_m001_u", "FFighter.FFighter_m001_t04_u"));
  });

  it("draws the item 1124 MFighter boots cell on slot 0 and confirms it against the survey export Shader MFighter.Boots.MFighter_m003_t40_b", () => {
    const ordinals = new Map(servedItem1124BootsOrdinals.map(ordinal => [ordinal, ordinal === 0 ? pinnedItem1124MaleFighter : unserved]));
    const slots = slotsOf({ "body-part:12": 1124 }, maleFighter, { 1124: armorLookup(1124, 12, ordinals) });
    const boots = cellRead(0, 1124, recordId(1124, 12, 0), 0, "Fighter.MFighter_m003_b", "MFighter.Boots.MFighter_m003_t40_b");
    expect(slots).toEqual([boots, defaultSlot(1), defaultSlot(2), defaultSlot(3)]);
    expect(confirmArmorCellPackage(boots as ArmorRenderSlotCell,
      { sourceObject: "Fighter.MFighter_m003_b", materialZeroObject: "MFighter.Boots.MFighter_m003_t40_b", materialZeroClass: "Shader" }))
      .toEqual(boots);
  });

  it(`keeps the default with mesh-texture-pairing-undecoded on every slot items 60 and 6408 cover, as ${itemCensusPath} names them today`, () => {
    const lookups = { 60: censusGapLookup(60, "mesh-texture-pairing-undecoded:2/2"), 6408: censusGapLookup(6408, "mesh-texture-pairing-undecoded:4/4") };
    expect(slotsOf({ "body-part:15": 60 }, maleFighter, lookups)).toEqual([defaultSlot(0),
      { status: "default", slot: 1, itemId: 60, reason: "mesh-texture-pairing-undecoded:2/2" },
      { status: "default", slot: 2, itemId: 60, reason: "mesh-texture-pairing-undecoded:2/2" }, glovesUndecidedUnderChest(60)]);
    expect(slotsOf({ "body-part:16": 6408 }, femaleFighter, lookups)).toEqual([0, 1, 2, 3].map(slot =>
      ({ status: "default", slot, itemId: 6408, reason: "mesh-texture-pairing-undecoded:4/4" })));
  });

  it("draws synthetic post-contract one-piece cells q 0 and q 1 and all-dress cells q 0 to q 3 with the _add gap on q 1", () => {
    expect(slotsOf({ "body-part:15": syntheticOnePieceItemId }, maleFighter, { 60: syntheticOnePiece })).toEqual([defaultSlot(0),
      cellRead(1, 60, recordId(60, 15, 0), 1, "Fixture.OnePieceLower", "Fixture.OnePieceLowerTexture"),
      cellRead(2, 60, recordId(60, 15, 0), 0, "Fixture.OnePieceUpper", "Fixture.OnePieceUpperTexture"), defaultSlot(3)]);
    const allDressId = recordId(6408, 16, 2);
    expect(slotsOf({ "body-part:16": syntheticAllDressItemId }, femaleFighter, { 6408: syntheticAllDress })).toEqual([
      cellRead(0, 6408, allDressId, 3, "Fixture.AllDressBoots", "Fixture.AllDressBootsTexture"),
      cellRead(1, 6408, allDressId, 1, "Fixture.AllDressLower", "Fixture.AllDressLowerTexture", ["armor-add-mesh-route-unported:6408:1"]),
      cellRead(2, 6408, allDressId, 0, "Fixture.AllDressUpper", "Fixture.AllDressUpperTexture"),
      cellRead(3, 6408, allDressId, 2, "Fixture.AllDressGloves", "Fixture.AllDressGlovesTexture")]);
  });

  it("RW16-3: reads an _add cell with a mesh as a linked skeletal mesh, an _add texture alone as none, and a slot kept by a gap as unresolved", () => {
    const linkedOf = (equipment: Readonly<Partial<Record<BodyPartEquipmentSlot, number>>>, meshType: ArmorMeshTypeOfProfile,
      lookups: Readonly<Record<number, NativeCatalogLookup>>) => resolveArmorRenderSlots(equipment, meshType, lookupsOf(lookups)).linkedSkeletalMesh;
    expect(linkedOf({ "body-part:16": syntheticAllDressItemId }, femaleFighter, { 6408: syntheticAllDress })).toEqual({ status: "linked", itemIds: [6408] });
    const addTextureOnly = armorLookup(34, 11, new Map([[0, servedPrimary(0, [cell(0, "Fighter.MFighter_m002_l", "Fixture.Item34LegsTexture", null,
      "Fixture.Item34AddTexture")])]]));
    expect(linkedOf({ "body-part:11": 34 }, maleFighter, { 34: addTextureOnly })).toEqual({ status: "none" });
    expect(linkedOf({}, maleFighter, {})).toEqual({ status: "none" });
    const unmapped: ArmorMeshTypeOfProfile = { status: "gap", reason: "armor-mesh-type-class-unmapped:Fixture.UnlistedMeshClass" };
    expect(linkedOf({ "body-part:10": 22, "body-part:11": 34 }, unmapped, {}))
      .toEqual({ status: "unresolved", reasons: [`armor item 34 ${unmapped.reason}`, `armor item 22 ${unmapped.reason}`] });
    expect(linkedOf({ "body-part:16": syntheticAllDressItemId, "body-part:11": 34 }, femaleFighter, { 6408: syntheticAllDress, 34: addTextureOnly }))
      .toEqual({ status: "linked", itemIds: [6408] });
  });

  it("hides the default for a None cell inside a served record and keeps it for an absent record or an unserved element", () => {
    const noneCell = armorLookup(22, 10, new Map([[0, servedPrimary(0, [cell(0, null, null)])]]));
    expect(slotsOf({ "body-part:10": 22 }, maleFighter, { 22: noneCell })[2])
      .toEqual({ status: "empty", slot: 2, itemId: 22, catalogId: recordId(22, 10, 0), element: 0, namedGaps: [] });
    expect(slotsOf({ "body-part:10": 22 }, femaleFighter, { 22: noneCell })[2])
      .toEqual({ status: "default", slot: 2, itemId: 22, reason: "armor-column-record-absent:22:2" });
    const singleCellAllDress = armorLookup(6408, 16, new Map([[0, servedPrimary(0, [cell(0, "Fixture.AllDressUpper", "Fixture.AllDressUpperTexture")])]]));
    expect(slotsOf({ "body-part:16": 6408 }, maleFighter, { 6408: singleCellAllDress })[1])
      .toEqual({ status: "default", slot: 1, itemId: 6408, reason: "armor-element-cell-unserved:6408:1" });
  });

  it("skips the stored legs item under a body part 15 chest while the stored gloves and boots draw their own items", () => {
    const legs = armorLookup(34, 11, new Map([[0, servedPrimary(0, [cell(0, "Fighter.MFighter_m002_l", "Fixture.Item34LegsTexture")])]]));
    const gloves = armorLookup(2446, 9, new Map([[0, servedPrimary(0, [cell(0, "Fighter.MFighter_m002_g", "Fixture.Item2446GlovesTexture")])]]));
    const boots = armorLookup(1124, 12, new Map([[0, pinnedItem1124MaleFighter]]));
    const slots = slotsOf({ "body-part:15": 60, "body-part:11": 34, "body-part:9": 2446, "body-part:12": 1124 }, maleFighter,
      { 60: syntheticOnePiece, 34: legs, 2446: gloves, 1124: boots });
    expect(slots.map(read => [read.slot, read.status, read.itemId])).toEqual([[0, "cell", 1124], [1, "cell", 60], [2, "cell", 60], [3, "cell", 2446]]);
    expect(slotsOf({ "body-part:11": 34 }, maleFighter, { 34: legs })[1])
      .toEqual(cellRead(1, 34, recordId(34, 11, 0), 0, "Fighter.MFighter_m002_l", "Fixture.Item34LegsTexture"));
  });

  it("keeps the default with the element gap when the package serves another element's mesh than cell q, and refuses a texture mismatch", () => {
    const singleMeshColumn = armorLookup(22, 10, new Map([[0, servedPrimary(0, [cell(0, "Fixture.ElementZeroMesh", "Fixture.ElementZeroTexture"),
      cell(1, "Fixture.ElementOneMesh", "Fixture.ElementOneTexture")])]]));
    const chest = slotsOf({ "body-part:10": 22 }, maleFighter, { 22: singleMeshColumn })[2] as ArmorRenderSlotCell;
    expect(confirmArmorCellPackage(chest, { sourceObject: "Fixture.ElementOneMesh", materialZeroObject: "Fixture.ElementOneTexture", materialZeroClass: "Texture" }))
      .toEqual({ status: "default", slot: 2, itemId: 22, reason: "armor-element-model-record-unserved:22:0" });
    expect(confirmArmorCellPackage(chest, { sourceObject: "fixture.elementzeromesh", materialZeroObject: "Fixture.Group.ElementZeroTexture", materialZeroClass: "Texture" }))
      .toEqual({ status: "default", slot: 2, itemId: 22, reason: `${armorTextureExportTableUnservedReasonPrefix}22:0` });
    expect(() => confirmArmorCellPackage(chest, { sourceObject: "Fixture.ElementZeroMesh", materialZeroObject: "Fixture.OtherTexture", materialZeroClass: "Texture" }))
      .toThrow(`Native armor item model ${recordId(22, 10, 0)} element 0 material slot 0 is Texture Fixture.OtherTexture, but the served primaryTexture`
        + " Fixture.ElementZeroTexture loads export-table-unserved.");
    expect(() => confirmArmorCellPackage(chest, { sourceObject: "Fixture.ElementZeroMesh", materialZeroObject: null, materialZeroClass: null }))
      .toThrow("material slot 0 is null null");
  });

  it("keeps every equipped slot on its default with the class gap when the profile mesh class is unmapped", () => {
    const unmapped: ArmorMeshTypeOfProfile = { status: "gap", reason: "armor-mesh-type-class-unmapped:Fixture.UnlistedMeshClass" };
    expect(slotsOf({ "body-part:10": 22, "body-part:12": 1124 }, unmapped, {})).toEqual([
      { status: "default", slot: 0, itemId: 1124, reason: unmapped.reason }, defaultSlot(1),
      { status: "default", slot: 2, itemId: 22, reason: unmapped.reason }, glovesUndecidedUnderChest(22)]);
  });

  it("refuses two items in the chest field", () => {
    const lookups = { 22: servedTodayLookup(22, 10, servedItem22ChestOrdinals), 60: syntheticOnePiece, 6408: syntheticAllDress };
    expect(() => slotsOf({ "body-part:10": 22, "body-part:15": 60 }, maleFighter, lookups)).toThrow(armorChestFieldTwoItemsReason);
    expect(() => slotsOf({ "body-part:15": 60, "body-part:16": 6408 }, maleFighter, lookups)).toThrow(armorChestFieldTwoItemsReason);
  });

  it("names head, hair and non-mesh body parts undecoded, leaves the weapon hands to the weapon slots and names the route gaps", () => {
    const resolution = resolveArmorRenderSlots({ "body-part:6": 26, "body-part:17": 1, "body-part:0": 2, "body-part:7": 3, "body-part:12": 0 },
      maleFighter, lookupsOf({}));
    expect(resolution.slots).toEqual([0, 1, 2, 3].map(defaultSlot));
    expect(resolution.gaps).toEqual([
      { status: "gap", bodyPart: 6, itemId: 26, reason: "equipment-slot-meaning-undecoded:6" },
      { status: "gap", bodyPart: 17, itemId: 1, reason: "equipment-slot-meaning-undecoded:17" },
      { status: "gap", bodyPart: 0, itemId: 2, reason: "equipment-slot-meaning-undecoded:0" }]);
    expect(resolution.namedGaps).toEqual([getMeshTypeUserIdsUnwiredGap, getPcMeshNameHardCodedSwapsUnportedGap, ...pawnEquipmentApplyNamedGaps,
      materialFindMostRecentInMemoryUnportedGap]);
    expect(resolution.namedGaps).not.toContain("armor-equip-apply-action-end-queue-unported");
    expect(resolution.namedGaps).not.toContain("user-item-field-writer-unverified");
    expect(resolution.rule).toContain("verified-equipment.md Q6, EQ-1 q4 f84691ad, EQ-2 q6 c9d2fdc5");
  });

  it("cites EQ-3 q4 for the User field writers, the RW15-1 action end queue, the _add list route and the EQ-3 limits in the rule", () => {
    const { rule } = resolveArmorRenderSlots({}, maleFighter, lookupsOf({}));
    expect(rule).toContain("9 gloves +0xbc slot 3, 10 chest, 15 onepiece and 16 alldress +0xc0 slot 2 and the covered slots, 11 legs +0xc4 slot 1,"
      + " 12 feet +0xc8 slot 0");
    expect(rule).toContain("UserInfo writes all four as object IDs and CharInfo as class IDs, NpcInfo, PetInfo and MonRaceInfo write only +0xc0,"
      + " OnPreviewInfo writes class IDs, and this owner resolves player pawns (EQ-3 q4 c6da6140)");
    expect(rule).toContain(`(EQ-3 q4 c6da6140); ${pawnEquipmentApplyQueueRule};`);
    expect(rule).toContain("only the UserInfo writer and the idle OnEquipItem branch run (RW15-1 replays the busy branch)");
    expect(rule).not.toContain("armor-equip-apply-action-end-queue-unported");
    expect(rule).toContain("armor-add-mesh-route-unported:<item>:<q>: SetPawnResource calls SetExMeshesNTexes 0x1062c880");
    expect(rule).toContain("so callers send None first");
    expect(rule).toContain("copying Bip01_Spine into skirt bone 0 (EQ-3 q5 63557abb)");
    expect(rule).toContain(`${getPcMeshNameHardCodedSwapsUnportedGap}: the Elf glove check on a chargrp default chest`);
    expect(rule).toContain("this client runs language type 1 and the language type is not a served input");
    expect(rule).toContain("the 6408 skirt run on the MFighter pawn with a forced female animation");
    expect(rule).toContain(`a chest kept on its default by a gap leaves the swap undecided, so the glove read carries ${elfGloveSwapChestUnresolvedReasonPrefix}<chest item>`);
    expect(rule).not.toContain("hard-coded-swaps-not-run");
  });
});

const eq3SwapCapture = "C:/laragon/l2b-orchestration/rea-in/20261228-armor-eq3 q3 56d1e402 eq3-swap.jsonl 38c46f40";
const eq3ArmorgrpRows = "EQ-3 q3 56d1e402 replay armorgrp.decoded.bin a6ce559c rows";
const eq3UnswappedOutputs = "EQ-3 q3 56d1e402 unswapped getter outputs, equal to the served cell";
const fixtureOnlyGloveColumns = "q3 gives no Elf armorgrp column for 5716 or 2446, so those inputs are fixture names that hold no set marker";

function meshTypeOfMeshClass(meshClass: string): number {
  const meshType = playerMeshTypeOfClass.get(meshClass);
  if (meshType === undefined) throw new Error(`fixture mesh class ${meshClass} is unmapped`);
  return meshType;
}

const maleElfMeshType = meshTypeOfMeshClass("LineageWarrior.MElf");
const femaleElfMeshType = meshTypeOfMeshClass("LineageWarrior.FElf");
const maleElf: ArmorMeshTypeOfProfile = { status: "resolved", meshType: maleElfMeshType };
const femaleElf: ArmorMeshTypeOfProfile = { status: "resolved", meshType: femaleElfMeshType };

type ElfArmorColumn = readonly (readonly [string, string])[];

interface ElfArmorColumns {
  readonly maleElf: ElfArmorColumn | null;
  readonly femaleElf: ElfArmorColumn | null;
}

function elfArmorLookup(itemId: number, bodyPart: number, columns: ElfArmorColumns): NativeCatalogLookup {
  const reads = new Map<number, NativeArmorMeshTypeRead>();
  for (const [meshType, column] of [[maleElfMeshType, columns.maleElf], [femaleElfMeshType, columns.femaleElf]] as const) {
    if (column !== null) reads.set(2 * meshType, servedPrimary(meshType, column.map(([mesh, texture], element) => cell(element, mesh, texture))));
  }
  return armorLookup(itemId, bodyPart, reads);
}

const elfOnePieceBodyPart = 15;
const elfGlovesBodyPart = 9;

const elfArmorLookupSources: Readonly<Record<number, string>> = {
  438: `${eq3ArmorgrpRows} 438 mesh types 6 and 7`,
  2451: `${eq3ArmorgrpRows} 2451 mesh type 6, ${eq3UnswappedOutputs} for mesh type 7`,
  2450: `${eq3ArmorgrpRows} 2450 mesh type 6`,
  7857: `${eq3ArmorgrpRows} 7857 mesh type 6, ${eq3UnswappedOutputs} for mesh type 7 element 0`,
  7868: `${eq3ArmorgrpRows} 7868 mesh type 6, ${eq3UnswappedOutputs} for mesh type 7`,
  5716: fixtureOnlyGloveColumns,
  2446: fixtureOnlyGloveColumns,
};

const elfArmorLookups: Readonly<Record<number, NativeCatalogLookup>> = {
  438: elfArmorLookup(438, elfOnePieceBodyPart, { maleElf: [["Elf.MElf_m009_u", "MElf.MElf_m009_t44_u"], ["Elf.MElf_m006_l", "MElf.MElf_m006_t44_l"]],
    femaleElf: [["Elf.FElf_m006_u", "FElf.FElf_m006_t44_u"], ["Elf.FElf_m006_l", "FElf.FElf_m006_t44_l"]] }),
  2451: elfArmorLookup(2451, elfGlovesBodyPart, { maleElf: [["Elf.MElf_m009_g", "MElf.MElf_m009_t44_g"]], femaleElf: [["Elf.FElf_m006_g", "FElf.FElf_m006_t44_g"]] }),
  2450: elfArmorLookup(2450, elfGlovesBodyPart, { maleElf: [["Elf.MElf_m009_g", "MElf.MElf_m009_t51_g"]], femaleElf: null }),
  7857: elfArmorLookup(7857, elfOnePieceBodyPart, { maleElf: [["Elf.MElf_m009_u", "MElf.MElf_m009_t1003_u"], ["Elf.MElf_m005_l", "MElf.MElf_m005_t1003_l"]],
    femaleElf: [["Elf.FElf_m006_u", "FElf.FElf_m006_t1003_u"]] }),
  7868: elfArmorLookup(7868, elfGlovesBodyPart, { maleElf: [["Elf.MElf_m009_g", "MElf.MElf_m009_t1006_g"]], femaleElf: [["Elf.FElf_m006_g", "FElf.FElf_m006_t1006_g"]] }),
  5716: elfArmorLookup(5716, elfGlovesBodyPart, { maleElf: null, femaleElf: [["Fixture.Item5716FemaleElfGlovesMesh", "Fixture.Item5716FemaleElfGlovesTexture"]] }),
  2446: elfArmorLookup(2446, elfGlovesBodyPart, { maleElf: [["Fixture.Item2446MaleElfGlovesMesh", "Fixture.Item2446MaleElfGlovesTexture"]],
    femaleElf: [["Fixture.Item2446FemaleElfGlovesMesh", "Fixture.Item2446FemaleElfGlovesTexture"]] }),
};

interface ElfGloveSwapCase {
  readonly label: string;
  readonly meshType: ArmorMeshTypeOfProfile;
  readonly chest: number | null;
  readonly gloves: number | null;
  readonly chestSlot: readonly [string, string] | null;
  readonly gloveSlot: readonly [string, string];
  readonly swapped: boolean;
}

const elfGloveSwapCases: readonly ElfGloveSwapCase[] = [
  { label: "MElf_m009 chest 438, matching gloves 2451", meshType: maleElf, chest: 438, gloves: 2451,
    chestSlot: ["Elf.MElf_m009_u", "MElf.MElf_m009_t44_u"], gloveSlot: ["Elf.MElf_m009_g", "MElf.MElf_m009_t44_g"], swapped: false },
  { label: "MElf_m009 chest 438, other set gloves 2450", meshType: maleElf, chest: 438, gloves: 2450,
    chestSlot: ["Elf.MElf_m009_u", "MElf.MElf_m009_t44_u"], gloveSlot: ["Elf.MElf_m000_g", "MElf.MElf_m000_t1000_g"], swapped: true },
  { label: "MElf_m009 chest 438, no gloves", meshType: maleElf, chest: 438, gloves: null,
    chestSlot: ["Elf.MElf_m009_u", "MElf.MElf_m009_t44_u"], gloveSlot: ["Elf.MElf_m000_g", "MElf.MElf_m000_t1000_g"], swapped: true },
  { label: "MElf_m009 chest 438, different glove mesh 2446", meshType: maleElf, chest: 438, gloves: 2446,
    chestSlot: ["Elf.MElf_m009_u", "MElf.MElf_m009_t44_u"], gloveSlot: ["Elf.MElf_m000_g", "MElf.MElf_m000_t1000_g"], swapped: true },
  { label: "MElf_m009 control: gloves 2451, default chest", meshType: maleElf, chest: null, gloves: 2451,
    chestSlot: null, gloveSlot: ["Elf.MElf_m009_g", "MElf.MElf_m009_t44_g"], swapped: false },
  { label: "MElf_m009 chest 7857 t1003, gloves 7868 t1006", meshType: maleElf, chest: 7857, gloves: 7868,
    chestSlot: ["Elf.MElf_m009_u", "MElf.MElf_m009_t1003_u"], gloveSlot: ["Elf.MElf_m009_g", "MElf.MElf_m009_t1006_g"], swapped: false },
  { label: "FElf_m006 chest 438, matching gloves 2451", meshType: femaleElf, chest: 438, gloves: 2451,
    chestSlot: ["Elf.FElf_m006_u", "FElf.FElf_m006_t44_u"], gloveSlot: ["Elf.FElf_m006_g", "FElf.FElf_m006_t44_g"], swapped: false },
  { label: "FElf_m006 chest 438, other set gloves 5716", meshType: femaleElf, chest: 438, gloves: 5716,
    chestSlot: ["Elf.FElf_m006_u", "FElf.FElf_m006_t44_u"], gloveSlot: ["Elf.FElf_m000_g", "FElf.FElf_m000_t1000_g"], swapped: true },
  { label: "FElf_m006 chest 438, no gloves", meshType: femaleElf, chest: 438, gloves: null,
    chestSlot: ["Elf.FElf_m006_u", "FElf.FElf_m006_t44_u"], gloveSlot: ["Elf.FElf_m000_g", "FElf.FElf_m000_t1000_g"], swapped: true },
  { label: "FElf_m006 chest 438, different glove mesh 2446", meshType: femaleElf, chest: 438, gloves: 2446,
    chestSlot: ["Elf.FElf_m006_u", "FElf.FElf_m006_t44_u"], gloveSlot: ["Elf.FElf_m000_g", "FElf.FElf_m000_t1000_g"], swapped: true },
  { label: "FElf_m006 control: gloves 2451, default chest", meshType: femaleElf, chest: null, gloves: 2451,
    chestSlot: null, gloveSlot: ["Elf.FElf_m006_g", "FElf.FElf_m006_t44_g"], swapped: false },
  { label: "FElf_m006 chest 7857 t1003, gloves 7868 t1006", meshType: femaleElf, chest: 7857, gloves: 7868,
    chestSlot: ["Elf.FElf_m006_u", "FElf.FElf_m006_t1003_u"], gloveSlot: ["Elf.FElf_m006_g", "FElf.FElf_m006_t1006_g"], swapped: false },
];

function elfEquipment(chest: number | null, gloves: number | null): Readonly<Partial<Record<BodyPartEquipmentSlot, number>>> {
  return { ...(chest === null ? {} : { [`body-part:${elfOnePieceBodyPart}`]: chest }), ...(gloves === null ? {} : { [`body-part:${elfGlovesBodyPart}`]: gloves }) };
}

function meshAndTextureOf(read: ArmorRenderSlotRead | undefined): readonly [string, string | null] | null {
  return read !== undefined && (read.status === "cell" || read.status === "hard-coded-swap") ? [read.primaryMesh, read.primaryTexture] : null;
}

describe("GetPcMeshName Elf glove swap", () => {
  it("names the source of every Elf armor fixture column", () => {
    expect(Object.keys(elfArmorLookupSources).sort()).toEqual(Object.keys(elfArmorLookups).sort());
  });

  it("swaps 2450 under chest 438 on the two set characters after MElf_m009_t, t51 against t44", () => {
    expect(slotsOf(elfEquipment(438, 2450), maleElf, elfArmorLookups)[3])
      .toEqual({ status: "hard-coded-swap", slot: 3, itemId: 2450, primaryMesh: "Elf.MElf_m000_g", primaryTexture: "MElf.MElf_m000_t1000_g" });
  });

  it.each(elfGloveSwapCases)(`replays the live getter case $label from ${eq3SwapCapture}`, swapCase => {
    const slots = slotsOf(elfEquipment(swapCase.chest, swapCase.gloves), swapCase.meshType, elfArmorLookups);
    expect(meshAndTextureOf(slots[2])).toEqual(swapCase.chestSlot);
    expect(meshAndTextureOf(slots[3])).toEqual(swapCase.gloveSlot);
    expect(slots[3]).toMatchObject({ slot: 3, itemId: swapCase.gloves, status: swapCase.swapped ? "hard-coded-swap" : "cell" });
  });

  it("swaps gloves of the same mesh whose two set characters after the marker differ from the chest's, and None gloves", () => {
    const otherSetGloves = slotsOf(elfEquipment(438, 7868), maleElf, elfArmorLookups)[3];
    expect(otherSetGloves).toEqual({ status: "hard-coded-swap", slot: 3, itemId: 7868, primaryMesh: "Elf.MElf_m000_g", primaryTexture: "MElf.MElf_m000_t1000_g" });
    const noneGloves = { ...elfArmorLookups, 2451: armorLookup(2451, 9, new Map([[2 * maleElfMeshType, servedPrimary(maleElfMeshType, [cell(0, null, null)])]])) };
    expect(slotsOf(elfEquipment(438, 2451), maleElf, noneGloves)[3]).toMatchObject({ status: "hard-coded-swap", itemId: 2451, primaryMesh: "Elf.MElf_m000_g" });
  });

  it("keeps a glove item held on its default by a gap, and leaves other chests and other races untouched", () => {
    const unservedGloves = { ...elfArmorLookups, 2451: servedTodayLookup(2451, 9, [2 * maleElfMeshType, 2 * femaleElfMeshType]) };
    expect(slotsOf(elfEquipment(438, 2451), maleElf, unservedGloves)[3])
      .toEqual({ status: "default", slot: 3, itemId: 2451, reason: armorMeshTypeUnservedReason });
    const fighterChest = { 22: armorLookup(22, 10, new Map([[0, pinnedItem22MaleFighter]])) };
    expect(slotsOf({ "body-part:10": 22 }, maleFighter, fighterChest)[3]).toEqual(defaultSlot(3));
  });

  it("keeps the swap undecided with a named gap when the chest is held on its default by a gap", () => {
    const unservedChest = { ...elfArmorLookups, 438: servedTodayLookup(438, elfOnePieceBodyPart, [2 * maleElfMeshType, 2 * femaleElfMeshType]) };
    const undecided = `${elfGloveSwapChestUnresolvedReasonPrefix}438`;
    const servedGloves = slotsOf(elfEquipment(438, 2450), maleElf, unservedChest);
    expect(servedGloves[2]).toEqual({ status: "default", slot: 2, itemId: 438, reason: armorMeshTypeUnservedReason });
    expect(servedGloves[3]).toEqual({ status: "cell", slot: 3, itemId: 2450, catalogId: recordId(2450, elfGlovesBodyPart, 2 * maleElfMeshType), element: 0,
      primaryMesh: "Elf.MElf_m009_g", primaryTexture: "MElf.MElf_m009_t51_g", namedGaps: [undecided] });
    expect(slotsOf(elfEquipment(438, null), maleElf, unservedChest)[3]).toEqual(glovesUndecidedUnderChest(438));
    const censusGapChest = { ...elfArmorLookups, 438: censusGapLookup(438, "mesh-texture-pairing-undecoded:2/2") };
    expect(slotsOf(elfEquipment(438, 2451), maleElf, censusGapChest)[3]).toMatchObject({ status: "cell", itemId: 2451, namedGaps: [undecided] });
  });
});
