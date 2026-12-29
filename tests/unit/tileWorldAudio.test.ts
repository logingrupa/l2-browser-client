import { afterEach, describe, expect, it, vi } from "vitest";
import { loadNativeWorldAudio, nativeAmbientEmitterFields, noTileAudioResourcesReason, placementSlotStatusesAbsentReason, readNativeWorldAudioRecords }
  from "../../src/assets/native/loadNativeWorldAudio";
import { readSelectedTileWorldAudioRecords } from "../../src/assets/native/readSelectedTileWorldAudio";
import { WorldAudioMixer } from "../../src/audio/WorldAudioMixer";
import { attachWorldAudioControls } from "../../src/audio/worldAudioControls";
import { sandboxStartTileId } from "../../src/scene/world/selectedNativeTile";
import { fixtureTileId, jsonBytes, readFixtureTileFiles, sha256Hex } from "../support/nativeTileFixtureStore";
import { fakeMixerContext } from "./fakeWebAudio";
import { MinimalFakeDomElement, minimalFakeDocument } from "./minimalFakeDomElement";

const signal = () => new AbortController().signal;
const tileMapPath = `maps/${fixtureTileId}.unr`;
const wave = new Uint8Array([82, 73, 70, 70, 4, 5, 6]), waveSha256 = sha256Hex(wave);
const waveRow = (key: string) => ({ key, object: key, file: `audio/${waveSha256}.wav`, bytes: wave.length, sha256: waveSha256, mime: "audio/wav", durationSeconds: .5 });
const ogg = new Uint8Array([79, 103, 103, 83, 1]), oggSha256 = sha256Hex(ogg);
const aac = new Uint8Array([0, 0, 0, 1, 102, 116, 121, 112]), aacSha256 = sha256Hex(aac);

const ambienceManifest = (tileId = fixtureTileId) => ({ schemaVersion: 1, kind: "native-map-ambience", tileId, source: { map: { path: tileMapPath } },
  emitterFields: nativeAmbientEmitterFields, sounds: [waveRow("ambsound.wind.wind_03")],
  emitters: [["00_00.AmbientSoundObject1", 7, 100, 200, 300, 90, 250, 64, 1, 100, 0, "ambsound.wind.wind_03", null, null, null]],
  radius: { maxRadiusMultiplier: { value: 50, symbol: "?GAudioMaxRadiusMultiplier@@3MA", status: "static", image: { sha256: "a".repeat(64) } } } });

const musicManifest = () => ({ schemaVersion: 1, kind: "native-map-music", tileId: fixtureTileId, map: { relativePath: tileMapPath },
  tracks: [{ key: "music:D03_F", storedString: "D03_F", durationSeconds: 185, file: `audio/${oggSha256}.ogg`, bytes: ogg.length, sha256: oggSha256,
    mime: "audio/ogg; codecs=vorbis", original: { sha256: "b".repeat(64), sourcePath: "music/d03_f.ogg" },
    derivative: { file: `derived/${aacSha256}.m4a`, bytes: aac.length, sha256: aacSha256, mime: "audio/mp4", label: "derived AAC" } }],
  volumes: [{ id: "interlude:00_00.MusicVolume0", object: "00_00.MusicVolume0", exportIndex: 3, musicId: 202001, forcePlayMusic: null, group: null,
    worldPlanes: [[-1, 0, 0, 0], [1, 0, 0, 10], [0, -1, 0, 0], [0, 1, 0, 10], [0, 0, -1, 0], [0, 0, 1, 10]],
    worldBounds: { min: [0, 0, 0], max: [10, 10, 10] }, tracks: ["music:D03_F"] }] });

const placementManifest = (placementSounds: (string | null)[] = ["stepsound.wood.wood_walk_01", null, null],
  placements: Record<string, unknown>[] = [{ placementId: "interlude:00_00.StaticMeshActor930", sounds: placementSounds }]) => ({ schemaVersion: 1,
  kind: "native-tile-placement-audio", tileId: fixtureTileId, source: { map: { path: tileMapPath } },
  properties: ["StepSound_1", "StepSound_2", "StepSound_3"], sounds: [waveRow("stepsound.wood.wood_walk_01")],
  placements,
  limits: ["StepSound references are bound per placement as authored; automatic surface footstep playback is not established."], gaps: [] });

const omittedSlot = (field: string) => ({ status: "omitted", classDefault: { field, value: null, provenance: "ue-zero", declaringClass: "Engine.Actor" } });
const unresolvedSlot = { status: "unresolved", reference: "StepSound.Stone.missing", reason: "sound-identity-unresolved" };
const placementWithSlots = (slots: unknown[], sounds: (string | null)[] = ["stepsound.wood.wood_walk_01", null, null]) =>
  ({ placementId: "interlude:00_00.StaticMeshActor930", sounds, slots });
const loadPlacementAudio = async (placements: Record<string, unknown>[]) => {
  tileAudioStore([placementManifest(undefined, placements)]);
  return loadNativeWorldAudio(await readNativeWorldAudioRecords(signal()), signal());
};

function fixtureTileManifestRekeyedTo(tileId: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(readFixtureTileFiles().tile.bytes).replaceAll(fixtureTileId, tileId)) as Record<string, unknown>;
}

function tileAudioStore(manifests: readonly Record<string, unknown>[], tileId = fixtureTileId) {
  const responses = new Map<string, Uint8Array>();
  const tile = fixtureTileManifestRekeyedTo(tileId);
  tile.resources = manifests.map(manifest => {
    const bytes = jsonBytes(manifest), manifestSha256 = sha256Hex(bytes), folder = `/l2/world-audio/${manifestSha256}`;
    responses.set(`${folder}/manifest.json`, bytes).set(`${folder}/audio/${waveSha256}.wav`, wave).set(`${folder}/audio/${oggSha256}.ogg`, ogg)
      .set(`${folder}/derived/${aacSha256}.m4a`, aac);
    return { kind: "world-audio", manifest: `${folder}/manifest.json`, manifestSha256, manifestBytes: bytes.byteLength };
  });
  const tileBytes = jsonBytes(tile), tileSha256 = sha256Hex(tileBytes), tilePath = `/l2/tiles/${tileSha256}/tile.json`;
  responses.set(tilePath, tileBytes).set("/l2/catalog.json", jsonBytes({ schemaVersion: 1, models: [], worldAudio: [{ id: "catalog-ambience" }],
    tiles: [{ id: tileId, manifest: tilePath, manifestSha256: tileSha256, manifestBytes: tileBytes.byteLength }] }));
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const value = responses.get(url);
    return new Response(value?.slice().buffer ?? "missing", { status: value ? 200 : 404 });
  }));
  vi.stubGlobal("location", { search: `?map=${tileId}`, protocol: "http:" });
  return (tile.resources as { manifestSha256: string }[]).map(resource => resource.manifestSha256);
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("selected tile world-audio records", () => {
  it("reads the sandbox start tile 20_20 when the URL names no map, never the catalog world-audio slice", async () => {
    const [ambienceSha256] = tileAudioStore([ambienceManifest(sandboxStartTileId)], sandboxStartTileId);
    const startTileRecords = { tileId: "20_20", records: [{ id: `tile:20_20:${ambienceSha256}`, kind: "world-audio",
      manifest: `/l2/world-audio/${ambienceSha256}/manifest.json`, manifestSha256: ambienceSha256, manifestBytes: expect.any(Number) }] };
    expect(await readSelectedTileWorldAudioRecords({ search: "" }, signal())).toEqual(startTileRecords);
    vi.stubGlobal("location", { search: "", protocol: "http:" });
    const records = await readNativeWorldAudioRecords(signal());
    expect(records).toEqual(startTileRecords);
    expect((await loadNativeWorldAudio(records, signal())).ambience).toMatchObject({ emitters: [{ id: "00_00.AmbientSoundObject1" }] });
  });

  it("lists the tile manifest's world-audio resources as loader records", async () => {
    tileAudioStore([ambienceManifest(), musicManifest()]);
    const selected = await readNativeWorldAudioRecords(signal());
    expect(selected.tileId).toBe(fixtureTileId);
    expect(selected.records).toHaveLength(2);
    expect(selected.records[0]).toMatchObject({ kind: "world-audio", manifest: expect.stringMatching(/^\/l2\/world-audio\/[a-f0-9]{64}\/manifest\.json$/) });
  });
});

describe("tile world-audio loading", () => {
  it("dispatches each world-audio record by its fetched manifest kind", async () => {
    tileAudioStore([ambienceManifest(), musicManifest(), placementManifest()]);
    const loaded = await loadNativeWorldAudio(await readNativeWorldAudioRecords(signal()), signal());
    expect(loaded.silentReason).toBeNull();
    expect(loaded.manifests).toHaveLength(3);
    expect(loaded.ambience).toMatchObject({ sourceMap: tileMapPath, emitters: [{ id: "00_00.AmbientSoundObject1" }] });
    expect(loaded.music).toMatchObject({ sourceMap: tileMapPath, volumes: [{ object: "00_00.MusicVolume0", tracks: ["music:D03_F"] }] });
    expect([...await loaded.music!.fetchTrack("music:D03_F", "original", signal())]).toEqual([...ogg]);
  });

  it("parses placement audio into placements with bound sound keys and pinned WAV files", async () => {
    tileAudioStore([placementManifest()]);
    const loaded = await loadNativeWorldAudio(await readNativeWorldAudioRecords(signal()), signal());
    const placementAudio = loaded.placementAudio!;
    expect(placementAudio).toMatchObject({ sourceMap: tileMapPath, properties: ["StepSound_1", "StepSound_2", "StepSound_3"],
      placements: [{ placementId: "interlude:00_00.StaticMeshActor930", sounds: ["stepsound.wood.wood_walk_01", null, null], slots: null }],
      slotStatusGap: placementSlotStatusesAbsentReason });
    expect(placementAudio.sounds.get("stepsound.wood.wood_walk_01")).toMatchObject({ file: `audio/${waveSha256}.wav`, sha256: waveSha256 });
    expect([...await placementAudio.fetchSound("stepsound.wood.wood_walk_01", signal())]).toEqual([...wave]);
    expect([loaded.music, loaded.ambience]).toEqual([null, null]);
  });

  it("keeps a declared null, an omitted slot and an unresolved slot distinct while the declared sound stays bound", async () => {
    const declaredNullAndOmitted = placementWithSlots([{ status: "source-declared" }, { status: "explicit-null" }, omittedSlot("StepSound_3")]);
    const unresolved = { ...placementWithSlots([{ status: "explicit-null" }, unresolvedSlot, omittedSlot("StepSound_3")], [null, null, null]),
      placementId: "interlude:00_00.StaticMeshActor931" };
    const placementAudio = (await loadPlacementAudio([declaredNullAndOmitted, unresolved])).placementAudio!;
    expect(placementAudio.slotStatusGap).toBeNull();
    expect(placementAudio.placements.map(placement => placement.sounds)).toEqual([["stepsound.wood.wood_walk_01", null, null], [null, null, null]]);
    expect(placementAudio.placements.map(placement => placement.slots)).toEqual([
      [{ status: "source-declared" }, { status: "explicit-null" }, omittedSlot("StepSound_3")],
      [{ status: "explicit-null" }, unresolvedSlot, omittedSlot("StepSound_3")]]);
  });

  it("refuses a malformed slot status, partial slot statuses and a slot that disagrees with its bound sound or property or names an unknown class default provenance", async () => {
    await expect(loadPlacementAudio([placementWithSlots([{ status: "source-declared" }, { status: "declared-null" }, { status: "explicit-null" }])]))
      .rejects.toThrow("invalid placement slot status");
    await expect(loadPlacementAudio([placementWithSlots([{ status: "source-declared" }, { status: "explicit-null" }])]))
      .rejects.toThrow("placement slots differ from the properties");
    await expect(loadPlacementAudio([placementWithSlots([{ status: "explicit-null" }, { status: "explicit-null" }, { status: "explicit-null" }])]))
      .rejects.toThrow("differs from its bound sound");
    await expect(loadPlacementAudio([placementWithSlots([{ status: "source-declared" }, { status: "explicit-null", reference: null }, { status: "explicit-null" }])]))
      .rejects.toThrow("invalid placement slot fields");
    await expect(loadPlacementAudio([placementWithSlots([{ status: "source-declared" }, omittedSlot("StepSound_1"), { status: "explicit-null" }])]))
      .rejects.toThrow("class default differs from its property");
    const guessedProvenanceSlot = { status: "omitted", classDefault: { ...omittedSlot("StepSound_2").classDefault, provenance: "guessed" } };
    await expect(loadPlacementAudio([placementWithSlots([{ status: "source-declared" }, guessedProvenanceSlot, { status: "explicit-null" }])]))
      .rejects.toThrow("invalid placement slot class default provenance");
    await expect(loadPlacementAudio([placementWithSlots([{ status: "source-declared" }, { status: "unresolved", reference: null }, { status: "explicit-null" }])]))
      .rejects.toThrow("invalid placement slot fields");
    await expect(loadPlacementAudio([placementWithSlots([{ status: "source-declared" }, { status: "explicit-null" }, { status: "explicit-null" }]),
      { placementId: "interlude:00_00.StaticMeshActor931", sounds: [null, null, null] }])).rejects.toThrow("placement slot statuses are partial");
  });

  it("loads a selected tile without world-audio resources as silent with its reason", async () => {
    tileAudioStore([]);
    expect(await loadNativeWorldAudio(await readNativeWorldAudioRecords(signal()), signal()))
      .toEqual({ music: null, ambience: null, placementAudio: null, manifests: [], silentReason: noTileAudioResourcesReason });
  });

  it("tells the sheet that a tile without music is outside every MusicVolume, silent, with default music unresolved", async () => {
    tileAudioStore([]);
    const loaded = await loadNativeWorldAudio(await readNativeWorldAudioRecords(signal()), signal());
    vi.stubGlobal("document", minimalFakeDocument);
    const { makeContext } = fakeMixerContext();
    const host = new MinimalFakeDomElement("DIV");
    const controls = attachWorldAudioControls(host as unknown as HTMLElement, new WorldAudioMixer({ makeContext }), { isVisible: () => true });
    controls.setWorldAudio({ music: null, ambience: null, placementAudio: loaded.placementAudio, silentReason: loaded.silentReason, failure: null });
    expect(host.byTestId("world-music-now-playing").textContent)
      .toBe("No MusicVolume music loaded (no tile audio resources): outside every MusicVolume, silent; default music unresolved.");
    expect(host.byTestId("world-ambience-nearby").textContent).toBe("No AmbientSoundObject ambience loaded (no tile audio resources).");
    expect(host.byTestId("world-placement-audio").textContent).toBe("No StepSound placement audio loaded.");
    controls.dispose();
  });

  it("refuses an unknown manifest kind, an unbound placement sound and a manifest of another tile", async () => {
    tileAudioStore([{ ...placementManifest(), kind: "native-tile-unknown-audio" }]);
    await expect(loadNativeWorldAudio(await readNativeWorldAudioRecords(signal()), signal())).rejects.toThrow("unsupported bundle kind");
    tileAudioStore([placementManifest(["stepsound.wood.missing", null, null])]);
    await expect(loadNativeWorldAudio(await readNativeWorldAudioRecords(signal()), signal())).rejects.toThrow("unknown placement sound");
    tileAudioStore([placementManifest(["stepsound.wood.wood_walk_01"])]);
    await expect(loadNativeWorldAudio(await readNativeWorldAudioRecords(signal()), signal())).rejects.toThrow("unknown placement sound");
    tileAudioStore([ambienceManifest("20_21")]);
    await expect(loadNativeWorldAudio(await readNativeWorldAudioRecords(signal()), signal())).rejects.toThrow("manifest tile differs");
  });
});
