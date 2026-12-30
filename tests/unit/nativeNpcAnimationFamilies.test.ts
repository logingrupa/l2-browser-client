import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadNativeNpcProfiles } from "../../src/assets/native/loadNativeNpcProfiles";
import {
  animationFamilyLocalizationAbsentReason, animationFamilySectionMissingReason, characterAnimationFamilyRecipePath, characterAnimationFamilyWeaponTypes,
  maximumServedAnimationFamilies,
} from "../../src/assets/native/nativeNpcAnimationFamilies";
import { animationFamilyKeyAbsentReason, npcAnimationFamiliesUnservedGap } from "../../src/assets/native/npcAnimationFamilyGapNames";
import { npcProfileManifest } from "../support/nativeCatalogIndexFixtures";

type JsonRecord = Record<string, unknown>;
interface GeneratedNpcManifestFixture {
  readonly generator: { readonly producerCommit: string };
  readonly manifest: { readonly animationFamilies: JsonRecord; readonly sourceFiles: readonly JsonRecord[]; readonly profiles: readonly JsonRecord[] };
}

const generated = JSON.parse(readFileSync(resolve("tests/fixtures/npcs/served-npc-animation-families-manifest.json"), "utf8")) as GeneratedNpcManifestFixture;
const committedRecipe = JSON.parse(readFileSync(resolve(characterAnimationFamilyRecipePath), "utf8")) as { readonly weaponTypes: readonly string[] };
const { animationFamilies: recipeIdentity, sourceFiles, profiles } = generated.manifest;
const servedSection = profiles[0]!, missingSection = profiles[1]!, absentLocalization = profiles[2]!;
const familiesOf = (profile: JsonRecord) => profile.animationFamilies as JsonRecord;

async function loadManifest(served: readonly unknown[], manifestFields: JsonRecord = { animationFamilies: recipeIdentity, sourceFiles }) {
  const { bytes, record } = await npcProfileManifest([...served], manifestFields);
  vi.stubGlobal("fetch", async () => new Response(bytes.slice()));
  return loadNativeNpcProfiles([record], new AbortController().signal);
}

function withFamilies(profile: JsonRecord, patch: JsonRecord): JsonRecord {
  return { ...profile, animationFamilies: { ...familiesOf(profile), ...patch } };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("served NPC animation families", () => {
  it("reads the class section families the Python reader served, with the last row of a repeated key, its gaps and its unread rows", async () => {
    expect(generated.generator.producerCommit).toBe("66ddd320");
    const loaded = (await loadManifest(profiles)).get("npc:21622")!;
    expect(loaded.animationFamilies).toMatchObject({ source: { path: "system/LineageMonster.int" }, section: "synthetic_fox", families: {
      RunAnimName: [{ index: 0, value: "run", line: 3 }, { index: 1, value: "run_1HS", line: 5 }],
      WaitAnimName: [{ index: 0, value: "wait_last", line: 4 }],
      Atk01AnimName: [{ index: 0, value: "atk01", line: 8 }, { index: 5, value: "atk01_bow", line: 9 }] } });
    expect(loaded.animationFamilies!.gaps).toHaveLength((recipeIdentity.families as string[]).length - 3);
    expect(new Set(loaded.animationFamilies!.gaps.map(gap => gap.reason))).toEqual(new Set([animationFamilyKeyAbsentReason]));
    expect(loaded.animationFamilies!.unreadRows.map(row => [row.key, row.reason])).toEqual([
      ["RunAnimName[9]", "animation-family-row-past-weapon-types"], ["SpAtk01AnimName[0]", "section-row-outside-family-recipe"],
      ["WalkAnimName", "animation-family-row-without-index"], ["DeathAnimName[0]", "animation-family-row-empty"],
      ["Atk01AnimRate[9]", "animation-rate-row-past-weapon-types"], ["Atk02AnimRate", "animation-rate-row-without-index"],
      ["Atk03AnimRate[1]", "animation-rate-value-unparsed"], ["DeathAnimRate[0]", "section-row-outside-family-recipe"]]);
    expect(loaded.unsupportedFields.map(gap => gap.field)).not.toContain("animationFamilies");
  });

  it("reads a requested class that matches its export only ignoring ASCII case, keeping the export spelling of the served source and section", async () => {
    for (const actorClass of ["LineageMonster.Synthetic_Fox", "lineagemonster.SYNTHETIC_FOX"]) {
      const loaded = (await loadManifest([{ ...servedSection, actorClass }])).get("npc:21622")!;
      expect(loaded.animationFamilies).toMatchObject({ source: { path: "system/LineageMonster.int" }, section: "synthetic_fox" });
      expect(loaded.animationRates).toMatchObject({ source: { path: "system/LineageMonster.int" }, section: "synthetic_fox" });
    }
  });

  it("keeps a missing section and an absent class localization as one named gap reason for every family", async () => {
    const loaded = await loadManifest(profiles);
    for (const [id, reason, source] of [["npc:21623", animationFamilySectionMissingReason, { path: "system/LineageMonster.int" }],
      ["npc:21624", animationFamilyLocalizationAbsentReason, null]] as const) {
      const families = loaded.get(id)!.animationFamilies!;
      expect(families.families).toEqual({});
      expect(families.source === null ? null : { path: families.source.path }).toEqual(source);
      expect(families.gaps.map(gap => gap.family)).toEqual(recipeIdentity.families);
      expect(new Set(families.gaps.map(gap => gap.reason))).toEqual(new Set([reason]));
    }
  });

  it("names the unserved gap for a profile of a pack that serves no animation families", async () => {
    const { animationFamilies: _servedFamilies, animationRates: _servedRates, ...unserved } = servedSection;
    const loaded = (await loadManifest([unserved], {})).get("npc:21622")!;
    expect(loaded).not.toHaveProperty("animationFamilies");
    expect(loaded.unsupportedFields).toContainEqual({ field: "animationFamilies", reason: npcAnimationFamiliesUnservedGap });
  });

  it("pins the eight weapon types of the committed family recipe", () => {
    expect(committedRecipe.weaponTypes).toEqual(characterAnimationFamilyWeaponTypes);
    expect(recipeIdentity.weaponTypes).toEqual(characterAnimationFamilyWeaponTypes);
  });

  const families = recipeIdentity.families as string[];
  it.each<[string, JsonRecord]>([
    ["another recipe path", { animationFamilies: { ...recipeIdentity, recipe: "recipes/other.json" }, sourceFiles }],
    ["a short recipe sha", { animationFamilies: { ...recipeIdentity, recipeSha256: "abc" }, sourceFiles }],
    ["seven weapon types", { animationFamilies: { ...recipeIdentity, weaponTypes: characterAnimationFamilyWeaponTypes.slice(0, 7) }, sourceFiles }],
    ["reordered weapon types", { animationFamilies: { ...recipeIdentity, weaponTypes: [...characterAnimationFamilyWeaponTypes].reverse() }, sourceFiles }],
    ["a duplicated family", { animationFamilies: { ...recipeIdentity, families: [...families, families[0]] }, sourceFiles }],
    ["too many families", { animationFamilies: { ...recipeIdentity, families: Array.from({ length: maximumServedAnimationFamilies + 1 },
      (_, index) => `Family${index}AnimName`) }, sourceFiles }],
    ["an extra header field", { animationFamilies: { ...recipeIdentity, extra: 1 }, sourceFiles }],
    ["no rate readers", { animationFamilies: { ...recipeIdentity, rates: undefined }, sourceFiles }],
    ["reordered rate readers", { animationFamilies: { ...recipeIdentity, rates: [...(recipeIdentity.rates as JsonRecord[])].reverse() }, sourceFiles }],
    ["a rate reader of another answer", { animationFamilies: { ...recipeIdentity, rates: (recipeIdentity.rates as JsonRecord[]).map(reader =>
      ({ ...reader, answer: "RW-2 q4" })) }, sourceFiles }],
    ["an absent rate read as 0", { animationFamilies: { ...recipeIdentity, absentRate: { ...(recipeIdentity.absentRate as JsonRecord), readAs: 0 } }, sourceFiles }],
    ["no source files", { animationFamilies: recipeIdentity }],
    ["an unknown footer decision", { animationFamilies: recipeIdentity, sourceFiles: sourceFiles.map(file =>
      ({ ...file, footer: { ...(file.footer as JsonRecord), decision: "dropped" } })) }],
    ["a kept footer without its reason", { animationFamilies: recipeIdentity, sourceFiles: sourceFiles.map(file =>
      ({ ...file, footer: { ...(file.footer as JsonRecord), decision: "kept-as-text" } })) }],
    ["a source sha the source files do not serve", { animationFamilies: recipeIdentity, sourceFiles: sourceFiles.map(file => ({ ...file, sha256: "f".repeat(64) })) }],
  ])("refuses a manifest with %s", async (_case, manifestFields) => {
    await expect(loadManifest(profiles, manifestFields)).rejects.toThrow();
  });

  const servedFamilies = familiesOf(servedSection);
  const runSlots = (servedFamilies.families as JsonRecord).RunAnimName as JsonRecord[];
  it.each<[string, JsonRecord]>([
    ["a profile without families in a pack that serves the recipe", (() => { const { animationFamilies: _served, ...row } = servedSection; return row; })()],
    ["a profile without rates in a pack that serves the recipe", (() => { const { animationRates: _served, ...row } = servedSection; return row; })()],
    ["another section", withFamilies(servedSection, { section: "other_fox" })],
    ["another source path", withFamilies(servedSection, { source: { ...(servedFamilies.source as JsonRecord), path: "system/LineageNpc.int" } })],
    ["an extra field", withFamilies(servedSection, { extra: true })],
    ["a slot past the weapon types", withFamilies(servedSection, { families: { ...(servedFamilies.families as JsonRecord),
      RunAnimName: [...runSlots, { index: 8, value: "run_far", line: 6 }] } })],
    ["slots out of order", withFamilies(servedSection, { families: { ...(servedFamilies.families as JsonRecord), RunAnimName: [...runSlots].reverse() } })],
    ["an empty slot value", withFamilies(servedSection, { families: { ...(servedFamilies.families as JsonRecord),
      RunAnimName: [{ ...runSlots[0], value: "" }] } })],
    ["a family outside the recipe", withFamilies(servedSection, { families: { ...(servedFamilies.families as JsonRecord),
      SpAtk01AnimName: [{ index: 0, value: "spatk", line: 7 }] } })],
    ["a family neither served nor a gap", withFamilies(servedSection, { gaps: (servedFamilies.gaps as JsonRecord[]).slice(1) })],
    ["a family both served and a gap", withFamilies(servedSection, { gaps: [...(servedFamilies.gaps as JsonRecord[]),
      { family: "RunAnimName", reason: animationFamilyKeyAbsentReason }] })],
    ["an unknown gap reason", withFamilies(servedSection, { gaps: (servedFamilies.gaps as JsonRecord[]).map(gap => ({ ...gap, reason: "guessed" })) })],
    ["a section gap beside served families", withFamilies(servedSection, { gaps: (servedFamilies.gaps as JsonRecord[]).map(gap =>
      ({ ...gap, reason: animationFamilySectionMissingReason })) })],
    ["an unknown unread row reason", withFamilies(servedSection, { unreadRows: [{ key: "RunRate", line: 12, reason: "skipped" }] })],
    ["an unread row on a served line", withFamilies(servedSection, { unreadRows: [{ key: "RunAnimName[0]", line: 3, reason: "section-row-outside-family-recipe" }] })],
    ["an empty unread row list", withFamilies(servedSection, { unreadRows: [] })],
    ["a localization gap with a source", withFamilies(missingSection, { gaps: (familiesOf(missingSection).gaps as JsonRecord[]).map(gap =>
      ({ ...gap, reason: animationFamilyLocalizationAbsentReason })) })],
    ["a source on an absent localization", withFamilies(absentLocalization, { source: familiesOf(servedSection).source })],
  ])("refuses %s", async (_case, refused) => {
    await expect(loadManifest([refused])).rejects.toThrow();
  });
});
