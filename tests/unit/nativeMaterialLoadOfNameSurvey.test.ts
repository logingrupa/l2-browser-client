import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildMaterialSurveyExportTable, materialSurveyDelivery, materialSurveyKinds, materialSurveySha256,
  sha256OfCommittedText } from "../../scripts/actors/build-material-survey-export-table.mjs";
import materialSurveyExportTable from "../../src/assets/native/materialSurveyExportTable.json" with { type: "json" };
import { loadMaterialOfName, materialLoadOfNameRule } from "../../src/assets/native/nativeMaterialLoadOfName";

const materialSurveyFixturePath = "tests/fixtures/material-survey-eq4b/survey-names.json";
const materialSurveyFixtureText = readFileSync(materialSurveyFixturePath, "utf8");

interface SurveyExport { readonly index: number; readonly path: string; readonly class: string }
interface SurveyEntry {
  readonly name: string; readonly spellings: readonly string[]; readonly items: readonly number[]; readonly matches: number;
  readonly export: SurveyExport | null;
}

const surveyNames = (JSON.parse(materialSurveyFixtureText) as { names: Record<string, readonly SurveyEntry[]> }).names;
const surveyEntries = [...new Map(materialSurveyKinds.flatMap(kind => surveyNames[kind]!).map(entry => [entry.name, entry])).values()];
const entriesWithMatches = (predicate: (matches: number) => boolean) => surveyEntries.filter(entry => predicate(entry.matches));
const loadedExportOf = (entry: SurveyEntry) => ({ object: entry.export!.path, exportIndex: entry.export!.index, materialClass: entry.export!.class });

describe(`material load of a surveyed name from ${materialSurveyDelivery}`, () => {
  it(`pins ${materialSurveyFixturePath} at the manifest SHA-256 and ships the export table built from it`, () => {
    expect(sha256OfCommittedText(materialSurveyFixtureText)).toBe(materialSurveySha256);
    expect(materialSurveyExportTable).toEqual(buildMaterialSurveyExportTable(JSON.parse(materialSurveyFixtureText)));
    expect(materialSurveyExportTable.source.sha256).toBe(materialSurveySha256);
    expect(surveyEntries).toHaveLength(5607);
  });

  it("loads the item 1124 boots texture as survey export 495, the Shader MFighter.Boots.MFighter_m003_t40_b", () => {
    expect(surveyEntries.find(entry => entry.name === "mfighter.mfighter_m003_t40_b")?.items).toEqual([1124, 4231]);
    expect(loadMaterialOfName("MFighter.MFighter_m003_t40_b")).toEqual({ status: "survey-single-export",
      materialExport: { object: "MFighter.Boots.MFighter_m003_t40_b", exportIndex: 495, materialClass: "Shader" } });
  });

  it("loads every one-match name by each of its .dat spellings as its listed export", () => {
    const singles = entriesWithMatches(matches => matches === 1);
    expect(singles).toHaveLength(5597);
    for (const entry of singles) {
      for (const spelling of entry.spellings) expect(loadMaterialOfName(spelling)).toEqual({ status: "survey-single-export", materialExport: loadedExportOf(entry) });
    }
  });

  it("loads the 376 names spelled in another case than the package, such as FDarkElf.FDarkElf_m011_t2000_b", () => {
    const caseDiffering = surveyEntries.filter(entry => entry.export !== null && entry.spellings.some(spelling => spelling.split(".").at(-1) !== entry.export!.path.split(".").at(-1)));
    expect(caseDiffering).toHaveLength(376);
    expect(loadMaterialOfName("FDarkElf.FDarkElf_m011_t2000_b")).toEqual({ status: "survey-single-export",
      materialExport: { object: "fdarkelf.Boots.FDarkelf_m011_t2000_b", exportIndex: 601, materialClass: "Shader" } });
  });

  it("keeps the EQ-4 load of the lowest export for each name with several matches", () => {
    const several = entriesWithMatches(matches => matches > 1);
    expect(several.map(entry => entry.name)).toEqual(["fshaman.fshaman_m006_t1005_l", "mshaman.mshaman_m002_t1003_l",
      "lineageweaponstex.dragon_flame_head_t00_wp", "lineageweaponstex.tallum_blade_t00_wp"]);
    for (const entry of several) expect(loadMaterialOfName(entry.spellings[0]!)).toEqual({ status: "loaded", materialExport: loadedExportOf(entry) });
  });

  it("loads a name with no match as absent", () => {
    const none = entriesWithMatches(matches => matches === 0);
    expect(none.map(entry => entry.name).sort()).toEqual(materialSurveyExportTable.absentNames);
    expect(none).toHaveLength(6);
    for (const entry of none) expect(loadMaterialOfName(entry.spellings[0]!)).toEqual({ status: "absent" });
  });

  it("keeps a name outside the survey on its EQ-4 load or export-table-unserved, and names the survey rule", () => {
    expect(surveyEntries.some(entry => entry.name === "lineageeffectstextures.fx_m_t2001")).toBe(false);
    expect(loadMaterialOfName("LineageEffectsTextures.fx_m_t2001"))
      .toEqual({ status: "loaded", materialExport: { object: "LineageEffectsTextures.Etc.fx_m_t2001", exportIndex: 324, materialClass: "Texture" } });
    expect(loadMaterialOfName("Fixture.UnsurveyedTexture")).toEqual({ status: "export-table-unserved" });
    expect(materialLoadOfNameRule).toContain(`survey-names.json ${materialSurveySha256.slice(0, 8)}`);
    expect(materialLoadOfNameRule).toContain("names built in code (the EQ-3 q3 swaps) are not surveyed");
  });
});
