import { describe, expect, it } from "vitest";
import { armorRenderSlotRule, armorTextureExportTableUnservedReasonPrefix, armorTextureNameAbsentInPackageReasonPrefix, confirmArmorCellPackage,
  readArmorCellPackageIdentity, type ArmorCellPackageIdentity, type ArmorRenderSlotCell } from "../../src/assets/native/nativeArmorRenderSlots";
import { loadMaterialOfName, materialFindMostRecentInMemoryUnportedGap } from "../../src/assets/native/nativeMaterialLoadOfName";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";

const eq4Delivery = "C:/laragon/l2b-orchestration/rea-in/20261228-armor-eq4 q1.json b34cbc7b, manifest 4a67901a";
const fixtureMeshOfEq4Name = "EQ-4 names the texture only, so the mesh is a fixture name";

function chestCell(itemId: number, primaryMesh: string, primaryTexture: string | null): ArmorRenderSlotCell {
  return { status: "cell", slot: 2, itemId, catalogId: `interlude:item:${itemId}:body-part:10:armor:0`, element: 0, primaryMesh, primaryTexture, namedGaps: [] };
}

function servedIdentity(sourceObject: string, materialZeroObject: string | null, materialZeroClass: string | null): ArmorCellPackageIdentity {
  return { sourceObject, materialZeroObject, materialZeroClass };
}

function servedPackage(id: string, sourceObject: string, provenance: unknown): AssetPackage {
  const files = new Map([["provenance.json", new TextEncoder().encode(JSON.stringify(provenance))]]);
  return { manifest: { id, source: { object: sourceObject } } as AssetPackage["manifest"], files };
}

function servedSlotZeroPackage(id: string, sourceObject: string, slotZero: Record<string, unknown>): AssetPackage {
  return servedPackage(id, sourceObject, { metadata: { materialSlots: [slotZero] } });
}

const servedA05c107fSlotZeroFields = "public/l2/a05c107f0b791d6abfe47b3ef16cf48eb7332ad869cc843b010518f4db8d8183/asset.l2asset provenance.json"
  + " metadata.materialSlots[0]";
const servedA05c107fItem22Package = servedSlotZeroPackage("interlude:Fighter.MFighter_m001_u", "Fighter.MFighter_m001_u", {
  binding: "native-table-selection", slot: 0, sourceMaterial: "Shader'UpBody.MFighter_m001_t01_u'", sourceReference: "MFighter.MFighter_m001_t04_u",
  texture: "MFighter.UpBody.MFighter_m001_t04_u", nativeMaterialGraph: [] });
const served30fe8afbSlotZeroFields = "public/l2/30fe8afb1efae285b95ce37d8b5ba79ff4f10c0df712bdaa8885126c53508d23/asset.l2asset provenance.json"
  + " metadata.materialSlots[0]";
const served30fe8afbItem1124Package = servedSlotZeroPackage("interlude:Fighter.MFighter_m003_b", "Fighter.MFighter_m003_b", {
  binding: "native-table-selection", slot: 0, sourceMaterial: "Shader'Boots.MFighter_m003_t40_b'", sourceReference: "MFighter.MFighter_m003_t40_b",
  texture: "MFighter.Boots.MFighter_m003_t40_b_sp", nativeMaterialGraph: [{ object: "MFighter.Boots.MFighter_m003_t40_b", class: "Shader" }] });

const item22Chest = chestCell(22, "Fighter.MFighter_m001_u", "MFighter.MFighter_m001_t04_u");

describe(`armor texture name load from ${eq4Delivery}`, () => {
  it(`reads the material slot 0 class and object of ${servedA05c107fSlotZeroFields} and ${served30fe8afbSlotZeroFields}`, () => {
    expect(readArmorCellPackageIdentity(servedA05c107fItem22Package))
      .toEqual(servedIdentity("Fighter.MFighter_m001_u", "MFighter.UpBody.MFighter_m001_t04_u", "Texture"));
    expect(readArmorCellPackageIdentity(served30fe8afbItem1124Package))
      .toEqual(servedIdentity("Fighter.MFighter_m003_b", "MFighter.Boots.MFighter_m003_t40_b", "Shader"));
    expect(armorRenderSlotRule).toContain("MaterialLoader.material_texture_of_export in scripts/native_assets_lib/material_loader.py returns an empty graph only for the Texture class");
  });

  it("reads an unsupported adapter slot by its adapter class, no material slot 0 as none, and refuses a slot without a class or a slot list", () => {
    const glowModifierPackage = servedSlotZeroPackage("interlude:Fixture.GlowWeapon", "Fixture.GlowWeapon", { binding: "native-table-selection",
      unsupportedMaterialAdapter: { class: "GlowModifier", object: "LineageWeaponsTex.doom_hammer.doom_hammer_t01_wp" } });
    expect(readArmorCellPackageIdentity(glowModifierPackage))
      .toEqual(servedIdentity("Fixture.GlowWeapon", "LineageWeaponsTex.doom_hammer.doom_hammer_t01_wp", "GlowModifier"));
    expect(readArmorCellPackageIdentity(servedPackage("interlude:Fixture.Untextured", "Fixture.Untextured", { metadata: { materialSlots: [] } })))
      .toEqual(servedIdentity("Fixture.Untextured", null, null));
    expect(() => readArmorCellPackageIdentity(servedSlotZeroPackage("interlude:Fixture.Classless", "Fixture.Classless", { texture: "Fixture.Group.Texture" })))
      .toThrow("Native actor interlude:Fixture.Classless material slot 0 Fixture.Group.Texture serves no material class.");
    expect(() => readArmorCellPackageIdentity(servedPackage("interlude:Fixture.Slotless", "Fixture.Slotless", { metadata: {} })))
      .toThrow("Native actor interlude:Fixture.Slotless serves no provenance material slot list.");
  });

  it("confirms the item 22 chest as export 339 in MFighter.utx with the class and object read from the served a05c107f slot 0", () => {
    expect(loadMaterialOfName("MFighter.MFighter_m001_t04_u"))
      .toEqual({ status: "survey-single-export", materialExport: { object: "MFighter.UpBody.MFighter_m001_t04_u", exportIndex: 339, materialClass: "Texture" } });
    expect(confirmArmorCellPackage(item22Chest, readArmorCellPackageIdentity(servedA05c107fItem22Package))).toEqual(item22Chest);
  });

  it("refuses an item 22 material slot 0 in another group or of another class than export 339", () => {
    expect(() => confirmArmorCellPackage(item22Chest, servedIdentity("Fighter.MFighter_m001_u", "MFighter.Boots.MFighter_m001_t04_u", "Texture")))
      .toThrow("material slot 0 is Texture MFighter.Boots.MFighter_m001_t04_u, but the served primaryTexture MFighter.MFighter_m001_t04_u loads Texture"
        + " MFighter.UpBody.MFighter_m001_t04_u export 339 (survey-single-export).");
    expect(() => confirmArmorCellPackage(item22Chest, servedIdentity("Fighter.MFighter_m001_u", "MFighter.UpBody.MFighter_m001_t04_u", "Shader")))
      .toThrow("material slot 0 is Shader MFighter.UpBody.MFighter_m001_t04_u");
  });

  it("draws the item 1124 boots cell as survey export 495 with the Shader read from the served 30fe8afb slot 0, and refuses another class or group", () => {
    const item1124Boots = { ...chestCell(1124, "Fighter.MFighter_m003_b", "MFighter.MFighter_m003_t40_b"), slot: 0 as const,
      catalogId: "interlude:item:1124:body-part:12:armor:0" };
    expect(confirmArmorCellPackage(item1124Boots, readArmorCellPackageIdentity(served30fe8afbItem1124Package))).toEqual(item1124Boots);
    expect(() => confirmArmorCellPackage(item1124Boots, servedIdentity("Fighter.MFighter_m003_b", "MFighter.Boots.MFighter_m003_t40_b", "Texture")))
      .toThrow("material slot 0 is Texture MFighter.Boots.MFighter_m003_t40_b, but the served primaryTexture MFighter.MFighter_m003_t40_b loads Shader"
        + " MFighter.Boots.MFighter_m003_t40_b export 495 (survey-single-export).");
    expect(() => confirmArmorCellPackage(item1124Boots, servedIdentity("Fighter.MFighter_m003_b", "MFighter.Gloves.MFighter_m003_t40_b", "Shader")))
      .toThrow("loads Shader MFighter.Boots.MFighter_m003_t40_b export 495 (survey-single-export).");
  });

  it.each([
    { itemId: 7857, name: "MShaman.MShaman_m002_t1003_l", object: "MShaman.LowBody.MShaman_m002_t1003_l", exportIndex: 63, materialClass: "Texture", otherClass: "FinalBlend" },
    { itemId: 7864, name: "FShaman.FShaman_m006_t1005_l", object: "FShaman.LowBody.FShaman_m006_t1005_l", exportIndex: 477, materialClass: "Shader", otherClass: "Texture" },
    { itemId: 80, name: "LineageWeaponsTex.tallum_blade_t00_wp", object: "LineageWeaponsTex.tallum_blade.tallum_blade_t00_wp", exportIndex: 821, materialClass: "Shader",
      otherClass: "Texture" },
    { itemId: 7895, name: "LineageWeaponsTex.dragon_flame_head_t00_wp", object: "LineageWeaponsTex.dragon_flame_head.dragon_flame_head_t00_wp", exportIndex: 70,
      materialClass: "Texture", otherClass: "FinalBlend" },
  ])("loads the lowest export index $exportIndex $materialClass of the same-group duplicate $name and refuses the $otherClass", duplicate => {
    expect(loadMaterialOfName(duplicate.name))
      .toEqual({ status: "loaded", materialExport: { object: duplicate.object, exportIndex: duplicate.exportIndex, materialClass: duplicate.materialClass } });
    const duplicateCell = chestCell(duplicate.itemId, "Fixture.DuplicateTextureMesh", duplicate.name);
    expect(confirmArmorCellPackage(duplicateCell, servedIdentity("Fixture.DuplicateTextureMesh", duplicate.object, duplicate.materialClass))).toEqual(duplicateCell);
    expect(() => confirmArmorCellPackage(duplicateCell, servedIdentity("Fixture.DuplicateTextureMesh", duplicate.object, duplicate.otherClass)))
      .toThrow(`loads ${duplicate.materialClass} ${duplicate.object} export ${duplicate.exportIndex} (loaded).`);
  });

  it("loads a weapon texture name that exists only as a GlowModifier, with the name compared without case", () => {
    expect(loadMaterialOfName("LineageWeaponsTex.doom_hammer_t01_wp")).toEqual({ status: "survey-single-export",
      materialExport: { object: "LineageWeaponsTex.doom_hammer.doom_hammer_t01_wp", exportIndex: 1115, materialClass: "GlowModifier" } });
    expect(loadMaterialOfName("LineageWeaponsTex.knife_t01_wp")).toEqual({ status: "survey-single-export",
      materialExport: { object: "LineageWeaponsTex.Knife.Knife_t01_wp", exportIndex: 1116, materialClass: "GlowModifier" } });
  });

  it.each([
    { itemId: 5319, name: "MShaman.MShaman_m007_t83_b" }, { itemId: 7867, name: "MMagic.MMagic_m006_t1006_l" },
    { itemId: 7877, name: "MMagic.MMagic_m006_t1006_l" }, { itemId: 8210, name: "LineageWeaponsTex.Mon_monk_warrior_shield_t01_sh" },
    { itemId: 9208, name: "icon.accessary_mask_of_chaotic_i00" }, { itemId: 8837, name: "icon.time_weapon_two_handed_sword_i00" },
    { itemId: 8848, name: "icon.time_weapon_dual_sword_i00" },
  ])(`names $name of item $itemId absent in its package, where the load returns null (${fixtureMeshOfEq4Name})`, absent => {
    expect(loadMaterialOfName(absent.name)).toEqual({ status: "absent" });
    const absentCell = chestCell(absent.itemId, "Fixture.AbsentTextureMesh", absent.name);
    expect(confirmArmorCellPackage(absentCell, servedIdentity("Fixture.AbsentTextureMesh", null, null)))
      .toEqual({ status: "default", slot: 2, itemId: absent.itemId, reason: `${armorTextureNameAbsentInPackageReasonPrefix}${absent.itemId}:0` });
    expect(() => confirmArmorCellPackage(absentCell, servedIdentity("Fixture.AbsentTextureMesh", absent.name, "Texture"))).toThrow("loads absent.");
  });

  it("compares names without case and ignores a group in the name, as the load does", () => {
    expect(loadMaterialOfName("MFIGHTER.mfighter_M001_T06_U"))
      .toEqual({ status: "survey-single-export", materialExport: { object: "MFighter.UpBody.MFighter_m001_t06_u", exportIndex: 562, materialClass: "Texture" } });
    expect(confirmArmorCellPackage(item22Chest, servedIdentity("fighter.mfighter_m001_u", "mfighter.upbody.mfighter_m001_t04_u", "Texture"))).toEqual(item22Chest);
    expect(loadMaterialOfName("Icon.upbody_i.armor_hard_leather_shirt_i00"))
      .toEqual({ status: "loaded", materialExport: { object: "Icon.lowbody_i.armor_hard_leather_shirt_i00", exportIndex: 1080, materialClass: "Texture" } });
    expect(loadMaterialOfName("LineageEffectsTextures.Fire.fx_m_t2001"))
      .toEqual({ status: "loaded", materialExport: { object: "LineageEffectsTextures.Etc.fx_m_t2001", exportIndex: 324, materialClass: "Texture" } });
    expect(loadMaterialOfName("FFighter.LowBody.FFighter_m001_t04_u"))
      .toEqual({ status: "survey-single-export", materialExport: { object: "FFighter.UpBody.FFighter_m001_t04_u", exportIndex: 500, materialClass: "Texture" } });
  });

  it("keeps a name neither surveyed nor loaded by EQ-4 on its default with the export table gap, and refuses another package or object name", () => {
    const unloadedCell = chestCell(22, "Fixture.UnloadedTextureMesh", "Fixture.UnloadedTexture");
    expect(loadMaterialOfName("Fixture.UnloadedTexture")).toEqual({ status: "export-table-unserved" });
    expect(confirmArmorCellPackage(unloadedCell, servedIdentity("Fixture.UnloadedTextureMesh", "Fixture.SomeGroup.UnloadedTexture", "FinalBlend")))
      .toEqual({ status: "default", slot: 2, itemId: 22, reason: `${armorTextureExportTableUnservedReasonPrefix}22:0` });
    expect(() => confirmArmorCellPackage(unloadedCell, servedIdentity("Fixture.UnloadedTextureMesh", "OtherFixture.SomeGroup.UnloadedTexture", "Texture")))
      .toThrow("loads export-table-unserved.");
    expect(() => confirmArmorCellPackage(unloadedCell, servedIdentity("Fixture.UnloadedTextureMesh", null, null))).toThrow("loads export-table-unserved.");
  });

  it("refuses a served material slot 0 for a cell without a texture, and accepts neither served", () => {
    const untexturedCell = chestCell(22, "Fixture.UntexturedMesh", null);
    expect(confirmArmorCellPackage(untexturedCell, servedIdentity("Fixture.UntexturedMesh", null, null))).toEqual(untexturedCell);
    expect(() => confirmArmorCellPackage(untexturedCell, servedIdentity("Fixture.UntexturedMesh", "Fixture.Texture", "Texture"))).toThrow("loads no material.");
  });

  it("names the in-memory most recent find, which this port does not have, in the rule", () => {
    expect(armorRenderSlotRule).toContain(`the find returns the most recently created same-name object when two are in memory, which this port has no memory`
      + ` for (${materialFindMostRecentInMemoryUnportedGap}), so the lowest export index is exact for a first load`);
    expect(armorRenderSlotRule).toContain("Icon.upbody_i.armor_hard_leather_shirt_i00 loads the lowbody_i export 1080, not upbody_i 1351");
    expect(armorRenderSlotRule).toContain("EQ-4 q1 b34cbc7b, manifest 4a67901a, survey 211dc30e");
    expect(armorRenderSlotRule).not.toContain("armor-texture-group-resolution-unverified");
  });
});
