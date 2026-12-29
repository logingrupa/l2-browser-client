import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { sha256 } from "../../src/assets/package/readAssetPackage";
import { loadNativeCombatAudio, parseNativeCombatManifest } from "../../src/audio/loadNativeCombatAudio";
import { nativeCombatConfigNumberName } from "../../src/audio/nativeCombatConfigNumbers";
import { beginNativeSliceAudioLoads } from "../../src/runtime/loadNativeSliceAudio";

const packageSha = "a".repeat(64);

const manifest = (sha: string, config?: unknown) => ({ schemaVersion: 1, kind: "native-combat-audio-dependencies",
  sounds: [{ dependencyId: `IMPORTA-PC:${packageSha}:201`, file: `audio/${sha}.wav`, bytes: 4, sha256: sha, mime: "audio/wav",
    source: { object: "skillsound.critical_hit.critical_hit_02", packageSha256: packageSha, exportIndex: 201 } }],
  selections: [{ id: "config", kind: "config", label: "ALAudio.int", table: "alaudio", rowOrdinal: 0,
    numeric: { "CharSound.Random": 50 },
    roles: { critical: { field: "EtcSound.CriticalSound", slots: [
      { index: 0, reference: "SkillSound.Critical_Hit_02", status: "unique-package-leaf-candidate", dependencyId: `IMPORTA-PC:${packageSha}:201`, sourcePointer: "/config/alaudio/EtcSound.CriticalSound" }] },
    soulshot: { field: "EtcSound.SoulShotSound", slots: [{ index: 0, reference: "", status: "empty", dependencyId: null, sourcePointer: "/config/alaudio/EtcSound.SoulShotSound" }] } } }],
  ...(config === undefined ? {} : { config }) });

const characterSoundRecord = (key: string, value: string, number: unknown) =>
  ({ section: "CharSound", key, value, payloadByteOffset: 100, rawLine: `${key}=${value}`, number });
const characterSoundConfig = (records: unknown[]) =>
  ({ alaudio: { original: {}, decoder: {}, collection: "config", totalRows: 1, records } });
const servedCharacterSoundRecords = [characterSoundRecord("Random", "50", 50), characterSoundRecord("Vol", "250.0", 250), characterSoundRecord("Radius", "30.0", 30)];

function serveFiles(files: Map<string, Uint8Array | object>) {
  const fetcher = vi.fn(async (url: string) => {
    const value = files.get(url);
    if (!value) return new Response(null, { status: 404 });
    return value instanceof Uint8Array ? new Response(value.slice().buffer) : new Response(JSON.stringify(value));
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("combat bundle loader", () => {
  it("admits config rows and only bundle-admitted slots whose table string agrees with the export by package and leaf", () => {
    const parsed = parseNativeCombatManifest(manifest("b".repeat(64)), "c".repeat(64), "actor-sounds:character:0");
    const config = parsed.selections[0]!;
    expect(parsed.id).toBe("actor-sounds:character:0");
    expect(config.kind).toBe("config"); expect(config.numeric).toEqual({ "CharSound.Random": 50 });
    expect(config.roles.critical!.slots.map(slot => [slot.reference, slot.object, slot.key])).toEqual([["SkillSound.Critical_Hit_02", "skillsound.critical_hit.critical_hit_02", `native-combat:${"b".repeat(64)}`]]);
    expect(config.roles.soulshot!.unadmitted).toEqual([{ index: 0, reference: "", status: "empty" }]);
    const wrong = manifest("b".repeat(64)); wrong.selections[0]!.roles.critical.slots[0]!.reference = "SkillSound.Critical_Hit_01";
    expect(() => parseNativeCombatManifest(wrong, "c".repeat(64), "actor-sounds:character:0")).toThrow("differs from its admitted dependency");
  });

  it("reads a skill explosion member selection with its volume and radius and refuses a role outside the builder roles", () => {
    const explosionManifest = (role: string) => ({ ...manifest("b".repeat(64)), selections: [{ id: "skill-sound-row-5-skillsoundgrp-explosion-member-0",
      kind: "skill", label: "skillsoundgrp row 5 (skill 6 level 1) explosion member 0", table: "skillsoundgrp", rowOrdinal: 5, skillId: 6, level: 1,
      numeric: { soundVolume: 250, soundRadius: 80 },
      roles: { [role]: { field: "spelleffect_sound_3", slots: [{ index: 0, reference: "SkillSound.wind_strike_explotion", status: "unique-package-leaf-candidate",
        dependencyId: null, sourcePointer: "/data/skillsound/5/spelleffect_sound_3" }] } } }] });
    const explosion = parseNativeCombatManifest(explosionManifest("explosion"), "c".repeat(64), "actor-sounds:skill-sound-row:5").selections[0]!;
    expect([explosion.kind, explosion.skillId, explosion.level, explosion.numeric]).toEqual(["skill", 6, 1, { soundVolume: 250, soundRadius: 80 }]);
    expect(explosion.roles.explosion!.unadmitted).toEqual([{ index: 0, reference: "SkillSound.wind_strike_explotion", status: "unique-package-leaf-candidate" }]);
    expect(() => parseNativeCombatManifest(explosionManifest("impact"), "c".repeat(64), "actor-sounds:skill-sound-row:5")).toThrow("Unsupported combat role");
  });

  it("reads the pinned [CharSound] Random, Vol and Radius numbers from the manifest config and none without a config", () => {
    const parsed = parseNativeCombatManifest(manifest("b".repeat(64), characterSoundConfig(servedCharacterSoundRecords)), "c".repeat(64), "actor-sounds:character:0");
    expect([...parsed.configNumbers]).toEqual([["charsound.random", 50], ["charsound.vol", 250], ["charsound.radius", 30]]);
    expect(parseNativeCombatManifest(manifest("b".repeat(64)), "c".repeat(64), "actor-sounds:npc:20001").configNumbers.size).toBe(0);
  });

  it("finds a config number whatever the case of its section and key, as the case-insensitive ini lookup does", () => {
    const records = [characterSoundRecord("RANDOM", "50", 50), characterSoundRecord("vol", "250.0", 250), characterSoundRecord("Radius", "30.0", 30)];
    const parsed = parseNativeCombatManifest(manifest("b".repeat(64), characterSoundConfig(records)), "c".repeat(64), "actor-sounds:character:0");
    expect(parsed.configNumbers.get(nativeCombatConfigNumberName("CharSound", "Random"))).toBe(50);
    expect(parsed.configNumbers.get(nativeCombatConfigNumberName("charsound", "VOL"))).toBe(250);
  });

  it.each([
    ["a duplicated key", characterSoundConfig([...servedCharacterSoundRecords, characterSoundRecord("random", "40", 40)]), "duplicated key CharSound.random"],
    ["a non-finite number", characterSoundConfig([characterSoundRecord("Vol", "inf", Number.POSITIVE_INFINITY)]), "CharSound.Vol has no finite number"],
    ["a record without its source value", characterSoundConfig([{ section: "CharSound", key: "Vol", number: 250 }]), "CharSound.Vol has no source value"],
    ["an unpinned config table", { userini: { records: servedCharacterSoundRecords } }, "unsupported config table userini"],
    ["an empty record list", characterSoundConfig([]), "config.alaudio.records is not a short list"],
  ])("refuses a manifest config with %s", (_case, config, message) => {
    expect(() => parseNativeCombatManifest(manifest("b".repeat(64), config), "c".repeat(64), "actor-sounds:character:0")).toThrow(message);
  });

  it("returns null when the requested id is not staged and verifies every fetched hash", async () => {
    const wav = new Uint8Array([82, 73, 70, 70]), wavSha = await sha256(wav);
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest(wavSha))), manifestSha = await sha256(manifestBytes);
    const files = new Map<string, Uint8Array | object>([["/l2/catalog.json", { schemaVersion: 1, models: [] }]]);
    serveFiles(files);
    const id = "actor-sounds:character:0";
    await expect(loadNativeCombatAudio(new AbortController().signal, { id })).resolves.toBeNull();
    files.set("/l2/catalog.json", { schemaVersion: 1, models: [], combatAudio: [{ id,
      manifest: `/l2/combat-audio/${manifestSha}/manifest.json`, manifestBytes: manifestBytes.length, manifestSha256: manifestSha }] });
    files.set(`/l2/combat-audio/${manifestSha}/manifest.json`, manifestBytes);
    files.set(`/l2/combat-audio/${manifestSha}/audio/${wavSha}.wav`, wav);
    serveFiles(files);
    const loaded = await loadNativeCombatAudio(new AbortController().signal, { id });
    expect(loaded?.sounds).toEqual([{ key: `native-combat:${wavSha}`, bytes: wav }]);
    files.set(`/l2/combat-audio/${manifestSha}/audio/${wavSha}.wav`, new Uint8Array([0, 0, 0, 0]));
    await expect(loadNativeCombatAudio(new AbortController().signal, { id })).rejects.toThrow("hash/length mismatch");
  });

  it("selects one bundle by id from a catalog holding more than eight combat-audio records and refuses a duplicated id", async () => {
    const wav = new Uint8Array([82, 73, 70, 70]), wavSha = await sha256(wav);
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest(wavSha))), manifestSha = await sha256(manifestBytes);
    const record = (id: string) => ({ id, manifest: `/l2/combat-audio/${manifestSha}/manifest.json`, manifestBytes: manifestBytes.length, manifestSha256: manifestSha });
    const records = Array.from({ length: 12 }, (_, index) => record(`actor-sounds:npc:${20001 + index}`));
    const files = new Map<string, Uint8Array | object>([["/l2/catalog.json", { schemaVersion: 1, models: [], combatAudio: records }],
      [`/l2/combat-audio/${manifestSha}/manifest.json`, manifestBytes], [`/l2/combat-audio/${manifestSha}/audio/${wavSha}.wav`, wav]]);
    serveFiles(files);
    const loaded = await loadNativeCombatAudio(new AbortController().signal, { id: "actor-sounds:npc:20011" });
    expect(loaded?.id).toBe("actor-sounds:npc:20011");
    expect(loaded?.sounds).toEqual([{ key: `native-combat:${wavSha}`, bytes: wav }]);
    files.set("/l2/catalog.json", { schemaVersion: 1, models: [], combatAudio: [...records, record("actor-sounds:npc:20011")] });
    serveFiles(files);
    await expect(loadNativeCombatAudio(new AbortController().signal, { id: "actor-sounds:npc:20011" })).rejects.toThrow("duplicated");
  });

  it("takes the bundle id as a required argument, with no default combat bundle id", () => {
    expectTypeOf(loadNativeCombatAudio).parameter(1).toEqualTypeOf<{ readonly id: string }>();
    expectTypeOf(parseNativeCombatManifest).parameters.toEqualTypeOf<[unknown, string, string]>();
  });

  it("starts no combat bundle load with the native slice audio, only the world audio", async () => {
    const fetcher = serveFiles(new Map([["/l2/catalog.json", { schemaVersion: 1, models: [] }]]));
    const loads = beginNativeSliceAudioLoads(new AbortController().signal);
    expect(Object.keys(loads)).toEqual(["worldAudio"]);
    await loads.worldAudio;
    expect(fetcher.mock.calls.map(([url]) => url).filter(url => url.includes("combat-audio"))).toEqual([]);
  });
});
