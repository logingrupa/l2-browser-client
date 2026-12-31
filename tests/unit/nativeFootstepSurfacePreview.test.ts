import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import type { NativeActorClock, NativeActorFiredNotify } from "../../src/assets/native/nativeActorChannelZero";
import type { WorldAudioVoice, WorldAudioVoiceOptions } from "../../src/audio/WorldAudioMixer";
import {
  FOOTSTEP_SURFACES, type FootstepSurfaceId, type StepSoundClip, type StepSoundLibrary, type StepSoundSurface,
} from "../../src/audio/footstepSurfaces";
import type { FootstepNotifyContext } from "../../src/audio/nativeFootstepNotifyRule";
import {
  createNativeFootstepPreview, NATIVE_FOOTSTEP_WORLD_DEFAULT, type NativeFootstepDefinition, type NativeFootstepPreview,
  type NativeFootstepPreviewOptions, type NativeFootstepSurfaceSelection,
} from "../../src/audio/nativeFootstepPreview";
import { nativeAudioSubsystemSoundVolume } from "../../src/audio/nativeAudioSubsystemSoundVolume";
import { nativePlaySoundGain } from "../../src/audio/nativePlaySoundGain";
import { moveByteOfTestGait, servedFootstepRadius, servedFootstepVolume, syntheticFootstepBanks, syntheticFootstepNotifyRow, terrainFootstepContext } from "../fixtures/footstepNotifyFixture";
import { footstepVoiceMixer } from "../support/footstepVoiceMixer";
import { firedNotifyOf, nativeActorClockOf } from "./support/nativeActorClockFixture";

const asset = { manifest: { id: "synthetic:human", kind: "model" }, files: new Map() } as unknown as AssetPackage;
const clip = (object: string): StepSoundClip => ({ key: `native-stepsound:${object}`, object, dependencyId: `id:${object}`, sha256: "0".repeat(64), durationSeconds: .5 });
const waterSurfaces: ReadonlySet<FootstepSurfaceId> = new Set(["Water_Shalow", "Water_Deep"]);
function library(): StepSoundLibrary {
  const surfaces = new Map<FootstepSurfaceId, StepSoundSurface>();
  for (const id of FOOTSTEP_SURFACES) {
    const water = waterSurfaces.has(id), count = id === "Stone" ? 2 : 3;
    const walk = Array.from({ length: count }, (_, i) => clip(water ? `stepsound.water.${id}_0${i + 1}` : `stepsound.${id}.${id}_Walk_0${i + 1}`));
    const run = water ? walk : Array.from({ length: count }, (_, i) => clip(`stepsound.${id}.${id}_Run_0${i + 1}`));
    surfaces.set(id, { id, label: id, group: water ? "water" : id, gaitSplit: !water, walk, run });
  }
  return { manifestSha256: "a".repeat(64), packageSha256: "b".repeat(64), soundCount: 93, surfaces,
    events: { Water_In: clip("stepsound.water.Water_In"), Water_Out: clip("stepsound.water.Water_Out") },
    boots: [1, 2, 3].map(i => clip(`stepsound.noise_boots.noise_0${i}`)), placements: new Map(), sectionManifestSha256: null };
}
const bankGroups = {
  DefaultWalkSound: "Default.Default_Walk", DefaultRunSound: "Default.Default_Run", GrassWalkSound: "Grass.Grass_Walk", GrassRunSound: "Grass.Grass_Run",
  WaterWalkSound: "water.Water_Shalow", WaterRunSound: "water.Water_Shalow", DefaultActorWalkSound: "Stone_Hard.Stone_Hard_Walk", DefaultActorRunSound: "Stone_Hard.Stone_Hard_Run",
} as const;
const notifyRow = syntheticFootstepNotifyRow(syntheticFootstepBanks((property, slot) => `StepSound.${bankGroups[property]}_0${slot + 1}`));
const definitions: NativeFootstepDefinition[] = [
  { asset, clip: "Run", durationSeconds: 1, gait: "run", events: [{ ordinal: 4, notify: "N.Run0", timeSeconds: .25, notifyRow }, { ordinal: 7, notify: "N.Run1", timeSeconds: .75, notifyRow }] },
  { asset, clip: "Walk", durationSeconds: 2, gait: "walk", events: [{ ordinal: 12, notify: "N.Walk0", timeSeconds: .5, notifyRow }] },
];
const clock = (elapsedSeconds: number, firedNotifies: readonly NativeActorFiredNotify[] = [], clipName = "Run"): NativeActorClock =>
  nativeActorClockOf(clipName, elapsedSeconds, clipName === "Walk" ? 2 : 1, "loop", firedNotifies);
const runFired = (eventOrdinal: 4 | 7, elapsedSeconds: number) => firedNotifyOf("Run", eventOrdinal, elapsedSeconds);
const walkFired = (elapsedSeconds: number) => firedNotifyOf("Walk", 12, elapsedSeconds);
function mixer() {
  let accept = true;
  return { ...footstepVoiceMixer(() => accept), setAccept(value: boolean) { accept = value; } };
}
const previews: NativeFootstepPreview[] = [];
const contextFor = (patch: Partial<FootstepNotifyContext> = {}) =>
  (_owner: string, gait: "walk" | "run") => terrainFootstepContext({ moveByte: moveByteOfTestGait(gait), ...patch });
function setup(options: NativeFootstepPreviewOptions = {}) {
  const output = mixer(), preview = createNativeFootstepPreview(definitions, output,
    { stepSounds: library(), random: () => 0, appRand: () => 0, notifyContext: contextFor(), ...options });
  previews.push(preview);
  return { output, preview, player: preview.bindActor("local-player", asset) };
}
const set = (preview: NativeFootstepPreview, patch: Partial<NativeFootstepSurfaceSelection>) =>
  preview.setSurfaceSelection({ ...preview.surfaceSelection(), ...patch });
const keys = (output: ReturnType<typeof mixer>) => output.startVoice.mock.calls.map(call => call[0]);
afterEach(() => { for (const preview of previews.splice(0)) preview.dispose(); });

describe("Auto footsteps through the native notify rule", () => {
  it("defaults to off and accepts the world default Auto", () => {
    expect(setup().preview.inspection()).toMatchObject({ enabled: false, surfaceSelection: { mode: "off" }, bootsLayer: false,
      stepSounds: { sounds: 93, placements: 0 }, random: { appRand: "injected" } });
    expect(setup({ initialSelection: NATIVE_FOOTSTEP_WORLD_DEFAULT }).preview.surfaceSelection()).toEqual({ mode: "auto", surface: "Default", variation: "random" });
  });

  it("plays the Base StepSound_1 or StepSound_3, never StepSound_2, in both gaits", () => {
    const draws = [0, 2, 0, 0, 1, 0, 1, 0];
    const meshSlots = ["stepsound.Grass.Grass_Walk_01", "stepsound.Grass.Grass_Walk_02", "stepsound.Grass.Grass_Walk_03"] as const;
    const { output, preview, player } = setup({ appRand: () => draws.shift() ?? 0, initialSelection: NATIVE_FOOTSTEP_WORLD_DEFAULT,
      notifyContext: contextFor({ base: { kind: "actor", actor: "interlude:20_20.StaticMeshActor1910", stepSounds: meshSlots } }) });
    player.start(clock(0)); player.advance(clock(0), clock(.75, [runFired(4, .25), runFired(7, .75)]));
    player.start(clock(0, [], "Walk")); player.advance(clock(0, [], "Walk"), clock(.5, [walkFired(.5)], "Walk"));
    expect(keys(output)).toEqual(["native-stepsound:stepsound.Grass.Grass_Walk_01", "native-stepsound:stepsound.Grass.Grass_Walk_01",
      "native-stepsound:stepsound.Grass.Grass_Walk_03"]);
    expect(preview.inspection().recent.map(row => [row.gait, row.branch, row.context?.base])).toEqual([
      ["run", "base", "interlude:20_20.StaticMeshActor1910 (StepSound_1..3)"], ["run", "base", "interlude:20_20.StaticMeshActor1910 (StepSound_1..3)"],
      ["walk", "base", "interlude:20_20.StaticMeshActor1910 (StepSound_1..3)"]]);
  });

  it("plays DefaultActorWalkSound on a non-terrain Base without slots even while running", () => {
    const { output, preview, player } = setup({ initialSelection: NATIVE_FOOTSTEP_WORLD_DEFAULT,
      notifyContext: contextFor({ base: { kind: "actor", actor: "LevelInfo", stepSounds: null } }) });
    player.start(clock(0)); player.advance(clock(0), clock(.25, [runFired(4, .25)]));
    expect(keys(output)).toEqual(["native-stepsound:stepsound.Stone_Hard.Stone_Hard_Walk_01"]);
    expect(preview.latest()).toMatchObject({ gait: "run", branch: "actor-default", context: { moveByte: 1, base: "LevelInfo" } });
  });

  it("plays grass on terrain only for the local pawn with a deco count of at least 2 and keeps an unresolved count silent", () => {
    let patch: Partial<FootstepNotifyContext> = { decoGrassCount: 3 };
    const { output, preview, player } = setup({ notifyContext: (owner, gait) => contextFor(patch)(owner, gait), initialSelection: NATIVE_FOOTSTEP_WORLD_DEFAULT });
    player.start(clock(0)); player.advance(clock(0), clock(.25, [runFired(4, .25)]));
    patch = { decoGrassCount: 1 }; player.advance(clock(.25), clock(.75, [runFired(7, .75)]));
    patch = { decoGrassCount: 9, isLocalPawn: false }; player.advance(clock(.75), clock(1.25, [runFired(4, 1.25)]));
    patch = { decoGrassCount: null }; player.advance(clock(1.25), clock(1.75, [runFired(7, 1.75)]));
    expect(keys(output)).toEqual(["native-stepsound:stepsound.Grass.Grass_Run_01", "native-stepsound:stepsound.Default.Default_Run_01",
      "native-stepsound:stepsound.Default.Default_Run_01"]);
    expect(preview.inspection().recent.map(row => [row.branch, row.gaps])).toEqual([["grass", []], ["terrain-default", []], ["terrain-default", []],
      ["terrain-unresolved", ["grass count unresolved"]]]);
    expect(preview.latest()).toMatchObject({ reason: "context-unresolved", plays: [] });
  });

  it("takes walk/run from the movement state, not the playing clip", () => {
    let gait: "walk" | "run" = "walk";
    const { output, preview, player } = setup({ gait: () => gait, initialSelection: NATIVE_FOOTSTEP_WORLD_DEFAULT });
    player.start(clock(0)); player.advance(clock(0), clock(.25, [runFired(4, .25)]));
    gait = "run"; player.start(clock(0, [], "Walk")); player.advance(clock(0, [], "Walk"), clock(.5, [walkFired(.5)], "Walk"));
    expect(keys(output)).toEqual(["native-stepsound:stepsound.Default.Default_Walk_01", "native-stepsound:stepsound.Default.Default_Run_01"]);
    expect(preview.inspection().recent.map(row => [row.gait, row.gaitSource, row.clipGait])).toEqual([["walk", "movement-state", "run"], ["run", "movement-state", "walk"]]);
  });

  it("plays the water bank with foot water and a dry body and stays silent when both are water", () => {
    const water = { name: "WaterVolume2", water: true, stepVolume: false, stepSoundId: -1 };
    let patch: Partial<FootstepNotifyContext> = { footVolume: water };
    const { output, preview, player } = setup({ notifyContext: (owner, gait) => contextFor(patch)(owner, gait), initialSelection: NATIVE_FOOTSTEP_WORLD_DEFAULT });
    player.start(clock(0)); player.advance(clock(0), clock(.25, [runFired(4, .25)]));
    expect(preview.latest()).toMatchObject({ branch: "water", reason: "played" });
    patch = { footVolume: water, bodyVolume: water }; player.advance(clock(.25), clock(.75, [runFired(7, .75)]));
    expect(preview.latest()).toMatchObject({ branch: "water-silent", reason: "native-silent", plays: [] });
    expect(keys(output)).toEqual(["native-stepsound:stepsound.water.Water_Shalow_01"]);
  });

  it("plays boots first and keeps the chain going, and plays nothing after a rejected gate", () => {
    const boots = { itemId: 5590, tag: 1, itemSounds: ["StepSound.noise_boots.noise_01", "StepSound.noise_boots.noise_02", "StepSound.noise_boots.noise_03"] };
    const draws = [0, 1, 0, 99];
    const { output, preview, player } = setup({ appRand: () => draws.shift() ?? 0, initialSelection: NATIVE_FOOTSTEP_WORLD_DEFAULT,
      notifyContext: contextFor({ boots }) });
    player.start(clock(0)); player.advance(clock(0), clock(.25, [runFired(4, .25)]));
    expect(keys(output)).toEqual(["native-stepsound:stepsound.noise_boots.noise_02", "native-stepsound:stepsound.Default.Default_Run_01"]);
    expect(preview.latest()!.plays.map(play => play.layer)).toEqual(["boots", "surface"]);
    const gated = createNativeFootstepPreview([{ ...definitions[0]!, events: [{ ...definitions[0]!.events[0]!, notifyRow: { ...notifyRow, random: 5 } }] }], mixer(),
      { stepSounds: library(), appRand: () => 7, notifyContext: contextFor({ boots }), initialSelection: NATIVE_FOOTSTEP_WORLD_DEFAULT });
    previews.push(gated); const gatedPlayer = gated.bindActor("local-player", asset);
    gatedPlayer.start(clock(0)); gatedPlayer.advance(clock(0), clock(.25, [runFired(4, .25)]));
    expect(gated.latest()).toMatchObject({ branch: "gate-rejected", reason: "native-silent", plays: [], random: { value: 5 } });
  });

  it("plays at the pawn with the shared ALAudio PlaySound gain of the notify Volume and Radius, and without a listener at the same gain with no distance", () => {
    const voices: WorldAudioVoiceOptions[] = [];
    const output = { ...mixer(), startVoice: vi.fn((key: string, options: WorldAudioVoiceOptions): WorldAudioVoice | null => {
      voices.push(options);
      return { id: voices.length, key, owner: options.owner, bus: options.bus, loop: false, durationSeconds: .5, startedAt: 2,
        active: () => true, setGain() {}, setPosition() {}, stop() {} };
    }) };
    let listener: [number, number, number] | null = [1, 0, 0];
    const positions: Record<string, [number, number, number]> = { "local-player": [1, 0, 0], remote: [1, 0, 1.5] };
    const preview = createNativeFootstepPreview(definitions, output, { stepSounds: library(), appRand: () => 0, notifyContext: contextFor(),
      initialSelection: NATIVE_FOOTSTEP_WORLD_DEFAULT, spatial: { position: owner => positions[owner] ?? null, listener: () => listener, sourceUnitsPerMetre: 100 } });
    previews.push(preview);
    const local = preview.bindActor("local-player", asset), remote = preview.bindActor("remote", asset);
    local.start(clock(0)); local.advance(clock(0), clock(.25, [runFired(4, .25)]));
    expect(voices[0]).toMatchObject({ bus: "effects", position: [1, 0, 0] }); expect(voices[0]!.gain).toBe(nativePlaySoundGain(servedFootstepVolume, servedFootstepRadius, 0).gain);
    expect(voices[0]!.gain).toBeCloseTo(servedFootstepVolume / 255 * nativeAudioSubsystemSoundVolume.value, 12);
    expect(preview.latest()).toMatchObject({ reason: "played", plays: [{ spatial: { distanceUnits: 0 }, playback: { contextTime: 2 } }] });
    remote.start(clock(0)); remote.advance(clock(0), clock(.25, [runFired(4, .25)]));
    expect(voices[1]!.gain).toBe(nativePlaySoundGain(servedFootstepVolume, servedFootstepRadius, 150).gain);
    expect(preview.latest()!.plays[0]!.gain).toBe(Math.fround(servedFootstepVolume / 255));
    listener = null; local.advance(clock(.25), clock(.75, [runFired(7, .75)]));
    expect(output.play).not.toHaveBeenCalled(); expect(voices).toHaveLength(3);
    expect(voices[2]).not.toHaveProperty("position");
    expect(voices[2]!.gain).toBe(nativePlaySoundGain(servedFootstepVolume, servedFootstepRadius, null).gain);
    expect(preview.latest()).toMatchObject({ reason: "played", plays: [{ spatial: null }] });
  });

  it("keeps a notify with no Radius silent as radius-unresolved before any voice starts, with or without a listener", () => {
    const radiusUnresolved = [{ ...definitions[0]!, events: [{ ...definitions[0]!.events[0]!, notifyRow: { ...notifyRow, radius: 0 } }] }];
    for (const spatial of [undefined, { position: () => [0, 0, 0] as const, listener: () => [0, 0, 0] as const, sourceUnitsPerMetre: 100 }]) {
      const output = mixer();
      const preview = createNativeFootstepPreview(radiusUnresolved, output, { stepSounds: library(), appRand: () => 0, notifyContext: contextFor(),
        initialSelection: NATIVE_FOOTSTEP_WORLD_DEFAULT, ...(spatial ? { spatial } : {}) });
      previews.push(preview);
      const player = preview.bindActor("local-player", asset);
      player.start(clock(0)); player.advance(clock(0), clock(.25, [runFired(4, .25)]));
      expect(output.startVoice).not.toHaveBeenCalled(); expect(output.play).not.toHaveBeenCalled();
      expect(preview.latest()).toMatchObject({ reason: "radius-unresolved", accepted: false, gaps: ["gaudio-default-radius-unresolved"],
        plays: [{ radius: null, reason: "radius-unresolved", playback: null }] });
    }
  });
});

describe("Manual footsteps (all 16 surfaces)", () => {
  it("plays the chosen surface by gait with variations from the actual clips (Stone has two)", () => {
    const { output, preview, player } = setup(); set(preview, { mode: "manual", surface: "Grass", variation: 1 });
    player.start(clock(0)); player.advance(clock(0), clock(.25, [runFired(4, .25)]));
    player.start(clock(0, [], "Walk")); player.advance(clock(0, [], "Walk"), clock(.5, [walkFired(.5)], "Walk"));
    expect(keys(output)).toEqual(["native-stepsound:stepsound.Grass.Grass_Run_02", "native-stepsound:stepsound.Grass.Grass_Walk_02"]);
    set(preview, { surface: "Stone", variation: 2 }); player.start(clock(0)); player.advance(clock(0), clock(.25, [runFired(4, .25)]));
    expect(keys(output).at(-1)).toBe("native-stepsound:stepsound.Stone.Stone_Run_02"); expect(preview.latest()!.variationIndex).toBe(1);
    set(preview, { surface: "Water_Shalow", variation: 0 }); player.advance(clock(.25), clock(.75, [runFired(7, .75)]));
    expect(keys(output).at(-1)).toBe("native-stepsound:stepsound.water.Water_Shalow_01");
    expect(preview.latest()).toMatchObject({ branch: null, context: null, surface: "Water_Shalow" });
  });

  it("layers boot noise first only in Manual", () => {
    const { output, preview, player } = setup(); set(preview, { mode: "manual", surface: "Snow" }); preview.setBootsLayer(true);
    player.start(clock(0)); player.advance(clock(0), clock(.25, [runFired(4, .25)]));
    expect(keys(output)).toEqual(["native-stepsound:stepsound.noise_boots.noise_01", "native-stepsound:stepsound.Snow.Snow_Run_01"]);
    set(preview, { mode: "auto" }); player.advance(clock(.25), clock(.75, [runFired(7, .75)]));
    expect(keys(output).slice(2)).toEqual(["native-stepsound:stepsound.Default.Default_Run_01"]);
  });

  it("exposes water test actions and stops owned sources when the selection changes", () => {
    const { output, preview, player } = setup(); set(preview, { mode: "manual", surface: "Snow" });
    expect(preview.playWaterEvent("Water_Out")).toMatchObject({ key: "native-stepsound:stepsound.water.Water_Out" });
    expect(output.play).toHaveBeenCalledWith("native-stepsound:stepsound.water.Water_Out", "native-footstep:test-action");
    player.start(clock(0)); output.stopOwner.mockClear();
    set(preview, { surface: "Snow" }); expect(output.stopOwner).not.toHaveBeenCalled();
    set(preview, { surface: "Ice" }); expect(output.stopOwner).toHaveBeenCalledWith("native-footstep:1:local-player");
    const unstaged = createNativeFootstepPreview(definitions, mixer()); previews.push(unstaged);
    expect(unstaged.playWaterEvent("Water_In")).toBeNull();
    preview.dispose(); expect(preview.inspection()).toMatchObject({ disposed: true, enabled: false });
  });

  it("asks the notify context only in Auto, with the dispatch gait", () => {
    const notifyContext = vi.fn(contextFor());
    const { preview, player } = setup({ notifyContext, initialSelection: NATIVE_FOOTSTEP_WORLD_DEFAULT });
    player.start(clock(0)); player.advance(clock(0), clock(.25, [runFired(4, .25)])); set(preview, { mode: "manual" }); player.advance(clock(.25), clock(.75, [runFired(7, .75)]));
    expect(notifyContext.mock.calls).toEqual([["local-player", "run"]]);
  });
});
