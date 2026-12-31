import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { NativeActor, type NativeActorClock } from "../../src/assets/native/NativeActor";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import { createNativeFootstepPreview, NATIVE_FOOTSTEP_WORLD_DEFAULT, type NativeFootstepDefinition, type NativeFootstepEvent,
  type NativeFootstepPreview, type NativeFootstepPreviewOptions } from "../../src/audio/nativeFootstepPreview";
import { nativeVisualClips } from "../fixtures/nativeVisualFixture";
import { armorCharacterFixture, armorChestPartFixture } from "../fixtures/nativeArmorVisualFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { moveByteOfTestGait, syntheticFootstepBanks, syntheticFootstepNotifyRow, terrainFootstepContext } from "../fixtures/footstepNotifyFixture";
import { footstepVoiceMixer } from "../support/footstepVoiceMixer";
import { FootstepNotifyRowError } from "../../src/audio/nativeFootstepNotifyRule";

const asset = { manifest: { id: "synthetic:human", kind: "model" }, files: new Map() } as unknown as AssetPackage;
const banks = { ...syntheticFootstepBanks(), DefaultRunSound: ["def-run0", "def-run1", "def-run1"], DefaultWalkSound: ["def-walk0", "def-walk1", "def-walk2"],
  GrassRunSound: ["grass0", "grass1", "grass2"] };
const notifyRow = syntheticFootstepNotifyRow(banks);
const event = (ordinal: number, timeSeconds: number, notify = `Fixture.Footstep${ordinal}`): NativeFootstepEvent => ({ ordinal, timeSeconds, notify, notifyRow });
const definition = (events: readonly NativeFootstepEvent[] = [event(4, .25), event(7, .75)], patch: Partial<NativeFootstepDefinition> = {}): NativeFootstepDefinition =>
  ({ asset, clip: "Run", durationSeconds: 1, gait: "run", events, ...patch });
const clock = (elapsedSeconds: number, patch: Partial<NativeActorClock> = {}): NativeActorClock =>
  ({ clip: "Run", mode: "loop", elapsedSeconds, notifyElapsedSeconds: elapsedSeconds, durationSeconds: 1, playing: true, completed: false, ...patch });
function mixer(maxOffset = Infinity) {
  let state: "running" | "locked" | "muted" | "paused" = "running";
  return { ...footstepVoiceMixer((_key, _owner, offsetSeconds) => state === "running" && offsetSeconds <= maxOffset),
    setState(value: typeof state) { state = value; } };
}
const previews: NativeFootstepPreview[] = [];
function setup(definitions = [definition()], maxOffset = Infinity, options: NativeFootstepPreviewOptions = {}) {
  const output = mixer(maxOffset), preview = createNativeFootstepPreview(definitions, output, { random: () => 0,
    notifyContext: (_owner, gait) => terrainFootstepContext({ moveByte: moveByteOfTestGait(gait) }), soundKey: name => name, ...options });
  previews.push(preview);
  return { output, preview, player: preview.bindActor("human", definitions[0]!.asset) };
}
const select = (preview: NativeFootstepPreview) => preview.setSurfaceSelection(NATIVE_FOOTSTEP_WORLD_DEFAULT);
const off = (preview: NativeFootstepPreview) => preview.setSurfaceSelection({ ...NATIVE_FOOTSTEP_WORLD_DEFAULT, mode: "off" });
afterEach(() => { for (const preview of previews.splice(0)) preview.dispose(); vi.restoreAllMocks(); });

describe("original-notify footstep timing", () => {
  it("starts disabled and consumes off events without replay when enabled", () => {
    const { output, preview, player } = setup();
    expect(preview.inspection()).toMatchObject({ enabled: false, available: 2, played: 0, dropped: 0,
      policy: "native-footstep-notify-rule", attenuationStatus: "linear gain confirmed live in the offline viewer (fs3-q8 025d5475), OpenAL distance-model level calculated", surfaceSelection: { mode: "off" } });
    player.start(clock(0)); player.advance(clock(0), clock(.5));
    expect(output.startVoice).not.toHaveBeenCalled(); expect(preview.inspection().dropped).toBe(1);
    select(preview); player.advance(clock(0), clock(.6)); expect(output.startVoice).not.toHaveBeenCalled();
    player.advance(clock(.6), clock(.8)); expect(output.startVoice).toHaveBeenCalledTimes(1);
    expect(preview.inspection().recent.map(row => [row.ordinal, row.reason])).toEqual([[4, "disabled"], [7, "played"]]);
  });

  it("preserves exact source times, repeated notify ordinals and offsets", () => {
    const { output, preview, player } = setup([definition([event(3, .25, "Fixture.SameNotify"), event(8, .25, "Fixture.SameNotify")])]);
    select(preview); player.start(clock(0)); player.advance(clock(0), clock(.24)); expect(output.startVoice).not.toHaveBeenCalled();
    player.advance(clock(.24), clock(.3));
    expect(output.startVoice).toHaveBeenCalledTimes(2);
    expect(preview.inspection().recent.map(row => [row.ordinal, row.sourceTimeSeconds, row.occurrenceTimeSeconds, row.observedTimeSeconds]))
      .toEqual([[3, .25, .25, .3], [8, .25, .25, .3]]);
    for (const row of preview.inspection().recent) expect(row.offsetSeconds).toBeCloseTo(.05, 12);
    player.advance(clock(.24), clock(.3)); player.advance(clock(.3), clock(.3));
    expect(output.startVoice).toHaveBeenCalledTimes(2);
  });

  it("keeps zero/end boundary events distinct over loops and rejects overlapping duplicate intervals", () => {
    const { output, preview, player } = setup([definition([event(0, 0), event(1, .25), event(2, .75), event(3, 1)])]);
    select(preview); player.start(clock(0)); player.advance(clock(0), clock(0)); expect(output.startVoice).not.toHaveBeenCalled();
    player.advance(clock(0), clock(.1)); player.advance(clock(.1), clock(1));
    expect(preview.inspection().recent.map(row => [row.ordinal, row.occurrenceTimeSeconds])).toEqual([[0, 0], [1, .25], [2, .75], [0, 1], [3, 1]]);
    player.advance(clock(0), clock(1)); player.advance(clock(1), clock(1)); expect(output.startVoice).toHaveBeenCalledTimes(5);
    player.advance(clock(.75), clock(2)); expect(output.startVoice).toHaveBeenCalledTimes(9);
    expect(preview.inspection().recent.slice(5).map(row => [row.ordinal, row.occurrenceTimeSeconds])).toEqual([[1, 1.25], [2, 1.75], [0, 2], [3, 2]]);
  });

  it("bounds long-gap dispatch work while counting omitted/stale occurrences and retaining only recent receipts", () => {
    const { output, preview, player } = setup([definition([event(4, .25)])], .25);
    select(preview); player.start(clock(0)); player.advance(clock(0), clock(1_000_000.3));
    expect(output.startVoice).toHaveBeenCalledTimes(2);
    expect(preview.inspection()).toMatchObject({ played: 1, dropped: 1_000_000, skippedByCatchup: 999_999 });
    expect(preview.inspection().recent.map(row => row.occurrenceTimeSeconds)).toEqual([999_999.25, 1_000_000.25]);
    for (let i = 0; i < 70; i++) player.advance(clock(1_000_000.3 + i), clock(1_000_001.3 + i));
    expect(preview.inspection().recent).toHaveLength(64);
    expect(preview.inspection().played).toBe(71);
  });

  it.each(["locked", "muted", "paused"] as const)("consumes mixer-%s events without delayed replay", state => {
    const { output, preview, player } = setup(); select(preview); output.setState(state);
    player.start(clock(0)); player.advance(clock(0), clock(.5)); expect(preview.inspection()).toMatchObject({ played: 0, dropped: 1 });
    output.setState("running"); player.advance(clock(0), clock(.6)); expect(output.startVoice).toHaveBeenCalledTimes(1);
    player.advance(clock(.6), clock(.8)); expect(preview.inspection()).toMatchObject({ played: 1, dropped: 1 });
    expect(preview.inspection().recent.map(row => row.reason)).toEqual(["mixer-rejected", "played"]);
  });

  it("stops paused actors, consumes advancing paused clocks and keeps a frozen resume from duplicating events", () => {
    const { output, preview, player } = setup(); select(preview); player.start(clock(0));
    player.advance(clock(0), clock(.25)); expect(output.startVoice).toHaveBeenCalledTimes(1);
    const owner = output.startVoice.mock.calls[0]![1].owner; output.stopOwner.mockClear();
    player.advance(clock(.25), clock(.25, { playing: false })); expect(output.stopOwner).toHaveBeenCalledWith(owner);
    player.advance(clock(.25, { playing: false }), clock(.25)); expect(output.startVoice).toHaveBeenCalledTimes(1);
    player.advance(clock(.25), clock(.8, { playing: false })); expect(preview.inspection().recent.at(-1)?.reason).toBe("actor-paused");
    player.advance(clock(.8, { playing: false }), clock(.8)); player.advance(clock(.8), clock(1.25));
    expect(output.startVoice).toHaveBeenCalledTimes(2); expect(preview.inspection()).toMatchObject({ played: 2, dropped: 1 });
  });

  it("does not resurrect a zero-time onset paused at initial time zero", () => {
    const { output, preview, player } = setup([definition([event(0, 0)])]); select(preview); player.start(clock(0));
    player.advance(clock(0), clock(0, { playing: false })); player.advance(clock(0, { playing: false }), clock(0));
    player.advance(clock(0), clock(.1)); expect(output.startVoice).not.toHaveBeenCalled();
    player.advance(clock(.1), clock(1)); expect(output.startVoice).toHaveBeenCalledTimes(1);
    expect(preview.inspection().recent[0]?.occurrenceTimeSeconds).toBe(1);
  });

  it.each([
    { elapsedSeconds: NaN }, { elapsedSeconds: Infinity }, { elapsedSeconds: -1 }, { elapsedSeconds: 1e100 },
    { durationSeconds: 2 }, { mode: "once" as const }, { clip: "Other" }, { completed: true },
  ])("invalidates corrupt or mismatched clocks %j until explicit restart", patch => {
    const { output, preview, player } = setup(); select(preview); player.start(clock(0));
    player.advance(clock(0), clock(.1)); output.stopOwner.mockClear();
    player.advance(clock(.1), clock(.5, patch)); player.advance(clock(.5), clock(.8));
    expect(output.startVoice).not.toHaveBeenCalled(); expect(output.stopOwner).toHaveBeenCalledTimes(1); expect(preview.inspection().invalidClocks).toBe(1);
    player.start(clock(0)); player.advance(clock(0), clock(.25)); expect(output.startVoice).toHaveBeenCalledTimes(1);
  });

  it("rejects a backwards seek, reversed interval and nonfinite previous clock without replay", () => {
    for (const previous of [clock(.5), clock(2), clock(NaN)]) {
      const { output, preview, player } = setup(); select(preview); player.start(clock(0)); player.advance(clock(0), clock(.5));
      player.advance(previous, clock(.1)); player.advance(clock(.1), clock(.8));
      expect(output.startVoice).toHaveBeenCalledTimes(1); expect(preview.inspection().invalidClocks).toBe(1);
    }
  });

  it("consumes omitted callback gaps instead of replaying their cues and can bind mid-loop", () => {
    const { output, preview, player } = setup(); select(preview); player.start(clock(0)); player.advance(clock(.5), clock(.8));
    expect(preview.inspection()).toMatchObject({ skippedClockGap: 1, dropped: 1, played: 1 });
    expect(preview.inspection().recent[0]?.ordinal).toBe(7);
    player.start(clock(2.5)); player.advance(clock(2.5), clock(2.8));
    expect(output.startVoice).toHaveBeenCalledTimes(2); expect(preview.inspection().recent.at(-1)?.occurrenceTimeSeconds).toBe(2.75);
  });

  it("runs the notify rule with injected appRand draws and changes mode without resetting the clock", () => {
    const draws = [0, 1, 0, 2];
    const { output, preview, player } = setup([definition()], Infinity, { appRand: () => draws.shift() ?? 0 });
    select(preview); player.start(clock(0)); player.advance(clock(0), clock(.25));
    expect(output.startVoice.mock.calls[0]![0]).toBe("def-run1");
    const owner = output.startVoice.mock.calls[0]![1].owner; output.stopOwner.mockClear();
    preview.setSurfaceSelection({ mode: "manual", surface: "Grass", variation: 0 }); expect(output.stopOwner).toHaveBeenCalledExactlyOnceWith(owner);
    player.advance(clock(.25), clock(.75)); expect(preview.inspection().recent.at(-1)).toMatchObject({ mode: "manual", reason: "unresolved-selection" });
    select(preview); player.advance(clock(.75), clock(1.25));
    expect(output.startVoice.mock.calls[1]![0]).toBe("def-run1");
    expect(preview.inspection().recent.map(row => row.branch)).toEqual(["terrain-default", null, "terrain-default"]);
    expect(preview.inspection().recent.at(-1)).toMatchObject({ generation: 1, occurrenceTimeSeconds: 1.25, random: { value: 100 },
      context: { moveByte: 1, base: "TerrainInfo0", footVolume: "DefaultPhysicsVolume" } });
    off(preview); player.advance(clock(1.25), clock(1.75)); expect(preview.inspection().recent.at(-1)?.reason).toBe("disabled");
  });

  it("selects walk/run properties by the admitted clip and stops old sources on transitions/restarts", () => {
    const { output, preview, player } = setup([definition(), definition([event(12, .5)], { clip: "Walk", gait: "walk" })]);
    select(preview); player.start(clock(0)); player.advance(clock(0), clock(.25));
    const owner = output.startVoice.mock.calls[0]![1].owner; output.stopOwner.mockClear();
    player.start(clock(0, { clip: "Walk" })); player.advance(clock(0, { clip: "Walk" }), clock(.5, { clip: "Walk" }));
    expect(output.startVoice.mock.calls[1]![0]).toBe("def-walk0");
    player.start(clock(0, { clip: "Idle" })); player.advance(clock(0, { clip: "Idle" }), clock(.5, { clip: "Idle" }));
    player.start(clock(0)); player.advance(clock(0), clock(.25));
    expect(output.stopOwner.mock.calls).toEqual([[owner], [owner], [owner]]);
    expect(preview.inspection().recent.map(row => row.generation)).toEqual([1, 2, 4]);
  });


  it("keeps a resolved name the store does not serve silent as bank-not-served and names an absent context", () => {
    const { output, preview, player } = setup([definition()], Infinity, { soundKey: name => name === "def-run0" ? null : name });
    select(preview); player.start(clock(0)); player.advance(clock(0), clock(.25));
    expect(output.startVoice).not.toHaveBeenCalled();
    expect(preview.latest()).toMatchObject({ reason: "bank-not-served", accepted: false, plays: [{ name: "def-run0", key: null, reason: "bank-not-served" }] });
    const absent = setup([definition()], Infinity, { notifyContext: () => null });
    select(absent.preview); absent.player.start(clock(0)); absent.player.advance(clock(0), clock(.25));
    expect(absent.preview.latest()).toMatchObject({ reason: "context-unresolved", branch: null, plays: [] });
  });

  it("plays an explicit Sound row as its own dispatch in Auto and Manual, without a footstep context, and names an unserved Sound", () => {
    const breath = "ChrSound.MHFighter_Basic_Action.MHFighter_Breath_1";
    const explicitEvent = { ...event(2, .25, "Fixture.AnimNotify_Sound741"), notifyRow: { ...notifyRow, random: 5, sound: breath } };
    const definitions = [definition([explicitEvent, event(3, .25, "Fixture.AnimNotify_Sound740")])];
    const { output, preview, player } = setup(definitions, Infinity, { appRand: () => 0, notifyContext: () => null });
    select(preview); player.start(clock(0)); player.advance(clock(0), clock(.3));
    expect(output.startVoice.mock.calls.map(call => call[0])).toEqual([breath]);
    expect(preview.inspection().recent.map(row => [row.notify, row.branch, row.reason, row.context])).toEqual([
      ["Fixture.AnimNotify_Sound741", "explicit-sound", "played", null], ["Fixture.AnimNotify_Sound740", null, "context-unresolved", null]]);
    expect(preview.inspection().recent[0]!.plays).toMatchObject([{ layer: "explicit", name: breath, gain: Math.fround(250 / 255), radius: 30 }]);
    preview.setSurfaceSelection({ mode: "manual", surface: "Grass", variation: 0 }); player.advance(clock(.3), clock(1.3));
    expect(preview.inspection().recent.at(-2)).toMatchObject({ mode: "manual", branch: "explicit-sound", plays: [{ layer: "explicit", name: breath }] });
    const unserved = setup(definitions, Infinity, { appRand: () => 0, soundKey: name => name === breath ? null : name });
    select(unserved.preview); unserved.player.start(clock(0)); unserved.player.advance(clock(0), clock(.3));
    expect(unserved.preview.inspection().recent[0]).toMatchObject({ branch: "explicit-sound", reason: "explicit-sound-not-served", plays: [{ key: null }] });
  });

  it("isolates actor playback owners and makes disposal idempotent without touching other mixer owners", () => {
    const { output, preview, player } = setup(); const second = preview.bindActor("human", asset); select(preview);
    player.start(clock(0)); second.start(clock(0)); player.advance(clock(0), clock(.25)); second.advance(clock(0), clock(.25));
    const owners = output.startVoice.mock.calls.map(row => row[1].owner); expect(new Set(owners).size).toBe(2);
    output.stopOwner.mockClear(); player.dispose(); player.dispose(); expect(output.stopOwner.mock.calls).toEqual([[owners[0]]]);
    player.advance(clock(.25), clock(.75)); second.advance(clock(.25), clock(.75)); expect(output.startVoice).toHaveBeenCalledTimes(3);
    preview.dispose(); preview.dispose(); expect(output.stopOwner.mock.calls).toEqual([[owners[0]], [owners[1]]]);
    const late = preview.bindActor("late", asset); late.start(clock(0)); late.advance(clock(0), clock(1)); late.dispose();
    expect(output.startVoice).toHaveBeenCalledTimes(3); expect(preview.inspection()).toMatchObject({ disposed: true, enabled: false, activeOwners: 0 });
  });


  it("copies notify rows and dispatch receipts and never binds equipment by matching an asset id", () => {
    const source = { ...structuredClone(definition()), asset };
    const { output, preview, player } = setup([source], Infinity, { notifyContext: () => terrainFootstepContext({ decoGrassCount: 4 }) }); select(preview);
    (source.events[0]!.notifyRow.banks.GrassRunSound as string[])[0] = "corrupt-after-admission";
    player.start(clock(0)); player.advance(clock(0), clock(.25)); expect(output.startVoice.mock.calls[0]![0]).toBe("grass0");
    const copy = { ...asset, manifest: { ...asset.manifest } }, equipment = preview.bindActor("equipment", copy);
    equipment.start(clock(0)); equipment.advance(clock(0), clock(1)); expect(output.startVoice).toHaveBeenCalledTimes(1);
    const inspection = preview.inspection(); (inspection.recent[0]!.plays[0] as { name: string }).name = "Water";
    (inspection.recent[0]!.context as { base: string }).base = "none";
    expect(preview.inspection().recent[0]).toMatchObject({ branch: "grass", plays: [{ name: "grass0" }], context: { base: "TerrainInfo0" } });
  });

  it("rejects ambiguous definitions, duplicate ordinals, invalid onsets and invalid preview choices", () => {
    const output = mixer();
    for (const definitions of [[definition(), definition()], [definition([event(1, .2), event(1, .3)])],
      [definition([event(1, NaN)])], [definition([event(1, 2)])], [definition([], { durationSeconds: 0 })]]) {
      expect(() => createNativeFootstepPreview(definitions, output)).toThrow("Native footstep preview");
    }
    const { preview } = setup();
    for (const value of [{ mode: "actor-arrays", surface: "Default", variation: 0 }, { mode: "auto", surface: "Water_In", variation: 0 },
      { mode: "manual", surface: "Grass", variation: Number.NaN }, { mode: "manual", surface: "Grass", variation: -1 }]) {
      expect(() => preview.setSurfaceSelection(value as never)).toThrow("selection");
    }
    expect(preview.surfaceSelection().mode).toBe("off"); expect(output.startVoice).not.toHaveBeenCalled();
  });

  it.each([
    ["WaterRunSound", { banks: { ...banks, WaterRunSound: undefined as never } }],
    ["GrassWalkSound", { banks: { ...banks, GrassWalkSound: ["grass0", "grass1"] } }],
    ["DefaultRunSound", { banks: { ...banks, DefaultRunSound: ["def-run0", "def-run1", "def-run1", "def-run2"] } }],
    ["Volume", { volume: -1 }],
    ["Radius", { radius: -30 }],
    ["Sound", { sound: "" }],
  ] as const)("refuses a notify row with an invalid %s at admission with a named error", (field, patch) => {
    const invalid = definition([{ ...event(1, .2, "Fixture.Broken"), notifyRow: { ...notifyRow, ...patch } }]);
    expect(() => createNativeFootstepPreview([invalid], mixer())).toThrow(FootstepNotifyRowError);
    expect(() => createNativeFootstepPreview([invalid], mixer())).toThrow(`Native footstep notify Fixture.Broken on Run has an invalid ${field}.`);
  });

  it("uses one real NativeActor base clock across an armor bind, its restore and loop boundaries", async () => {
    const engine = new NullEngine(), scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    const body = await armorCharacterFixture(), shirt = await armorChestPartFixture("shirt");
    const actor = await NativeActor.create(scene, body, unlistedActorMaterialPrograms, new AbortController().signal);
    const { preview, player, output } = setup([definition([event(1, .5), event(2, 1.5)], { asset: body, clip: nativeVisualClips.run, durationSeconds: 2 })]);
    try {
      select(preview); actor.play(nativeVisualClips.run, "loop"); player.start(actor.clock());
      let previous = actor.clock(); actor.update(.6); player.advance(previous, actor.clock()); expect(output.startVoice).toHaveBeenCalledTimes(1);
      const beforeEquipment = actor.clock(); await actor.bindArmorPartByRawIndex("Fixture.Upper", shirt); expect(actor.clock()).toEqual(beforeEquipment);
      player.advance(previous, actor.clock()); expect(output.startVoice).toHaveBeenCalledTimes(1);
      previous = actor.clock(); actor.update(1); player.advance(previous, actor.clock()); expect(output.startVoice).toHaveBeenCalledTimes(2);
      actor.restoreDefaultPart("Fixture.Upper"); previous = actor.clock(); actor.update(1); player.advance(previous, actor.clock());
      expect(output.startVoice).toHaveBeenCalledTimes(3);
      expect(preview.inspection().recent.map(row => row.occurrenceTimeSeconds)).toEqual([.5, 1.5, 2.5]);
      expect(new Set(output.startVoice.mock.calls.map(row => row[1].owner)).size).toBe(1);
    } finally { player.dispose(); actor.dispose(); scene.dispose(); engine.dispose(); }
  });
});
