import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadNativeNpcProfiles } from "../../src/assets/native/loadNativeNpcProfiles";
import { animationFamilyLocalizationAbsentReason, animationFamilySectionMissingReason } from "../../src/assets/native/npcAnimationFamilyGapNames";
import { prePivotZeroAnswer } from "../../src/assets/native/nativePrePivotZeroSource";
import { animationRateValueUnparsedReason, servedAnimationRateArrayNames } from "../../src/assets/native/nativeProfileAnimationRates";
import { npcProfileManifest } from "../support/nativeCatalogIndexFixtures";

type JsonRecord = Record<string, unknown>;
interface GeneratedNpcManifestFixture {
  readonly manifest: { readonly animationFamilies: JsonRecord; readonly sourceFiles: readonly JsonRecord[]; readonly profiles: readonly JsonRecord[] };
}

const generated = JSON.parse(readFileSync(resolve("tests/fixtures/npcs/served-npc-animation-families-manifest.json"), "utf8")) as GeneratedNpcManifestFixture;
const { animationFamilies: recipeIdentity, sourceFiles, profiles } = generated.manifest;
const servedSection = profiles[0]!, missingSection = profiles[1]!;
const servedRates = servedSection.animationRates as { readonly source: JsonRecord; readonly section: string; readonly arrays: Record<string, JsonRecord> };

async function loadManifest(served: readonly unknown[]) {
  const { bytes, record } = await npcProfileManifest([...served], { animationFamilies: recipeIdentity, sourceFiles });
  vi.stubGlobal("fetch", async () => new Response(bytes.slice()));
  return loadNativeNpcProfiles([record], new AbortController().signal);
}

function withRateArray(array: string, patch: JsonRecord): JsonRecord {
  return { ...servedSection, animationRates: { ...servedRates, arrays: { ...servedRates.arrays, [array]: { ...servedRates.arrays[array], ...patch } } } };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("served NPC animation rates and PrePivot zero source", () => {
  it("reads the five rate arrays by weapon type, keeping a served 0 as 0 and an unparsed row as null with its reason", async () => {
    const rates = (await loadManifest(profiles)).get("npc:21622")!.animationRates!;
    expect(Object.keys(rates.arrays)).toEqual(servedAnimationRateArrayNames);
    expect(rates.arrays.Atk01AnimRate.values).toEqual([0.8333, 0, 0, 0, 0, 1.1111, 0, 0]);
    expect(rates.arrays.RunAnimRate.values).toEqual([2, 0, 0, 0, 0, 0, 0, 0]);
    expect(rates.arrays.RunAnimRate.rows).toEqual([{ index: 0, key: "runanimrate[0]", text: "2.0", line: 13 }]);
    expect(rates.arrays.WalkAnimRate.values).toEqual([0, 1.42857, 0, 0, 0, 0, 0, 0]);
    expect(rates.arrays.Atk03AnimRate.values).toEqual([0, null, 0, 0, 0, 0, 0, 0]);
    expect(rates.arrays.Atk03AnimRate.rows).toEqual([{ index: 1, key: "Atk03AnimRate[1]", text: "fast", line: 19, reason: animationRateValueUnparsedReason },
      { index: 2, key: "Atk03AnimRate[2]", text: "0", line: 20 }]);
    expect(rates.arrays.Atk02AnimRate.absent).toEqual({ indexes: [0, 1, 2, 3, 4, 5, 6, 7], reason: "animation-rate-row-absent" });
    expect(rates.source.path).toBe("system/LineageMonster.int");
  });

  it("names the section gap of a class without rates as its animationRates unsupported field", async () => {
    const loaded = await loadManifest(profiles);
    for (const [id, reason] of [["npc:21623", animationFamilySectionMissingReason], ["npc:21624", animationFamilyLocalizationAbsentReason]] as const) {
      expect(loaded.get(id)).not.toHaveProperty("animationRates");
      expect(loaded.get(id)!.unsupportedFields).toContainEqual({ field: "animationRates", reason });
    }
  });

  it("keeps the served zero PrePivot with its RW-2 q5 source and its unported writers", async () => {
    const loaded = (await loadManifest(profiles)).get("npc:21622")!;
    expect(loaded.prePivot).toEqual([0, 0, 0]);
    expect(loaded.prePivotSource).toMatchObject({ answer: prePivotZeroAnswer, unportedWriters: [{ writer: "APawn::Crouch", address: "0x10617f40" },
      { writer: "undo crouch", address: "0x10618340" }, { writer: "FNMonsterRaceInfo::SetPrePivot", address: "0x104bb9f0" }] });
    expect(loaded.unsupportedFields).toEqual([]);
  });

  const missingRates = missingSection.animationRates as JsonRecord;
  it.each<[string, JsonRecord]>([
    ["seven weapon slots", withRateArray("RunAnimRate", { values: [2, 0, 0, 0, 0, 0, 0] })],
    ["a negative rate", withRateArray("WalkAnimRate", { values: [0, -1, 0, 0, 0, 0, 0, 0] })],
    ["a value that differs from its row text", withRateArray("RunAnimRate", { values: [1.25, 0, 0, 0, 0, 0, 0, 0] })],
    ["an unparsed row with a number", withRateArray("Atk03AnimRate", { values: [0, 1, 0, 0, 0, 0, 0, 0] })],
    ["a parsed row read as null", withRateArray("RunAnimRate", { values: [null, 0, 0, 0, 0, 0, 0, 0] })],
    ["an absent slot that is not 0", withRateArray("Atk02AnimRate", { values: [1, 0, 0, 0, 0, 0, 0, 0] })],
    ["a slot both served and absent", withRateArray("RunAnimRate", { absent: { indexes: [0, 1, 2, 3, 4, 5, 6, 7], reason: "animation-rate-row-absent" } })],
    ["a slot neither served nor absent", withRateArray("RunAnimRate", { absent: { indexes: [1, 2, 3, 4, 5, 6], reason: "animation-rate-row-absent" } })],
    ["another absent reason", withRateArray("Atk02AnimRate", { absent: { indexes: [0, 1, 2, 3, 4, 5, 6, 7], reason: "guessed" } })],
    ["a row outside the weapon types", withRateArray("RunAnimRate", { rows: [{ index: 9, key: "RunAnimRate[9]", text: "2.0", line: 13 }] })],
    ["an extra rate array", { ...servedSection, animationRates: { ...servedRates, arrays: { ...servedRates.arrays, SitAnimRate: servedRates.arrays.RunAnimRate } } }],
    ["a missing rate array", { ...servedSection, animationRates: { ...servedRates, arrays: { ...servedRates.arrays, WalkAnimRate: undefined } } }],
    ["another section than its families", { ...servedSection, animationRates: { ...servedRates, section: "other_fox" } }],
    ["another source than its families", { ...servedSection, animationRates: { ...servedRates, source: { ...servedRates.source, sha256: "f".repeat(64) } } }],
    ["a rate gap reason other than its section gap", { ...missingSection, animationRates: { ...missingRates, gaps: (missingRates.gaps as JsonRecord[]).map(gap =>
      ({ ...gap, reason: animationFamilyLocalizationAbsentReason })) } }],
    ["rate gaps that skip an array", { ...missingSection, animationRates: { ...missingRates, gaps: (missingRates.gaps as JsonRecord[]).slice(1) } }],
    ["rate gaps beside served arrays", { ...missingSection, animationRates: { ...missingRates, arrays: servedRates.arrays } }],
    ["a zero source on a nonzero PrePivot", { ...servedSection, prePivot: [0, 0, 4] }],
    ["a zero source of another answer", { ...servedSection, prePivotSource: { ...(servedSection.prePivotSource as JsonRecord), answer: "RW-2 q4" } }],
    ["a zero source without writers", { ...servedSection, prePivotSource: { ...(servedSection.prePivotSource as JsonRecord), unportedWriters: [] } }],
    ["a zero source with an extra field", { ...servedSection, prePivotSource: { ...(servedSection.prePivotSource as JsonRecord), value: [0, 0, 0] } }],
  ])("refuses %s", async (_case, refused) => {
    await expect(loadManifest([refused])).rejects.toThrow();
  });
});
