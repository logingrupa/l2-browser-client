import materialSurveyExportTable from "./materialSurveyExportTable.json" with { type: "json" };

export const materialFindMostRecentInMemoryUnportedGap = "material-find-most-recent-in-memory-unported";

export const nativeMaterialClasses = ["Texture", "Shader", "FinalBlend", "GlowModifier"] as const;
export type NativeMaterialClass = typeof nativeMaterialClasses[number];

export interface NativeMaterialExport {
  readonly object: string;
  readonly exportIndex: number;
  readonly materialClass: NativeMaterialClass;
}

export type NativeMaterialLoadOfName =
  | { readonly status: "loaded"; readonly materialExport: NativeMaterialExport }
  | { readonly status: "survey-single-export"; readonly materialExport: NativeMaterialExport }
  | { readonly status: "absent" }
  | { readonly status: "export-table-unserved" };

const eq4Delivery = "EQ-4 q1 b34cbc7b, manifest 4a67901a, survey 211dc30e";
const eq4bDelivery = `EQ-4b ${materialSurveyExportTable.source.delivery}, survey-names.json ${materialSurveyExportTable.source.sha256.slice(0, 8)}`;

const materialSurveyRule = "the EQ-4b survey lists every armorgrp texture and _add texture name of body type columns 0 to 13 (14 is empty in every"
  + " row), every weapongrp texture name and all 5 icon cells of both tables, names case-folded, with each name's Engine.Material exports in its package"
  + " file; live ULinkerLoad::FindExportIndex returned the listed lowest index for all 5,607 names and -1 for the six absent; a name with one match"
  + " loads survey-single-export, that export and class, a name with several matches keeps the EQ-4 load of its lowest export, a name with no match"
  + " is absent; drop textures, sounds, effect names, other .dat tables and names built in code (the EQ-3 q3 swaps) are not surveyed, so a name"
  + ` outside the survey that EQ-4 did not load stays export-table-unserved (${eq4bDelivery})`;

export const materialLoadOfNameRule = "SetTexes 0x1061e7f0 resolves an armorgrp or weapongrp texture name by StaticFindObject(UMaterial, ANY_PACKAGE,"
  + " name) and then StaticLoadObject(UMaterial, NULL, name); the part before the first dot picks the package, the load ignores any group in the"
  + " name and FindExportIndex takes the lowest export index of a material of that object name over all groups, names compared without case,"
  + " every material class (Texture, Shader, FinalBlend, GlowModifier); Icon.upbody_i.armor_hard_leather_shirt_i00 loads the lowbody_i export"
  + " 1080, not upbody_i 1351; a name with no material in its package loads null with no substitute, and how a part with a null texture draws"
  + " is unchecked; the find returns the most recently created same-name object when two are in memory, which this port has no memory for"
  + ` (${materialFindMostRecentInMemoryUnportedGap}), so the lowest export index is exact for a first load; limits: offline viewer with fixture`
  + ` packets, the duplicate and missing names called directly, the GL2ThreadFilter & 4 branch and the delayed load read in code only (${eq4Delivery});`
  + ` ${materialSurveyRule}`;

function materialExport(object: string, exportIndex: number, materialClass: NativeMaterialClass): NativeMaterialExport {
  return { object, exportIndex, materialClass };
}

const eq4LoadedMaterialExports: readonly (readonly [string, NativeMaterialExport])[] = [
  ["Icon.armor_hard_leather_shirt_i00", materialExport("Icon.lowbody_i.armor_hard_leather_shirt_i00", 1080, "Texture")],
  ["LineageEffectsTextures.fx_m_t2001", materialExport("LineageEffectsTextures.Etc.fx_m_t2001", 324, "Texture")],
  ["MShaman.MShaman_m002_t1003_l", materialExport("MShaman.LowBody.MShaman_m002_t1003_l", 63, "Texture")],
  ["FShaman.FShaman_m006_t1005_l", materialExport("FShaman.LowBody.FShaman_m006_t1005_l", 477, "Shader")],
  ["LineageWeaponsTex.tallum_blade_t00_wp", materialExport("LineageWeaponsTex.tallum_blade.tallum_blade_t00_wp", 821, "Shader")],
  ["LineageWeaponsTex.dragon_flame_head_t00_wp", materialExport("LineageWeaponsTex.dragon_flame_head.dragon_flame_head_t00_wp", 70, "Texture")],
];

export function packageObjectKeyOfName(name: string): string {
  const firstDot = name.indexOf("."), lastDot = name.lastIndexOf(".");
  if (firstDot <= 0 || lastDot === name.length - 1) throw new Error(`Native material name ${name} names no package and object.`);
  return `${name.slice(0, firstDot)}.${name.slice(lastDot + 1)}`.toLowerCase();
}

const eq4LoadedMaterialExportByName: ReadonlyMap<string, NativeMaterialExport> = new Map(
  eq4LoadedMaterialExports.map(([name, loaded]) => [packageObjectKeyOfName(name), loaded]));

function readSurveySingleExports(): ReadonlyMap<string, NativeMaterialExport> {
  const surveyedClasses = Object.keys(materialSurveyExportTable.singleExportsByClass);
  const unloadedClass = surveyedClasses.find(surveyedClass => !(nativeMaterialClasses as readonly string[]).includes(surveyedClass));
  if (unloadedClass !== undefined) throw new Error(`The material survey export table lists the class ${unloadedClass}, which this resolver does not load.`);
  const exportByName = new Map<string, NativeMaterialExport>();
  for (const materialClass of nativeMaterialClasses) {
    for (const [object, exportIndex] of materialSurveyExportTable.singleExportsByClass[materialClass]) {
      if (typeof object !== "string" || typeof exportIndex !== "number" || !Number.isSafeInteger(exportIndex)) {
        throw new Error(`The material survey export table lists a ${materialClass} export without an object path and an export index.`);
      }
      exportByName.set(packageObjectKeyOfName(object), materialExport(object, exportIndex, materialClass));
    }
  }
  return exportByName;
}

const surveySingleExportByName = readSurveySingleExports();
const surveyAbsentNames: ReadonlySet<string> = new Set(materialSurveyExportTable.absentNames);

export function loadMaterialOfName(name: string): NativeMaterialLoadOfName {
  const key = packageObjectKeyOfName(name);
  const surveyed = surveySingleExportByName.get(key);
  if (surveyed !== undefined) return { status: "survey-single-export", materialExport: surveyed };
  if (surveyAbsentNames.has(key)) return { status: "absent" };
  const loaded = eq4LoadedMaterialExportByName.get(key);
  return loaded === undefined ? { status: "export-table-unserved" } : { status: "loaded", materialExport: loaded };
}

export function materialExportOfLoad(load: NativeMaterialLoadOfName): NativeMaterialExport | null {
  return load.status === "loaded" || load.status === "survey-single-export" ? load.materialExport : null;
}
