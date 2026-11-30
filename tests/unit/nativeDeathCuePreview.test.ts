import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { readAssetPackage, sha256, type AssetPackage } from "../../src/assets/package/readAssetPackage";
import { copyAssetPackage } from "./support/copyAssetPackage";
import { createNativeActionCuePreview, type NativeActionCuePreview } from "../../src/audio/nativeActionCuePreview";
import type { WorldAudioPlaybackReceipt } from "../../src/audio/WorldAudioMixer";
import type { NativeActorClock } from "../../src/assets/native/NativeActor";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import type { WorldEntity } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";

const fighterHash = "678067311414990c82307a045f01b3da0cb083d2075ed927c83372ca647bd2d5";
const fighterPath = `public/l2/${fighterHash}/asset.l2asset`;
const fighterId = "human-male-fighter:0";
const deathDurationSeconds = 51 / 15;
const fighterTimes = [0.006666667060926557, 0.686666676402092, 1.3866665840148926, 2.4666667222976684];
function mixer() {
  let accepting = true, serial = 0;
  return { register: vi.fn<(key: string, bytes: Uint8Array) => void>(), stopOwner: vi.fn<(owner: string) => void>(),
    play: vi.fn((key: string, owner: string, offsetSeconds = 0): WorldAudioPlaybackReceipt | null => accepting ?
      { id: ++serial, key, owner, offsetSeconds, contextTime: 10, durationSeconds: 4 } : null),
    accept(value: boolean) { accepting = value; } };
}
function clock(elapsedSeconds: number, extra: Partial<NativeActorClock> = {}): NativeActorClock {
  return { clip: "Death_MFighter", mode: "once", elapsedSeconds, durationSeconds: deathDurationSeconds,
    playing: elapsedSeconds < deathDurationSeconds, completed: elapsedSeconds >= deathDurationSeconds, ...extra };
}
const previews: NativeActionCuePreview[] = [];
afterEach(() => { for (const preview of previews) preview.dispose(); previews.length = 0; vi.restoreAllMocks(); });

describe.skipIf(!existsSync(fighterPath))("pinned native action cue sources and clock", () => {
  let fighter: AssetPackage;
  beforeAll(async () => {
    const bytes = new Uint8Array(readFileSync(fighterPath));
    expect(await sha256(bytes)).toBe(fighterHash);
    fighter = await readAssetPackage(bytes);
  });
  async function setup(fighterAsset = fighter) {
    const output = mixer();
    const preview = await createNativeActionCuePreview(new Map([[fighterId, fighterAsset]]), output, { activeCatalogIds: [fighterId] });
    previews.push(preview); return { preview, output };
  }

  it("admits four pinned death cues, registers each payload once, and retains the surprising fighter identity", async () => {
    const { preview, output } = await setup();
    expect(preview.inspection()).toMatchObject({ available: 4, diagnostics: [], nativeBackendVerified: false, policy: "source-cue-preview" });
    expect(output.register).toHaveBeenCalledTimes(4);
    const player = preview.bindActor("fighter", fighter); player.start(clock(0));
    let prior = 0;
    for (const time of fighterTimes) { player.advance(clock(prior), clock(time)); prior = time; }
    expect(output.play).toHaveBeenCalledTimes(4);
    expect(preview.inspection().recent.map(cue => cue.sourceTimeSeconds)).toEqual(fighterTimes);
    expect(preview.inspection().recent[1]?.sound).toBe("MonSound2.heltor_silenos.h_silenos_wait_alt_1");
    expect(preview.inspection().recent.every(cue => cue.offsetSeconds === 0)).toBe(true);
    preview.bindActor("second-fighter", fighter); expect(output.register).toHaveBeenCalledTimes(4);
  });

  it("dispatches every cue crossed on the final playing tick even though the new clock is complete", async () => {
    const { preview, output } = await setup(), player = preview.bindActor("fighter", fighter);
    player.start(clock(0)); player.advance(clock(0), clock(deathDurationSeconds));
    expect(output.play).toHaveBeenCalledTimes(4);
    expect(output.play.mock.calls[0]?.[2]).toBe(deathDurationSeconds - fighterTimes[0]!);
    player.advance(clock(deathDurationSeconds), clock(deathDurationSeconds)); expect(output.play).toHaveBeenCalledTimes(4);
  });

  it("consumes locked/paused output events without replaying them on later unlock", async () => {
    const { preview, output } = await setup(), player = preview.bindActor("fighter", fighter);
    output.accept(false); player.start(clock(0)); player.advance(clock(0), clock(.05));
    expect(preview.inspection()).toMatchObject({ played: 0, dropped: 1 });
    output.accept(true); player.advance(clock(.05), clock(.1)); expect(output.play).toHaveBeenCalledTimes(1);
    player.start(clock(0)); player.advance(clock(0), clock(.05));
    expect(preview.inspection()).toMatchObject({ played: 1, dropped: 1 });
    expect(preview.inspection().recent.map(cue => cue.generation)).toEqual([1, 2]);
  });

  it("does not dispatch a seek while the actor is paused or replay its missed cues", async () => {
    const { preview, output } = await setup(), player = preview.bindActor("fighter", fighter);
    player.start(clock(0)); player.advance(clock(0, { playing: false }), clock(.1, { playing: false }));
    expect(output.play).not.toHaveBeenCalled(); expect(preview.inspection().dropped).toBe(1);
    player.advance(clock(.1), clock(.2)); expect(output.play).not.toHaveBeenCalled();
  });

  it("ends an explicit interruption, retriggers in a new generation and uses independent owners", async () => {
    const { preview, output } = await setup(), first = preview.bindActor("one", fighter), second = preview.bindActor("two", fighter);
    first.start(clock(0)); second.start(clock(0));
    first.advance(clock(0), clock(.05)); second.advance(clock(0), clock(.05));
    const firstOwner = output.play.mock.calls[0]![1], secondOwner = output.play.mock.calls[1]![1];
    expect(firstOwner).not.toBe(secondOwner); output.stopOwner.mockClear();
    first.start(clock(0, { clip: "Wait_Hand_MFighter", mode: "loop" }));
    expect(output.stopOwner).toHaveBeenCalledExactlyOnceWith(firstOwner);
    first.start(clock(0)); first.advance(clock(0), clock(.05));
    expect(preview.inspection().recent.at(-1)?.generation).toBe(3);
    first.dispose(); second.dispose(); expect(preview.inspection().activeOwners).toBe(0);
  });

  it("rejects loop mode, duration changes and silent backward seeks without wrapping at the end", async () => {
    const { preview, output } = await setup(), player = preview.bindActor("fighter", fighter);
    player.start(clock(0, { mode: "loop" })); player.advance(clock(0, { mode: "loop" }), clock(10, { mode: "loop" }));
    player.start(clock(0, { durationSeconds: 4 })); player.advance(clock(0), clock(.1));
    expect(output.play).not.toHaveBeenCalled();
    player.start(clock(0)); player.advance(clock(0), clock(.004)); player.advance(clock(.004), clock(.002));
    player.advance(clock(.002), clock(.1)); expect(output.play).not.toHaveBeenCalled();
  });

  it("stops all owned voices on disposal and never accepts work afterward", async () => {
    const { preview, output } = await setup(), player = preview.bindActor("fighter", fighter);
    player.start(clock(0)); player.advance(clock(0), clock(.05)); output.stopOwner.mockClear();
    preview.dispose(); preview.dispose(); expect(output.stopOwner).toHaveBeenCalledTimes(1);
    player.start(clock(0)); player.advance(clock(0), clock(.05));
    const late = preview.bindActor("late", fighter); late.start(clock(0)); late.advance(clock(0), clock(.05));
    expect(output.play).toHaveBeenCalledTimes(1); expect(preview.inspection()).toMatchObject({ activeOwners: 0, disposed: true });
  });

  it.each(["object", "sha256"] as const)("rejects source %s mismatches instead of guessing by appearance", async field => {
    const corrupt = copyAssetPackage(fighter); corrupt.manifest.source[field] = "changed";
    const { preview, output } = await setup(corrupt);
    expect(preview.inspection()).toMatchObject({ available: 0, diagnostics: ["Death_MFighter", "Atk01_Hand_MFighter"].map(clip =>
      expect.objectContaining({ clip, reason: "Source asset identity mismatch" })) });
    expect(output.register).not.toHaveBeenCalled();
  });

  it.each(["timeSeconds", "sound", "animationSet", "type"])("rejects a changed %s tuple without suppressing other verified cues", async field => {
    const corrupt = copyAssetPackage(fighter), event = corrupt.manifest.animationEvents!.find(value =>
      (value as Record<string, unknown>).object === "Fighter.AnimNotify_Sound757") as Record<string, unknown>;
    event[field] = field === "timeSeconds" ? .7 : "changed";
    const { preview } = await setup(corrupt);
    expect(preview.inspection()).toMatchObject({ available: 3, diagnostics: [expect.objectContaining({ notify: "Fighter.AnimNotify_Sound757", reason: "Source notification tuple mismatch" })] });
  });

  it("rejects missing, duplicate and altered payloads with explicit diagnostics", async () => {
    const corrupt = copyAssetPackage(fighter), events = corrupt.manifest.animationEvents!;
    const first = events.findIndex(value => (value as Record<string, unknown>).object === "Fighter.AnimNotify_Sound756");
    events.splice(first, 1);
    events.push(events.find(value => (value as Record<string, unknown>).object === "Fighter.AnimNotify_Sound757"));
    const file = "audio/chrsound.Character_Public.Death_Fall_Knee.wav";
    const bytes = corrupt.files.get(file)!.slice(); bytes[bytes.length - 1]! ^= 1; (corrupt.files as Map<string, Uint8Array>).set(file, bytes);
    const { preview } = await setup(corrupt);
    expect(preview.inspection().available).toBe(1);
    expect(preview.inspection().diagnostics.map(item => item.reason)).toEqual([
      "Missing or ambiguous source notification", "Missing or ambiguous source notification", `File identity mismatch: ${file}`,
    ]);
  });

  it("rejects changed UAX provenance even when its file hash is internally consistent", async () => {
    const corrupt = copyAssetPackage(fighter), path = "provenance.json";
    const doc = JSON.parse(new TextDecoder().decode(corrupt.files.get(path)));
    doc.metadata.eventAudio["ChrSound.MHFighter_Basic_Action.MHFighter_Death"].sourceSha256 = "0".repeat(64);
    const bytes = new TextEncoder().encode(JSON.stringify(doc)); (corrupt.files as Map<string, Uint8Array>).set(path, bytes);
    Object.assign(corrupt.manifest.files.find(file => file.path === path)!, { bytes: bytes.length, sha256: await sha256(bytes) });
    const { preview } = await setup(corrupt);
    expect(preview.inspection()).toMatchObject({ available: 3, diagnostics: [expect.objectContaining({ reason: "Source audio provenance mismatch" })] });
  });

  it("does not bind a different asset instance by copied ID, and reports absent catalog entries", async () => {
    const { preview, output } = await setup(), player = preview.bindActor("unsupported", copyAssetPackage(fighter));
    player.start(clock(0)); player.advance(clock(0), clock(.1)); expect(output.play).not.toHaveBeenCalled();
    expect(preview.inspection().diagnostics.at(-1)?.reason).toMatch(/No verified .*cue source/);
    const empty = await createNativeActionCuePreview(new Map(), output, { activeCatalogIds: [fighterId] }); previews.push(empty);
    expect(empty.inspection().available).toBe(0); expect(empty.inspection().diagnostics).toHaveLength(2);
  });
});

describe("native visual audio lifecycle (original synthetic geometry)", () => {
  it("forwards attack retriggers and the existing completion-to-idle interruption to one base audio owner", async () => {
    const engine = new NullEngine(), scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    const cues = { start: vi.fn(), advance: vi.fn(), dispose: vi.fn() };
    const preview = { bindActor: vi.fn(() => cues) } as unknown as NativeActionCuePreview;
    const entity: WorldEntity = { id: "attack-fixture", kind: "monster", displayName: "Fixture", appearanceId: "fixture",
      health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
    const visual = nativeCharacterFactory(new Map([["fixture", { asset: await nativeVisualFixture(), clips: nativeVisualClips }]]), itemlessEquippedItemSource, unlistedActorMaterialPrograms, preview)(scene, entity);
    try {
      await visual.ready; cues.start.mockClear();
      visual.animation.setState("attack"); visual.animation.update(.5);
      expect(cues.start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ clip: nativeVisualClips.attack, elapsedSeconds: 0, mode: "once" }));
      visual.animation.setState("attack", true); visual.animation.update(2);
      expect(cues.advance.mock.calls.at(-1)).toEqual([
        expect.objectContaining({ clip: nativeVisualClips.attack, elapsedSeconds: 0, playing: true }),
        expect.objectContaining({ clip: nativeVisualClips.attack, elapsedSeconds: 2, completed: true }),
      ]);
      expect(cues.start.mock.calls.map(([state]) => state.clip)).toEqual([nativeVisualClips.attack, nativeVisualClips.attack, nativeVisualClips.idle]);
      expect(preview.bindActor).toHaveBeenCalledTimes(1);
    } finally { visual.dispose(); scene.dispose(); engine.dispose(); }
    expect(cues.dispose).toHaveBeenCalledTimes(1);
  });

  it("binds once, advances the base clock after pose update, preserves natural death, and disposes", async () => {
    const engine = new NullEngine(), scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    const cues = { start: vi.fn(), advance: vi.fn(), dispose: vi.fn() };
    const preview = { bindActor: vi.fn(() => cues) } as unknown as NativeActionCuePreview;
    const entity: WorldEntity = { id: "audio-fixture", kind: "local-player", displayName: "Fixture", appearanceId: "fixture",
      health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
    const asset = await nativeVisualFixture(), item = await nativeVisualFixture({ parts: ["Upper"], material: "replacement" });
    const visual = nativeCharacterFactory(new Map([["fixture", { asset, clips: nativeVisualClips, upperItems: new Map([[22, item]]) }]]), itemlessEquippedItemSource, unlistedActorMaterialPrograms, preview)(scene, entity);
    try {
      await visual.ready;
      visual.setEntity({ ...entity, health: 0 });
      expect(cues.start.mock.calls.at(-1)?.[0]).toMatchObject({ clip: nativeVisualClips.death, elapsedSeconds: 0, mode: "once" });
      visual.animation.update(2);
      expect(cues.advance.mock.calls.at(-1)).toEqual([
        expect.objectContaining({ elapsedSeconds: 0, playing: true }), expect.objectContaining({ elapsedSeconds: 2, completed: true, playing: false }),
      ]);
      expect(cues.start.mock.calls.at(-1)?.[0].clip).toBe(nativeVisualClips.death);
      visual.setEntity({ ...entity, health: 0, equipment: { upper: 22 } });
      await vi.waitFor(() => expect(scene.materials.some(material => material.name === "replacement:Upper")).toBe(true));
      expect(preview.bindActor).toHaveBeenCalledTimes(1);
      visual.setEntity(entity); expect(cues.start.mock.calls.at(-1)?.[0].clip).toBe(nativeVisualClips.idle);
      visual.dispose(); expect(cues.dispose).toHaveBeenCalled();
    } finally { visual.dispose(); scene.dispose(); engine.dispose(); }
  });

  it("releases the bound owner when initial equipment fails before publication", async () => {
    const engine = new NullEngine(), scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    const cues = { start: vi.fn(), advance: vi.fn(), dispose: vi.fn() };
    const preview = { bindActor: vi.fn(() => cues) } as unknown as NativeActionCuePreview;
    const entity: WorldEntity = { id: "failed", kind: "local-player", displayName: "Fixture", appearanceId: "fixture", equipment: { upper: 999 },
      health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
    const visual = nativeCharacterFactory(new Map([["fixture", { asset: await nativeVisualFixture(), clips: nativeVisualClips }]]), itemlessEquippedItemSource, unlistedActorMaterialPrograms, preview)(scene, entity);
    try {
      await expect(visual.ready).rejects.toThrow("no verified upper-body binding");
      expect(cues.dispose).toHaveBeenCalledOnce(); expect(scene.meshes).toHaveLength(0);
    } finally { visual.dispose(); scene.dispose(); engine.dispose(); }
  });
});
