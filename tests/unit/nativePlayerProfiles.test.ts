import { afterEach, describe, expect, it, vi } from "vitest";
import { loadNativePlayerProfiles, validateNativePlayerAssets, type NativePlayerProfile } from "../../src/assets/native/loadNativePlayerProfiles";
import { loadNativeActorCatalog } from "../../src/assets/native/loadNativeCatalog";
import { nativeAliasCoverage, nativeAliasCoverageText, nativeAnimationAliases } from "../../src/assets/native/nativeAnimationAliases";
import { readAssetPackage, sha256 } from "../../src/assets/package/readAssetPackage";
import { assetFixture } from "../fixtures/assetPackageFixture";
import {
  fixturePlayerProfile, servedCharacterEightPlayerProfile, servedCharacterOnePlayerProfile, servedCharacterZeroPlayerProfile, servedCharacterZeroProfileRow,
  servedPlayerProfileRows,
} from "../support/nativeActorCatalogFixtures";

const encoder = new TextEncoder();
const profile = fixturePlayerProfile;
async function manifest(profiles: unknown[] = [profile]) {
  const bytes = encoder.encode(JSON.stringify({ schemaVersion: 1, kind: "native-player-profiles", profiles: servedPlayerProfileRows(profiles) }));
  const manifestSha256 = await sha256(bytes);
  return { bytes, record: { id: "native-player-profiles", manifest: `/l2/player-profiles/${manifestSha256}/manifest.json`, manifestSha256, manifestBytes: bytes.length } };
}
function serve(files: Map<string, Uint8Array>) {
  const fetcher = vi.fn(async (url: string) => {
    const bytes = files.get(url);
    if (!bytes) throw new Error(`Unexpected request ${url}`);
    return new Response(bytes.slice());
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("native player profile loading and source boundaries", () => {
  it("holds no built-in profile and fetches nothing when the catalog lists no player profiles", async () => {
    const fetcher = serve(new Map());
    expect(await loadNativePlayerProfiles([], new AbortController().signal)).toEqual({ profiles: new Map(), unresolved: new Map() });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("loads a staged profile with its own dimensions and equipment", async () => {
    const input = await manifest(); serve(new Map([[input.record.manifest, input.bytes]]));
    const { profiles } = await loadNativePlayerProfiles([input.record], new AbortController().signal);
    expect([...profiles.keys()]).toEqual([profile.id]); expect(profiles.get(profile.id)).toEqual(profile);
  });
  it("loads the served character-0 row as chargrp row 0 LineageWarrior.MFighter on character-model:0 and drops its empty upperItems", async () => {
    const input = await manifest([servedCharacterZeroProfileRow]); serve(new Map([[input.record.manifest, input.bytes]]));
    const { profiles, unresolved } = await loadNativePlayerProfiles([input.record], new AbortController().signal);
    expect([...profiles.keys()]).toEqual(["character-0"]); expect(unresolved.size).toBe(0);
    expect(profiles.get("character-0")).toEqual(servedCharacterZeroPlayerProfile);
    expect(profiles.get("character-0")).toMatchObject({ chargrpIndex: 0, name: "LineageWarrior.MFighter", catalogId: "character-model:0",
      assetId: "interlude:assembly:character-0", collisionRadius: 9, collisionHeight: 23 });
    expect(servedCharacterZeroProfileRow.upperItems).toEqual([]);
    expect(profiles.get("character-0")).not.toHaveProperty("upperItems");
  });
  it.each(["hash", "length", "path"])("rejects %s tampering before using a profile", async field => {
    const input = await manifest(); const record = { ...input.record };
    if (field === "hash") input.bytes[input.bytes.length - 2] = input.bytes[input.bytes.length - 2]! ^ 1;
    if (field === "length") record.manifestBytes++;
    if (field === "path") record.manifest = "https://example.invalid/manifest.json";
    const fetcher = serve(new Map([[input.record.manifest, input.bytes]]));
    await expect(loadNativePlayerProfiles([record], new AbortController().signal)).rejects.toThrow();
    if (field === "path") expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    { actorScale: [0, 1, 1] }, { forwardAxis: [0, 1, 0] }, { forwardAxis: [0, 0, 1] }, { collisionRadius: -1 },
    { sourceUnitsPerMetre: 1 }, { limitations: [] }, { sourceEvidence: {} },
  ])("rejects invalid source/presentation metadata %j", async patch => {
    const input = await manifest([{ ...profile, ...patch }]); serve(new Map([[input.record.manifest, input.bytes]]));
    await expect(loadNativePlayerProfiles([input.record], new AbortController().signal)).rejects.toThrow();
  });
  it.each([[[{ itemId: 22, catalogId: "fighter-equipment:0" }]], ["none"]])("refuses the upperItems %j, since armor draws only through render slots 0 to 3", async upperItems => {
    const input = await manifest([{ ...profile, upperItems }]); serve(new Map([[input.record.manifest, input.bytes]]));
    await expect(loadNativePlayerProfiles([input.record], new AbortController().signal))
      .rejects.toThrow(`Native player profile ${profile.id} binds upperItems, but armor draws only through the body part render slots 0 to 3.`);
  });
  it("keeps a chargrpIndex of a staged profile", async () => {
    const input = await manifest([{ ...profile, chargrpIndex: 3 }]); serve(new Map([[input.record.manifest, input.bytes]]));
    const { profiles } = await loadNativePlayerProfiles([input.record], new AbortController().signal);
    expect(profiles.get(profile.id)!.chargrpIndex).toBe(3);
  });
  it.each([-1, "3", 1.5])("refuses the chargrpIndex %j", async chargrpIndex => {
    const input = await manifest([{ ...profile, chargrpIndex }]); serve(new Map([[input.record.manifest, input.bytes]]));
    await expect(loadNativePlayerProfiles([input.record], new AbortController().signal)).rejects.toThrow("Native player profile chargrpIndex is invalid.");
  });
  it("keeps actorClassDefaults bones that are bone names or null and leaves absent ones absent", async () => {
    const actorClassDefaults = { class: "LineageWarrior.Fixture", RightHandBone: "NativeBone", LeftHandBone: null };
    const input = await manifest([{ ...profile, sourceEvidence: { ...profile.sourceEvidence, actorClassDefaults } }]);
    serve(new Map([[input.record.manifest, input.bytes]]));
    const { profiles } = await loadNativePlayerProfiles([input.record], new AbortController().signal);
    expect(profiles.get(profile.id)!.sourceEvidence.actorClassDefaults).toEqual(actorClassDefaults);
  });
  it.each([
    ["LeftHandBone", ""], ["RightArmBone", 7], ["LeftArmBone", ["NativeBone"]], ["RightHandBone", { name: "bone" }],
  ] as const)("refuses a present actorClassDefaults %s of %j", async (boneProperty, boneName) => {
    const input = await manifest([{ ...profile, sourceEvidence: { ...profile.sourceEvidence,
      actorClassDefaults: { class: "LineageWarrior.Fixture", [boneProperty]: boneName } } }]);
    serve(new Map([[input.record.manifest, input.bytes]]));
    await expect(loadNativePlayerProfiles([input.record], new AbortController().signal))
      .rejects.toThrow(`Native player profile actorClassDefaults ${boneProperty} must be a bone name or null.`);
  });
  it("refuses duplicate profile identities", async () => {
    const input = await manifest([profile, profile]); serve(new Map([[input.record.manifest, input.bytes]]));
    await expect(loadNativePlayerProfiles([input.record], new AbortController().signal)).rejects.toThrow("duplicated");
  });
  it("rejects a mismatched body and missing clips", async () => {
    const fixture = await assetFixture("model", { source: { edition: "interlude", package: "Fixture", object: profile.sourceObject,
      sha256: profile.sourceSha256, assembly: [profile.sourceObject] } });
    const asset = await readAssetPackage(fixture.bytes);
    const assets = new Map([[profile.catalogId, asset]]);
    expect(() => validateNativePlayerAssets(profile, assets)).not.toThrow();
    expect(() => validateNativePlayerAssets({ ...profile, sourceObject: "Fixture.Other" }, assets)).toThrow("body source");
    expect(() => validateNativePlayerAssets({ ...profile, clips: { ...profile.clips, run: "Run_Other" } }, assets)).toThrow("missing or ambiguous");
  });
  it("fetches only the selected body and no NPC model without a joined profile, preserving other catalog families", async () => {
    const input = await manifest();
    const fixture = await assetFixture("model", { source: { edition: "interlude", package: "Fixture", object: profile.sourceObject,
      sha256: profile.sourceSha256, assembly: [profile.sourceObject] } });
    const archiveSha256 = await sha256(fixture.bytes), archive = `/l2/${archiveSha256}/asset.l2asset`;
    const selected = [profile.catalogId];
    const otherHash = "b".repeat(64), otherArchive = `/l2/${otherHash}/asset.l2asset`;
    const catalog = { schemaVersion: 1, playerProfiles: [input.record], npcProfiles: [],
      models: [...selected.map(id => ({ id, archive, archiveSha256 })),
        { id: "musveren:0", archive: otherArchive, archiveSha256: otherHash, source: { object: "LineageMonsters.field_stalker_m00" } },
        { id: "character-model:0", archive: otherArchive, archiveSha256: otherHash }],
      sections: [{ id: "retained-world" }] };
    const fetcher = serve(new Map([["/l2/catalog.json", encoder.encode(JSON.stringify(catalog))], [input.record.manifest, input.bytes], [archive, fixture.bytes]]));
    const loaded = await loadNativeActorCatalog(new AbortController().signal, profile.id);
    expect([...loaded.models.keys()]).toEqual(selected); expect(loaded.playerProfile).toEqual(profile);
    expect(fetcher.mock.calls.some(([url]) => url.includes(otherHash))).toBe(false);
    await expect(loadNativeActorCatalog(new AbortController().signal, "not-staged")).rejects.toThrow("not staged");
  });
});

describe("unresolved player profile collision fields (decision H)", () => {
  const servedFemaleFighter = servedCharacterOnePlayerProfile;
  const femaleFighterUnresolved = {
    collisionRadius: { reason: "actor-default-unresolved:CollisionRadius", previousValue: servedFemaleFighter.collisionRadius },
    collisionHeight: { reason: "actor-default-unresolved:CollisionHeight", previousValue: servedFemaleFighter.collisionHeight },
  };
  const femaleFighter = { ...servedFemaleFighter, collisionRadius: null, collisionHeight: null, unresolved: femaleFighterUnresolved };
  const femaleFighterUnresolvedFields = Object.entries(femaleFighterUnresolved).map(([field, { reason }]) => ({ field, reason }));

  it("reports the served female fighter row with its collision marked unresolved by its reasons instead of loading it", async () => {
    const otherProfile = { ...profile, id: "human-female-fighter-fixture" };
    const input = await manifest([otherProfile, femaleFighter]); serve(new Map([[input.record.manifest, input.bytes]]));
    const loaded = await loadNativePlayerProfiles([input.record], new AbortController().signal);
    expect([...loaded.profiles.keys()]).toEqual([otherProfile.id]);
    expect(loaded.unresolved).toEqual(new Map([[servedFemaleFighter.id, femaleFighterUnresolvedFields]]));
  });
  it.each([
    ["a null dimension without an unresolved entry", { ...profile, collisionRadius: null }, "collision dimension is invalid"],
    ["a listed field that holds a number", { ...femaleFighter, collisionRadius: servedFemaleFighter.collisionRadius }, "must be null"],
    ["an unresolved field outside the collision dimensions", { ...femaleFighter, unresolved: { ...femaleFighterUnresolved, actorScale: { reason: "actor-default-unresolved:DrawScale3D", previousValue: servedFemaleFighter.actorScale } } }, "unresolved field"],
    ["a reason that names another source field", { ...femaleFighter, unresolved: { ...femaleFighterUnresolved, collisionRadius: { ...femaleFighterUnresolved.collisionRadius, reason: femaleFighterUnresolved.collisionHeight.reason } } }, "unresolved reason"],
    ["an entry with extra keys", { ...femaleFighter, unresolved: { ...femaleFighterUnresolved, collisionRadius: { ...femaleFighterUnresolved.collisionRadius, guess: servedFemaleFighter.collisionRadius } } }, "unresolved entry"],
    ["an empty unresolved object", { ...profile, unresolved: {} }, "unresolved field"],
  ])("refuses %s", async (_label, row, message) => {
    const input = await manifest([row]); serve(new Map([[input.record.manifest, input.bytes]]));
    await expect(loadNativePlayerProfiles([input.record], new AbortController().signal)).rejects.toThrow(message);
  });
  it("refuses an unresolved profile and a resolved profile with the same id", async () => {
    const input = await manifest([{ ...femaleFighter, id: profile.id }, profile]); serve(new Map([[input.record.manifest, input.bytes]]));
    await expect(loadNativePlayerProfiles([input.record], new AbortController().signal)).rejects.toThrow("duplicated");
  });
  it("throws every unresolved field and reason when the actor catalog is asked for the unresolved profile", async () => {
    const input = await manifest([femaleFighter]);
    const catalog = { schemaVersion: 1, playerProfiles: [input.record], npcProfiles: [], models: [] };
    serve(new Map([["/l2/catalog.json", encoder.encode(JSON.stringify(catalog))], [input.record.manifest, input.bytes]]));
    await expect(loadNativeActorCatalog(new AbortController().signal, servedFemaleFighter.id)).rejects.toThrow(
      `Native player profile ${servedFemaleFighter.id} has unresolved collisionRadius: actor-default-unresolved:CollisionRadius; ` +
      `Native player profile ${servedFemaleFighter.id} has unresolved collisionHeight: actor-default-unresolved:CollisionHeight`);
  });
});

describe("native animation alias maps", () => {
  const servedProfiles = [servedCharacterZeroPlayerProfile, servedCharacterOnePlayerProfile, servedCharacterEightPlayerProfile];
  const aliasesOutsideTheStandardFamilies = ["shieldAtk", "chairSit", "chairWait", "chairStand", "pickup", "deathStand", "damage", "fall",
    "swim", "swimWait", "swimAtkWait", "swimDeath", "swimDeathWait", ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(index => `social${index}`)];
  async function load(rows: unknown[]) {
    const input = await manifest(rows); serve(new Map([[input.record.manifest, input.bytes]]));
    return (await loadNativePlayerProfiles([input.record], new AbortController().signal)).profiles;
  }

  it("accepts the served character 0, 1 and 8 rows with their 21 standard-family aliases and no damage clip", async () => {
    const profiles = await load(servedProfiles);
    expect([...profiles.keys()]).toEqual(["character-0", "character-1", "character-8"]);
    for (const [id, loaded] of profiles) {
      const coverage = nativeAliasCoverage(loaded.clips, loaded.aliasEvidence);
      expect(nativeAliasCoverageText(coverage), id).toBe("21 of 46 aliases");
      expect(coverage.rows.map(row => row.alias)).toEqual(nativeAnimationAliases.map(row => row.alias));
      const unbound = coverage.rows.filter(row => row.summary !== null);
      expect(unbound.map(row => row.alias)).toEqual(aliasesOutsideTheStandardFamilies);
      const classSection = loaded.aliasEvidence!.family;
      expect(unbound.find(row => row.alias === "damage")).toMatchObject({ key: "DamageAnimName[0]", status: "no-family-value", nativeClip: null,
        summary: `Interlude has no hit-reaction clip; DamageFly = knock-back (Damagefly_${classSection})` });
      expect(unbound.find(row => row.alias === "damage")!.reason).toContain("outside the 21 standard families");
      expect(coverage.rows.find(row => row.alias === "idle")).toMatchObject({ key: "WaitAnimName[0]", nativeClip: `Wait_Hand_${classSection}` });
      expect(loaded.clips).toMatchObject({ walk: `Walk_Hand_${classSection}`, damageFly: `Damagefly_${classSection}` });
      expect(loaded.clips).not.toHaveProperty("damage");
      expect(loaded.actorScale).toEqual([1, 1, 1]); expect(loaded.sourceUnitsPerMetre).toBe(100);
    }
    expect(profiles.get("character-1")).toMatchObject({ collisionRadius: 8, collisionHeight: 23.5 });
    expect(profiles.get("character-8")).toMatchObject({ collisionRadius: 7.5, collisionHeight: 22.8 });
  });
  it("reports profiles without evidence without inventing clips", () => {
    const bare = nativeAliasCoverage(profile.clips, undefined);
    expect(nativeAliasCoverageText(bare)).toBe("4 of 46 aliases");
    expect(bare.rows.find(row => row.alias === "damage")).toMatchObject({ status: "no-evidence", summary: "no staged alias evidence",
      reason: "This profile carries no served alias evidence (scripts/actors/character_player_profiles.py writes aliasEvidence)." });
  });
  it.each([
    ["an unknown alias key", (row: NativePlayerProfile) => ({ ...row, clips: { ...row.clips, hitReaction: "Damagefly_FFighter" } }), "unknown"],
    ["a missing required alias", (row: NativePlayerProfile) => ({ ...row, clips: { idle: row.clips.idle, run: row.clips.run, attack: row.clips.attack } }), "required"],
    ["a bound row without its clip", (row: NativePlayerProfile) => { const { walk: _walk, ...clips } = row.clips; return { ...row, clips }; }, "disagrees"],
    ["a clip on an unbound row", (row: NativePlayerProfile) => ({ ...row, clips: { ...row.clips, damage: "Damagefly_FFighter" } }), "disagrees"],
    ["a clip without an evidence row", (row: NativePlayerProfile) => ({ ...row, aliasEvidence: { ...row.aliasEvidence!,
      rows: row.aliasEvidence!.rows.filter(entry => entry.alias !== "walk") } }), "no evidence row"],
    ["a duplicated evidence row", (row: NativePlayerProfile) => ({ ...row, aliasEvidence: { ...row.aliasEvidence!,
      rows: [...row.aliasEvidence!.rows, row.aliasEvidence!.rows[0]!] } }), "invalid or duplicated"],
  ])("rejects %s", async (_label, patch, message) => {
    await expect(load([patch(servedCharacterOnePlayerProfile)])).rejects.toThrow(message);
  });
  it("accepts optional aliases without evidence and validates each one against the package clips", async () => {
    const withWalk = { ...profile, clips: { ...profile.clips, walk: "Wait_Native" } };
    expect((await load([withWalk])).get(profile.id)!.clips).toEqual(withWalk.clips);
    const fixture = await assetFixture("model", { source: { edition: "interlude", package: "Fixture", object: profile.sourceObject,
      sha256: profile.sourceSha256, assembly: [profile.sourceObject] } });
    const asset = await readAssetPackage(fixture.bytes);
    const assets = new Map([[profile.catalogId, asset]]);
    expect(() => validateNativePlayerAssets(withWalk, assets)).not.toThrow();
    expect(() => validateNativePlayerAssets({ ...withWalk, clips: { ...withWalk.clips, swim: "Swim_Missing" } }, assets)).toThrow("missing or ambiguous");
  });
});
