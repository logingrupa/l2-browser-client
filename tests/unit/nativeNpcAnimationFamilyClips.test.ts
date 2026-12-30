import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadNativeNpcProfiles } from "../../src/assets/native/loadNativeNpcProfiles";
import { characterAnimationFamilyWeaponTypes } from "../../src/assets/native/nativeNpcAnimationFamilies";
import { animationFamilyKeyAbsentReason } from "../../src/assets/native/npcAnimationFamilyGapNames";
import { npcProfileManifest } from "../support/nativeCatalogIndexFixtures";

type JsonRecord = Record<string, unknown>;
interface GeneratedNpcManifestFixture {
  readonly manifest: { readonly animationFamilies: JsonRecord; readonly sourceFiles: readonly JsonRecord[]; readonly profiles: readonly JsonRecord[] };
}

const generated = JSON.parse(readFileSync(resolve("tests/fixtures/npcs/served-npc-animation-families-manifest.json"), "utf8")) as GeneratedNpcManifestFixture;
const { animationFamilies: recipeIdentity, sourceFiles, profiles } = generated.manifest;
const servedSection = profiles[0]!;
const weaponTypes = Object.fromEntries(characterAnimationFamilyWeaponTypes.map((weaponType, index) => [weaponType, index]));
const reference = (key: string, line: number, value: string, status: string, clips: readonly string[]) =>
  ({ key, reference: value, line, selectionPath: "synthetic-getter 0x0", status, matchingExportedClips: clips.map((name, index) => ({ index, name })) });
const servedSlotReferences = [
  reference("Atk01AnimName[0]", 8, "atk01", "exact", ["atk01"]),
  reference("Atk01AnimName[5]", 9, "atk01_bow", "missing", []),
  reference("RunAnimName[0]", 3, "run", "case-only", ["Run"]),
  reference("RunAnimName[1]", 5, "run_1HS", "exact", ["run_1HS"]),
  reference("WaitAnimName[0]", 4, "wait_last", "exact", ["wait_last"]),
];

function familyClipsDocument(references: readonly unknown[] = servedSlotReferences, fields: JsonRecord = {}) {
  return { schemaVersion: 1, section: "synthetic_fox", weaponTypes, clipResolution: { schemaVersion: 1, clipCount: 4, referenceCount: references.length,
    counts: {}, references, policy: "synthetic ASCII case fold", limitations: [] }, ...fields };
}

async function loadServedSection(animationFamilyClips: unknown, manifestFields: JsonRecord = { animationFamilies: recipeIdentity, sourceFiles }) {
  const { bytes, record } = await npcProfileManifest([{ ...servedSection, animationFamilyClips }], manifestFields);
  vi.stubGlobal("fetch", async () => new Response(bytes.slice()));
  return loadNativeNpcProfiles([record], new AbortController().signal);
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("served NPC animation family clips", () => {
  it("binds each served family slot to its clip, names a missing clip and a key-absent family, and reads an unserved index as None", async () => {
    const families = (await loadServedSection(familyClipsDocument())).get("npc:21622")!.animationFamilyClips!;
    expect(families.weaponTypes()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(families.weaponTypeName(1)).toBe("WT_1HS");
    expect(families.clipOfKey("RunAnimName[0]")).toEqual({ status: "bound", clip: "Run" });
    expect(families.clipOfKey("RunAnimName[1]")).toEqual({ status: "bound", clip: "run_1HS" });
    expect(families.clipOfKey("Atk01AnimName[5]")).toEqual({ status: "unbound", referenceStatus: "missing" });
    expect(families.clipOfKey("WalkAnimName[0]")).toEqual({ status: "unbound", referenceStatus: animationFamilyKeyAbsentReason });
    expect(families.clipOfKey("WaitAnimName[1]")).toEqual({ status: "none" });
  });

  it("serves no family clips for a profile that does not carry them", async () => {
    const { bytes, record } = await npcProfileManifest([servedSection], { animationFamilies: recipeIdentity, sourceFiles });
    vi.stubGlobal("fetch", async () => new Response(bytes.slice()));
    expect((await loadNativeNpcProfiles([record], new AbortController().signal)).get("npc:21622")).not.toHaveProperty("animationFamilyClips");
  });

  it.each([
    ["a reference for a slot the section does not serve", familyClipsDocument([...servedSlotReferences, reference("WaitAnimName[1]", 40, "wait_1HS", "exact", ["wait_1HS"])]),
      "WaitAnimName[1] binds no served animation family slot"],
    ["a served slot without a reference", familyClipsDocument(servedSlotReferences.slice(1)), "served animation family slot Atk01AnimName[0] has no clip reference"],
    ["another section", familyClipsDocument(servedSlotReferences, { section: "other_fox" }), "section other_fox is not the animation family section synthetic_fox"],
    ["other weapon types", familyClipsDocument(servedSlotReferences, { weaponTypes: { WT_HAND: 0 } }), "weaponTypes must index WT_HAND"],
    ["a bound reference without one exported clip", familyClipsDocument([reference("Atk01AnimName[0]", 8, "atk01", "exact", []), ...servedSlotReferences.slice(1)]),
      "Atk01AnimName[0] is exact without exactly one exported clip"],
    ["an unknown reference status", familyClipsDocument([reference("Atk01AnimName[0]", 8, "atk01", "missing-clip", []), ...servedSlotReferences.slice(1)]),
      "a clipResolution reference is malformed"],
    ["another schema version", familyClipsDocument(servedSlotReferences, { schemaVersion: 2 }), "schemaVersion must be 1 with a section"],
  ])("refuses %s at the profile boundary", async (_label, document, problem) => {
    await expect(loadServedSection(document)).rejects.toThrow(`Native NPC profile LineageMonster.synthetic_fox animationFamilyClips is invalid: ${problem}`);
  });

  it("refuses family clips on a profile whose manifest serves no animation families", async () => {
    const withoutFamilies = Object.fromEntries(Object.entries(servedSection).filter(([field]) => field !== "animationFamilies" && field !== "animationRates"));
    const { bytes, record } = await npcProfileManifest([{ ...withoutFamilies, animationFamilyClips: familyClipsDocument() }]);
    vi.stubGlobal("fetch", async () => new Response(bytes.slice()));
    await expect(loadNativeNpcProfiles([record], new AbortController().signal))
      .rejects.toThrow("Native NPC profile LineageMonster.synthetic_fox binds animation family clips without served animation families.");
  });
});
