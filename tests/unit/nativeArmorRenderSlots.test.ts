import { describe, expect, it } from "vitest";
import { armorMeshTypeUnservedReason, type NativeArmorMeshTypeCell, type NativeArmorMeshTypeRead } from "../../src/assets/native/nativeArmorMeshType";
import { armorChestFieldTwoItemsReason, confirmArmorCellPackage, getMeshTypeUserIdsUnwiredGap, getPcMeshNameHardCodedSwapsNotRunGap,
  readArmorMeshTypeOfProfile, resolveArmorRenderSlots, type ArmorMeshTypeOfProfile, type ArmorRenderSlotCell, type ArmorRenderSlotRead,
} from "../../src/assets/native/nativeArmorRenderSlots";
import type { NativeCatalogLookup } from "../../src/assets/native/nativeCatalogIndex";
import { userItemFieldWriterUnverifiedGap } from "../../src/assets/native/nativeEquipmentGapNames";
import type { EquipmentSlot } from "../../src/world/worldTypes";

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
  return { status: "converted", key: `item:${itemId}`, namedGaps: [], record: { itemId, slot: `body-part:${bodyPart}`, playerProfileIds: [],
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

function slotsOf(equipment: Readonly<Partial<Record<EquipmentSlot, number>>>, meshType: ArmorMeshTypeOfProfile,
  lookups: Readonly<Record<number, NativeCatalogLookup>>): readonly ArmorRenderSlotRead[] {
  return resolveArmorRenderSlots(equipment, meshType, lookupsOf(lookups)).slots;
}

const defaultSlot = (slot: number): ArmorRenderSlotRead => ({ status: "default", slot, itemId: null, reason: null } as ArmorRenderSlotRead);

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
      { status: "default", slot: 2, itemId: 22, reason: armorMeshTypeUnservedReason }, defaultSlot(3)]);
    expect(slotsOf({ "body-part:10": 22 }, femaleFighter, lookups)[2]).toEqual({ status: "default", slot: 2, itemId: 22, reason: "armor-column-record-absent:22:2" });
  });

  it("draws the A2 pinned item 22 chest cell for MFighter k 0 and FFighter k 1 with empty _add", () => {
    const lookups = { 22: armorLookup(22, 10, new Map([[0, pinnedItem22MaleFighter], [2, pinnedItem22FemaleFighter]])) };
    expect(slotsOf({ "body-part:10": 22 }, maleFighter, lookups)[2])
      .toEqual(cellRead(2, 22, recordId(22, 10, 0), 0, "Fighter.MFighter_m001_u", "MFighter.MFighter_m001_t04_u"));
    expect(slotsOf({ "body-part:10": 22 }, femaleFighter, lookups)[2])
      .toEqual(cellRead(2, 22, recordId(22, 10, 2), 0, "Fighter.FFighter_m001_u", "FFighter.FFighter_m001_t04_u"));
  });

  it("draws the item 1124 MFighter boots cell on slot 0 and confirms it against the served package 30fe8afb", () => {
    const ordinals = new Map(servedItem1124BootsOrdinals.map(ordinal => [ordinal, ordinal === 0 ? pinnedItem1124MaleFighter : unserved]));
    const slots = slotsOf({ "body-part:12": 1124 }, maleFighter, { 1124: armorLookup(1124, 12, ordinals) });
    const boots = cellRead(0, 1124, recordId(1124, 12, 0), 0, "Fighter.MFighter_m003_b", "MFighter.Boots.MFighter_m003_t40_b");
    expect(slots).toEqual([boots, defaultSlot(1), defaultSlot(2), defaultSlot(3)]);
    expect(confirmArmorCellPackage(boots as ArmorRenderSlotCell,
      { sourceObject: "Fighter.MFighter_m003_b", materialZeroObject: "MFighter.Boots.MFighter_m003_t40_b" })).toEqual(boots);
  });

  it("keeps the default when the served item 22 package a05c107f names material 0 in a group that the armorgrp texture omits", () => {
    const chest = slotsOf({ "body-part:10": 22 }, maleFighter, { 22: armorLookup(22, 10, new Map([[0, pinnedItem22MaleFighter]])) })[2] as ArmorRenderSlotCell;
    expect(confirmArmorCellPackage(chest, { sourceObject: "Fighter.MFighter_m001_u", materialZeroObject: "MFighter.UpBody.MFighter_m001_t04_u" }))
      .toEqual({ status: "default", slot: 2, itemId: 22, reason: "armor-texture-group-resolution-unverified:22:0" });
  });

  it("refuses a material 0 group that differs from the armorgrp texture group, and a group the package omits", () => {
    const groupedTexture = armorLookup(22, 10, new Map([[0, servedPrimary(0, [cell(0, "Fighter.MFighter_m001_u", "MFighter.UpBody.MFighter_m001_t04_u")])]]));
    const chest = slotsOf({ "body-part:10": 22 }, maleFighter, { 22: groupedTexture })[2] as ArmorRenderSlotCell;
    expect(() => confirmArmorCellPackage(chest, { sourceObject: "Fighter.MFighter_m001_u", materialZeroObject: "MFighter.Boots.MFighter_m001_t04_u" }))
      .toThrow("material slot 0 is MFighter.Boots.MFighter_m001_t04_u, but the served primaryTexture is MFighter.UpBody.MFighter_m001_t04_u.");
    expect(() => confirmArmorCellPackage(chest, { sourceObject: "Fighter.MFighter_m001_u", materialZeroObject: "MFighter.MFighter_m001_t04_u" }))
      .toThrow("material slot 0 is MFighter.MFighter_m001_t04_u, but the served primaryTexture is MFighter.UpBody.MFighter_m001_t04_u.");
  });

  it(`keeps the default with mesh-texture-pairing-undecoded on every slot items 60 and 6408 cover, as ${itemCensusPath} names them today`, () => {
    const lookups = { 60: censusGapLookup(60, "mesh-texture-pairing-undecoded:2/2"), 6408: censusGapLookup(6408, "mesh-texture-pairing-undecoded:4/4") };
    expect(slotsOf({ "body-part:15": 60 }, maleFighter, lookups)).toEqual([defaultSlot(0),
      { status: "default", slot: 1, itemId: 60, reason: "mesh-texture-pairing-undecoded:2/2" },
      { status: "default", slot: 2, itemId: 60, reason: "mesh-texture-pairing-undecoded:2/2" }, defaultSlot(3)]);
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
    expect(confirmArmorCellPackage(chest, { sourceObject: "Fixture.ElementOneMesh", materialZeroObject: "Fixture.ElementOneTexture" }))
      .toEqual({ status: "default", slot: 2, itemId: 22, reason: "armor-element-model-record-unserved:22:0" });
    expect(confirmArmorCellPackage(chest, { sourceObject: "fixture.elementzeromesh", materialZeroObject: "Fixture.ElementZeroTexture" })).toEqual(chest);
    expect(() => confirmArmorCellPackage(chest, { sourceObject: "Fixture.ElementZeroMesh", materialZeroObject: "Fixture.OtherTexture" }))
      .toThrow(`Native armor item model ${recordId(22, 10, 0)} element 0 material slot 0 is Fixture.OtherTexture, but the served primaryTexture is Fixture.ElementZeroTexture.`);
    expect(() => confirmArmorCellPackage(chest, { sourceObject: "Fixture.ElementZeroMesh", materialZeroObject: null })).toThrow("material slot 0 is null");
  });

  it("keeps every equipped slot on its default with the class gap when the profile mesh class is unmapped", () => {
    const unmapped: ArmorMeshTypeOfProfile = { status: "gap", reason: "armor-mesh-type-class-unmapped:Fixture.UnlistedMeshClass" };
    expect(slotsOf({ "body-part:10": 22, "body-part:12": 1124 }, unmapped, {})).toEqual([
      { status: "default", slot: 0, itemId: 1124, reason: unmapped.reason }, defaultSlot(1),
      { status: "default", slot: 2, itemId: 22, reason: unmapped.reason }, defaultSlot(3)]);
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
    expect(resolution.namedGaps).toEqual([userItemFieldWriterUnverifiedGap, getMeshTypeUserIdsUnwiredGap, getPcMeshNameHardCodedSwapsNotRunGap]);
    expect(resolution.rule).toContain("verified-equipment.md Q6, EQ-1 q4 f84691ad, EQ-2 q6 c9d2fdc5");
  });
});
