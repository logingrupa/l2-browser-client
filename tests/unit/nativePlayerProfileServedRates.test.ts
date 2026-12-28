import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadNativePlayerProfiles, nativePlayerProfileAcceptedFields, playerProfilePrePivotUnservedGap,
} from "../../src/assets/native/loadNativePlayerProfiles";
import { prePivotZeroAnswer } from "../../src/assets/native/nativePrePivotZeroSource";
import { profileAnimationRatesUnservedGap } from "../../src/assets/native/nativeProfileAnimationRates";
import { sha256 } from "../../src/assets/package/readAssetPackage";
import { servedCharacterZeroProfileRow, servedPlayerProfileRows } from "../support/nativeActorCatalogFixtures";

type JsonRecord = Record<string, unknown>;
interface GeneratedPlayerProfileFixture {
  readonly generator: { readonly producerCommit: string; readonly checkedBy: string };
  readonly profile: JsonRecord;
}
interface PythonPlayerProfileFieldsFixture {
  readonly source: { readonly commit: string; readonly path: string; readonly sha256: string };
  readonly playerProfileFields: readonly string[];
  readonly playerProfileOptionalFields: readonly string[];
}

const readFixture = <Fixture>(path: string) => JSON.parse(readFileSync(resolve(path), "utf8")) as Fixture;
const generated = readFixture<GeneratedPlayerProfileFixture>("tests/fixtures/players/served-character-0-player-profile-with-rates.json");
const pythonFields = readFixture<PythonPlayerProfileFieldsFixture>("tests/fixtures/players/python-player-profile-fields.json");
const servedRow = generated.profile;
const servedRates = servedRow.animationRates as { readonly source: JsonRecord; readonly section: string; readonly arrays: Record<string, JsonRecord> };
const servedEvidence = servedRow.sourceEvidence as { readonly classChain: { readonly presentation: { readonly prePivot: JsonRecord } } } & JsonRecord;
const servedPrePivotSource = servedEvidence.classChain.presentation.prePivot;
const loaderOnlyAcceptedFields = ["unresolved"];

async function loadRows(rows: readonly unknown[]) {
  const bytes = new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, kind: "native-player-profiles", profiles: servedPlayerProfileRows(rows) }));
  const manifestSha256 = await sha256(bytes);
  const record = { id: "native-player-profiles", manifest: `/l2/player-profiles/${manifestSha256}/manifest.json`, manifestSha256, manifestBytes: bytes.length };
  vi.stubGlobal("fetch", async () => new Response(bytes.slice()));
  return (await loadNativePlayerProfiles([record], new AbortController().signal)).profiles;
}

function withPrePivotSource(source: JsonRecord, prePivot: unknown = servedRow.prePivot): JsonRecord {
  return { ...servedRow, prePivot, sourceEvidence: { ...servedEvidence, classChain: { ...servedEvidence.classChain,
    presentation: { ...servedEvidence.classChain.presentation, prePivot: source } } } };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("served player profile prePivot and animation rates", () => {
  it("accepts exactly the Python player profile fields, plus the unresolved collision record only the browser loader still reads", () => {
    expect(pythonFields.source).toEqual({ commit: "66ddd320", path: "scripts/actors/character_store_records.py",
      sha256: "30191abe53677c7af4d2e1e83da1500db65dc0d802f4fff4c42e169d27a8a762" });
    expect([...nativePlayerProfileAcceptedFields].sort()).toEqual(
      [...pythonFields.playerProfileFields, ...pythonFields.playerProfileOptionalFields, ...loaderOnlyAcceptedFields].sort());
  });

  it("loads the profile the Python store records accept with its zero PrePivot and the MFighter rate arrays, served 0 kept as 0", async () => {
    expect(generated.generator).toMatchObject({ producerCommit: "66ddd320", checkedBy: "profile_shape" });
    const loaded = (await loadRows([servedRow])).get("character-0")!;
    expect(loaded.prePivot).toEqual([0, 0, 0]);
    expect(servedPrePivotSource).toMatchObject({ answer: prePivotZeroAnswer, classChain: ["LineageWarrior.MFighter", "LineageWarrior.LineagePawn",
      "Engine.Pawn", "Engine.Actor", "Core.Object"] });
    const rates = loaded.animationRates!;
    expect({ source: rates.source, section: rates.section }).toEqual({ source: { path: "system/lineagewarrior.int",
      sha256: "8d951cbccd010a849f05df827d7065ec5f9372245953e71f3e88344cf8189485" }, section: "MFighter" });
    expect(rates.arrays.Atk01AnimRate.values).toEqual([0.8333, 0.8333, 0.8333, 0.8333, 0.8333, 1.1111, 0, 0.8333]);
    expect(rates.arrays.Atk01AnimRate.absent.indexes).toEqual([6]);
    expect(rates.arrays.RunAnimRate.values).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(rates.arrays.WalkAnimRate.rows).toEqual([]);
    expect(loaded.unservedFields).toEqual([]);
  });

  it("loads today's served profile without them and names both gaps", async () => {
    const loaded = (await loadRows([servedCharacterZeroProfileRow])).get("character-0")!;
    expect(loaded).not.toHaveProperty("prePivot");
    expect(loaded).not.toHaveProperty("animationRates");
    expect(loaded.unservedFields).toEqual([{ field: "prePivot", reason: playerProfilePrePivotUnservedGap },
      { field: "animationRates", reason: profileAnimationRatesUnservedGap }]);
  });

  it("keeps an authored PrePivot that names its class", async () => {
    const loaded = (await loadRows([withPrePivotSource({ value: { X: 0, Y: 0, Z: 4 }, class: "LineageWarrior.MFighter" }, [0, 0, 4])])).get("character-0")!;
    expect(loaded.prePivot).toEqual([0, 0, 4]);
  });

  const { prePivot: _servedPrePivot, ...withoutPrePivot } = servedRow;
  it.each<[string, JsonRecord]>([
    ["a PrePivot of two values", { ...servedRow, prePivot: [0, 0] }],
    ["a PrePivot that is not a number", { ...servedRow, prePivot: [0, "0", 0] }],
    ["a PrePivot without a class chain source", { ...servedRow, sourceEvidence: { ...servedEvidence, classChain: undefined } }],
    ["a PrePivot that differs from its source value", { ...servedRow, prePivot: [0, 0, 1] }],
    ["a zero source on a nonzero PrePivot", withPrePivotSource({ ...servedPrePivotSource, value: { X: 0, Y: 0, Z: 4 } }, [0, 0, 4])],
    ["a source naming a class and the zero answer", withPrePivotSource({ ...servedPrePivotSource, class: "LineageWarrior.MFighter" })],
    ["a zero source of another answer", withPrePivotSource({ ...servedPrePivotSource, answer: "RW-2 q4" })],
    ["a zero source without its class chain", withPrePivotSource({ ...servedPrePivotSource, classChain: [] })],
    ["the unresolved PrePivot source of today's packs", withPrePivotSource((servedCharacterZeroProfileRow.sourceEvidence as typeof servedEvidence)
      .classChain.presentation.prePivot)],
    ["rates with a gap list", { ...withoutPrePivot, animationRates: { ...servedRates, gaps: [] } }],
    ["rates of another section than the alias evidence", { ...servedRow, animationRates: { ...servedRates, section: "FFighter" } }],
    ["rates of another source than the alias evidence", { ...servedRow, animationRates: { ...servedRates, source: { ...servedRates.source, sha256: "f".repeat(64) } } }],
    ["rates without the walk array", { ...servedRow, animationRates: { ...servedRates, arrays: { ...servedRates.arrays, WalkAnimRate: undefined } } }],
    ["rates of nine weapon slots", { ...servedRow, animationRates: { ...servedRates, arrays: { ...servedRates.arrays,
      RunAnimRate: { ...servedRates.arrays.RunAnimRate, values: [0, 0, 0, 0, 0, 0, 0, 0, 0] } } } }],
    ["a rate written as text", { ...servedRow, animationRates: { ...servedRates, arrays: { ...servedRates.arrays,
      RunAnimRate: { ...servedRates.arrays.RunAnimRate, values: ["0", 0, 0, 0, 0, 0, 0, 0] } } } }],
  ])("refuses %s", async (_case, refused) => {
    await expect(loadRows([refused])).rejects.toThrow();
  });
});
