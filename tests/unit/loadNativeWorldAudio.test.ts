import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadNativeWorldAudio, nativeAmbientEmitterFields, noTileAudioResourcesReason } from "../../src/assets/native/loadNativeWorldAudio";

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const worldAudioTileId = "20_20";
const tileRecords = (records: readonly unknown[], tileId = worldAudioTileId) => ({ tileId, records });

function serve(files: Map<string, Uint8Array>) {
  const fetcher = vi.fn(async (url: string) => {
    const bytes = files.get(url);
    return bytes ? new Response(bytes.slice()) : new Response("missing", { status: 404 });
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

function ambienceFixture(wav = new Uint8Array([82, 73, 70, 70, 1, 2, 3])) {
  const wavSha = sha(wav);
  const row = ["20_20.AmbientSoundObject1", 4052, 20528, 70576, -3424, 90, 250, 60, 1, 40, 17017694, "ambsound.insect_day.id_cicada_04",
    "20_20.LevelInfo0", 0, "None,S_Insect_Day"];
  const manifest = encode({ schemaVersion: 1, kind: "native-map-ambience", tileId: worldAudioTileId, emitterFields: nativeAmbientEmitterFields, emitters: [row],
    sounds: [{ key: "ambsound.insect_day.id_cicada_04", object: "ambsound.Insect_Day.id_cicada_04", file: `audio/${wavSha}.wav`,
      bytes: wav.length, sha256: wavSha, mime: "audio/wav", durationSeconds: 1.5 }],
    radius: { maxRadiusMultiplier: { value: 50, symbol: "?GAudioMaxRadiusMultiplier@@3MA", status: "static", image: { sha256: "a".repeat(64) } } } });
  const manifestSha = sha(manifest), prefix = `/l2/world-audio/${manifestSha}/`;
  const files = new Map([[`${prefix}manifest.json`, manifest], [`${prefix}audio/${wavSha}.wav`, wav]]);
  const entry = { id: "tile:20_20:ambience", kind: "world-audio", manifest: `${prefix}manifest.json`, manifestBytes: manifest.length, manifestSha256: manifestSha };
  return { files, entry, wavPath: `${prefix}audio/${wavSha}.wav` };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("staged world-audio loader", () => {
  it("verifies manifests, converts emitters like section placements and fetches sounds lazily", async () => {
    const { files, entry, wavPath } = ambienceFixture();
    const fetcher = serve(files);
    const loaded = await loadNativeWorldAudio(tileRecords([entry]), new AbortController().signal);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const emitter = loaded.ambience!.emitters[0]!;
    expect(emitter.native).toEqual([20528, 70576, -3424]);
    expect(emitter.position[0]).toBeCloseTo(205.28); expect(emitter.position[1]).toBeCloseTo(-34.24); expect(emitter.position[2]).toBeCloseTo(705.76);
    expect(emitter).toMatchObject({ soundRadius: 90, soundVolume: 250, soundPitch: 60, ambientSoundType: 1, ambientRandom: 40, group: "None,S_Insect_Day", defaults: [] });
    expect(loaded.ambience!.radiusMultiplier.value).toBe(50);
    expect([...await loaded.ambience!.fetchSound("ambsound.insect_day.id_cicada_04", new AbortController().signal)]).toEqual([82, 73, 70, 70, 1, 2, 3]);
    files.set(wavPath, new Uint8Array([9, 9, 9, 9, 9, 9, 9]));
    await expect(loaded.ambience!.fetchSound("ambsound.insect_day.id_cicada_04", new AbortController().signal)).rejects.toThrow("hash/length mismatch");
  });

  it("applies AmbientSoundObject class defaults to omitted radius/volume and lists every omitted field", async () => {
    const wav = new Uint8Array([82, 73, 70, 70, 1, 2, 3]), wavSha = sha(wav);
    const row = ["20_20.AmbientSoundObject2", 4053, 1, 2, 3, null, null, null, null, null, null, "ambsound.wind.wind_03", null, null, null];
    const manifest = encode({ schemaVersion: 1, kind: "native-map-ambience", tileId: worldAudioTileId, emitterFields: nativeAmbientEmitterFields, emitters: [row],
      sounds: [{ key: "ambsound.wind.wind_03", object: "ambsound.Wind.wind_03", file: `audio/${wavSha}.wav`, bytes: wav.length, sha256: wavSha, mime: "audio/wav", durationSeconds: 4 }],
      radius: { maxRadiusMultiplier: { value: 50, symbol: "?GAudioMaxRadiusMultiplier@@3MA", status: "static", image: { sha256: "a".repeat(64) } } } });
    const manifestSha = sha(manifest), prefix = `/l2/world-audio/${manifestSha}/`;
    serve(new Map([[`${prefix}manifest.json`, manifest]]));
    const loaded = await loadNativeWorldAudio(tileRecords([{ id: "tile:20_20:ambience", kind: "world-audio", manifest: `${prefix}manifest.json`,
      manifestBytes: manifest.length, manifestSha256: manifestSha }]), new AbortController().signal);
    expect(loaded.ambience!.emitters[0]).toMatchObject({ soundRadius: 64, soundVolume: 190, soundPitch: null, ambientRandom: null,
      defaults: ["soundRadius", "soundVolume", "soundPitch", "ambientSoundType", "ambientRandom", "ambientSoundStartTime"] });
  });

  it("rejects hash, record kind, manifest tile and duplicate-identity mismatches, and names an empty tile silent", async () => {
    const { files, entry } = ambienceFixture();
    serve(files);
    const signal = new AbortController().signal;
    await expect(loadNativeWorldAudio(tileRecords([{ ...entry, manifestSha256: "f".repeat(64) }]), signal)).rejects.toThrow("invalid catalog entry");
    await expect(loadNativeWorldAudio(tileRecords([{ ...entry, kind: "native-map-ambience" }]), signal)).rejects.toThrow("record or manifest tile differs");
    await expect(loadNativeWorldAudio(tileRecords([entry], "20_21"), signal)).rejects.toThrow("tile 20_21 record or manifest tile differs");
    await expect(loadNativeWorldAudio(tileRecords([entry, entry]), signal)).rejects.toThrow("invalid catalog entry");
    await expect(loadNativeWorldAudio(tileRecords([{ ...entry, manifestBytes: 3 }]), signal)).rejects.toThrow("hash/length");
    expect(await loadNativeWorldAudio(tileRecords([]), signal))
      .toEqual({ music: null, ambience: null, placementAudio: null, manifests: [], silentReason: noTileAudioResourcesReason });
  });
});
