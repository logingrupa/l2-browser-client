export const materialFindMostRecentInMemoryUnportedGap = "material-find-most-recent-in-memory-unported";

export type NativeMaterialClass = "Texture" | "Shader" | "FinalBlend" | "GlowModifier";

export interface NativeMaterialExport {
  readonly object: string;
  readonly exportIndex: number;
  readonly materialClass: NativeMaterialClass;
}

export type NativeMaterialLoadOfName =
  | { readonly status: "loaded"; readonly materialExport: NativeMaterialExport }
  | { readonly status: "absent" }
  | { readonly status: "export-table-unserved" };

const eq4Delivery = "EQ-4 q1 b34cbc7b, manifest 4a67901a, survey 211dc30e";

export const materialLoadOfNameRule = "SetTexes 0x1061e7f0 resolves an armorgrp or weapongrp texture name by StaticFindObject(UMaterial, ANY_PACKAGE,"
  + " name) and then StaticLoadObject(UMaterial, NULL, name); the part before the first dot picks the package, the load ignores any group in the"
  + " name and FindExportIndex takes the lowest export index of a material of that object name over all groups, names compared without case,"
  + " every material class (Texture, Shader, FinalBlend, GlowModifier); Icon.upbody_i.armor_hard_leather_shirt_i00 loads the lowbody_i export"
  + " 1080, not upbody_i 1351; a name with no material in its package loads null with no substitute, and how a part with a null texture draws"
  + " is unchecked; the find returns the most recently created same-name object when two are in memory, which this port has no memory for"
  + ` (${materialFindMostRecentInMemoryUnportedGap}), so the lowest export index is exact for a first load; served packages carry the resolved`
  + " name only, not the material export table, so a name EQ-4 did not load is unconfirmed; limits: offline viewer with fixture packets, the"
  + ` duplicate and missing names called directly, the GL2ThreadFilter & 4 branch and the delayed load read in code only (${eq4Delivery})`;

function materialExport(object: string, exportIndex: number, materialClass: NativeMaterialClass): NativeMaterialExport {
  return { object, exportIndex, materialClass };
}

const eq4LoadedMaterialExports: readonly (readonly [string, NativeMaterialExport])[] = [
  ["MFighter.MFighter_m001_t04_u", materialExport("MFighter.UpBody.MFighter_m001_t04_u", 339, "Texture")],
  ["MFighter.MFighter_m001_t06_u", materialExport("MFighter.UpBody.MFighter_m001_t06_u", 562, "Texture")],
  ["FFighter.FFighter_m001_t04_u", materialExport("FFighter.UpBody.FFighter_m001_t04_u", 500, "Texture")],
  ["Icon.armor_hard_leather_shirt_i00", materialExport("Icon.lowbody_i.armor_hard_leather_shirt_i00", 1080, "Texture")],
  ["LineageEffectsTextures.fx_m_t2001", materialExport("LineageEffectsTextures.Etc.fx_m_t2001", 324, "Texture")],
  ["MShaman.MShaman_m002_t1003_l", materialExport("MShaman.LowBody.MShaman_m002_t1003_l", 63, "Texture")],
  ["FShaman.FShaman_m006_t1005_l", materialExport("FShaman.LowBody.FShaman_m006_t1005_l", 477, "Shader")],
  ["LineageWeaponsTex.tallum_blade_t00_wp", materialExport("LineageWeaponsTex.tallum_blade.tallum_blade_t00_wp", 821, "Shader")],
  ["LineageWeaponsTex.dragon_flame_head_t00_wp", materialExport("LineageWeaponsTex.dragon_flame_head.dragon_flame_head_t00_wp", 70, "Texture")],
  ["LineageWeaponsTex.doom_hammer_t01_wp", materialExport("LineageWeaponsTex.doom_hammer.doom_hammer_t01_wp", 1115, "GlowModifier")],
  ["LineageWeaponsTex.knife_t01_wp", materialExport("LineageWeaponsTex.Knife.Knife_t01_wp", 1116, "GlowModifier")],
];

const eq4LoadedMaterialExportByName: ReadonlyMap<string, NativeMaterialExport> = new Map(
  eq4LoadedMaterialExports.map(([name, loaded]) => [packageObjectKeyOfName(name), loaded]));

const eq4AbsentMaterialNames: ReadonlySet<string> = new Set([
  "MShaman.MShaman_m007_t83_b", "MMagic.MMagic_m006_t1006_l", "icon.accessary_mask_of_chaotic_i00",
  "LineageWeaponsTex.Mon_monk_warrior_shield_t01_sh", "icon.time_weapon_two_handed_sword_i00", "icon.time_weapon_dual_sword_i00",
].map(packageObjectKeyOfName));

export function packageObjectKeyOfName(name: string): string {
  const firstDot = name.indexOf("."), lastDot = name.lastIndexOf(".");
  if (firstDot <= 0 || lastDot === name.length - 1) throw new Error(`Native material name ${name} names no package and object.`);
  return `${name.slice(0, firstDot)}.${name.slice(lastDot + 1)}`.toLowerCase();
}

export function loadMaterialOfName(name: string): NativeMaterialLoadOfName {
  const key = packageObjectKeyOfName(name);
  if (eq4AbsentMaterialNames.has(key)) return { status: "absent" };
  const loaded = eq4LoadedMaterialExportByName.get(key);
  return loaded === undefined ? { status: "export-table-unserved" } : { status: "loaded", materialExport: loaded };
}
