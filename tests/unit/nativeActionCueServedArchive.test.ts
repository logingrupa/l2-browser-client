import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sha256, type AssetPackage } from "../../src/assets/package/readAssetPackage";
import { createNativeActionCuePreview, type NativeActionCuePreview, type NativeActionCueProfile } from "../../src/audio/nativeActionCuePreview";
import { nativePawnSoundLedger } from "../../src/audio/nativePawnSounds";
import type { WorldAudioPlaybackReceipt } from "../../src/audio/WorldAudioMixer";
import type { NativeActorClock } from "../../src/assets/native/nativeActorChannelZero";
import { nativeClipNotifiesOfClip, parseActorClipEvents } from "../../src/assets/native/actorClipEvents";
import { copyAssetPackage } from "./support/copyAssetPackage";
import { nativeActorClockOf, nativeClipClockStepper, type NativeClipClockStepper } from "./support/nativeActorClockFixture";
import { servedCharacterOnePlayerProfile, servedCharacterZeroPlayerProfile } from "../support/nativeActorCatalogFixtures";
import { readServedModelArchive, servedModelArchivePath } from "../support/servedModelArchive";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import type { NativeActionCuePlayer } from "../../src/audio/nativeActionCuePreview";
import type { WorldEntity } from "../../src/world/worldTypes";
import { nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { bareHandedLocalPlayerAnimationOwners, withNativeVisualHandFamilies } from "./support/nativeVisualPawnLocomotionFixture";

const maleDeathClip = "Death_MFighter";
const maleDeathDurationSeconds = 51 / 15;
const maleDeathTiming = { durationSeconds: maleDeathDurationSeconds, frameCount: 51 };
const maleDeathCueTimes = [0.006666667060926557, 0.686666676402092, 1.3866665840148926, 2.4666667222976684];

const recordingMixerContextTimeSeconds = 10;

function recordingMixer() {
  let accepting = true, serial = 0;
  return { register: vi.fn<(key: string, bytes: Uint8Array) => void>(), release: vi.fn<(key: string) => void>(), stopOwner: vi.fn<(owner: string) => void>(),
    contextTime: () => recordingMixerContextTimeSeconds,
    play: vi.fn((key: string, owner: string): WorldAudioPlaybackReceipt | null => accepting ?
      { id: ++serial, key, owner, contextTime: recordingMixerContextTimeSeconds, durationSeconds: 4 } : null),
    accept(value: boolean) { accepting = value; } };
}

interface ServedClipTiming { readonly durationSeconds: number; readonly frameCount: number }

function servedClipStepper(asset: AssetPackage, clip: string, timing: ServedClipTiming, mode: NativeActorClock["mode"] = "once",
  startPosition?: number): NativeClipClockStepper {
  return nativeClipClockStepper({ clip, ...timing, mode, notifies: nativeClipNotifiesOfClip(parseActorClipEvents(asset.manifest.animationEvents), clip) },
    startPosition === undefined ? undefined : { position: startPosition, tweenRate: 0 });
}

function startedClipUpdates(player: NativeActionCuePlayer, stepper: NativeClipClockStepper) {
  player.start(stepper.clock);
  return (elapsedSeconds: number) => {
    const previous = stepper.clock, current = stepper.advance(elapsedSeconds - previous.elapsedSeconds);
    player.advance(previous, current);
    return current;
  };
}

const previews: NativeActionCuePreview[] = [];
afterEach(() => { for (const preview of previews.splice(0)) preview.dispose(); });

async function createPreview(profile: NativeActionCueProfile, asset: AssetPackage | null, includeHumanSpecialAttackCues = false) {
  const output = recordingMixer();
  const assets = new Map(asset ? [[profile.catalogId, asset]] : []);
  const preview = await createNativeActionCuePreview(assets, output, { activeProfiles: [profile], includeHumanSpecialAttackCues });
  previews.push(preview);
  return { preview, output };
}

const servedProfileCases = [
  { profile: servedCharacterZeroPlayerProfile, deathClip: "Death_MFighter", attackClip: "Atk01_Hand_MFighter", specialAttackClip: "SpAtk01_1HS_MFighter" },
  { profile: servedCharacterOnePlayerProfile, deathClip: "Death_FFighter", attackClip: "Atk01_Hand_FFighter", specialAttackClip: "SpAtk01_1HS_FFighter" },
];

describe.each(servedProfileCases)("action cues of the served $profile.catalogId archive", servedCase => {
  const archivePresent = servedModelArchivePath(servedCase.profile.catalogId) !== null;
  let archive: AssetPackage;
  beforeAll(async () => { if (archivePresent) archive = await readServedModelArchive(servedCase.profile.catalogId); });

  it.skipIf(!archivePresent)("admits all four death and all four special attack cues with no diagnostics", async () => {
    const { preview, output } = await createPreview(servedCase.profile, archive, true);
    const inspection = preview.inspection();
    expect(inspection.diagnostics).toEqual([]);
    expect(inspection.coverage.map(row => [row.assetId, row.clip, row.admitted])).toEqual([
      [servedCase.profile.assetId, servedCase.deathClip, 4], [servedCase.profile.assetId, servedCase.attackClip, 0],
      [servedCase.profile.assetId, servedCase.specialAttackClip, 4]]);
    expect(inspection.available).toBe(8);
    expect(output.register.mock.calls.length).toBeGreaterThan(0);
  });
});

describe.skipIf(servedModelArchivePath(servedCharacterZeroPlayerProfile.catalogId) === null)("action cue clock on the served character-model:0 archive", () => {
  let fighter: AssetPackage;
  beforeAll(async () => { fighter = await readServedModelArchive(servedCharacterZeroPlayerProfile.catalogId); });
  const setup = (asset: AssetPackage | null = fighter) => createPreview(servedCharacterZeroPlayerProfile, asset);
  const maleDeathStepper = (startPosition?: number) => servedClipStepper(fighter, maleDeathClip, maleDeathTiming, "once", startPosition);
  const maleDeathUpdates = (player: NativeActionCuePlayer) => startedClipUpdates(player, maleDeathStepper());

  it("registers each death payload once and dispatches each cue on the update that fires its notify, at the fired time", async () => {
    const { preview, output } = await setup();
    expect(preview.inspection()).toMatchObject({ available: 4, diagnostics: [], nativeBackendVerified: false, policy: "source-cue-preview" });
    expect(output.register).toHaveBeenCalledTimes(4);
    const updateTo = maleDeathUpdates(preview.bindActor("fighter", fighter));
    for (const time of maleDeathCueTimes) updateTo(time + .01);
    expect(output.play).toHaveBeenCalledTimes(4);
    expect(preview.inspection().recent.map(cue => cue.sourceTimeSeconds)).toEqual(maleDeathCueTimes);
    expect(preview.inspection().recent.map(cue => cue.occurrenceTimeSeconds)).toEqual(maleDeathCueTimes);
    expect(preview.inspection().recent.map(cue => cue.observedTimeSeconds)).toEqual(maleDeathCueTimes);
    expect(preview.inspection().recent[1]?.sound).toBe("MonSound2.heltor_silenos.h_silenos_wait_alt_1");
    preview.bindActor("second-fighter", fighter); expect(output.register).toHaveBeenCalledTimes(4);
  });

  it("dispatches every cue one update fired, from its start with no catch-up offset, and nothing on the update that completes the clip", async () => {
    const { preview, output } = await setup(), updateTo = maleDeathUpdates(preview.bindActor("fighter", fighter));
    const crossingUpdate = updateTo(maleDeathDurationSeconds);
    expect(crossingUpdate).toMatchObject({ completed: false, elapsedSeconds: maleDeathCueTimes.at(-1) });
    expect(output.play).toHaveBeenCalledTimes(4);
    expect(output.play.mock.calls.map(call => call.length)).toEqual([2, 2, 2, 2]);
    expect(preview.inspection().recent.map(cue => [cue.occurrenceTimeSeconds, cue.observedTimeSeconds]))
      .toEqual(maleDeathCueTimes.map(time => [time, maleDeathCueTimes.at(-1)]));
    expect(updateTo(maleDeathDurationSeconds)).toMatchObject({ completed: true, firedNotifies: [] });
    updateTo(maleDeathDurationSeconds);
    expect(output.play).toHaveBeenCalledTimes(4);
  });

  it("drops a cue fired while output is locked without replaying it on unlock and counts generations", async () => {
    const { preview, output } = await setup(), player = preview.bindActor("fighter", fighter);
    output.accept(false); const lockedUpdateTo = maleDeathUpdates(player); lockedUpdateTo(.05);
    expect(preview.inspection()).toMatchObject({ played: 0, dropped: 1 });
    output.accept(true); lockedUpdateTo(.1); expect(output.play).toHaveBeenCalledTimes(1);
    maleDeathUpdates(player)(.05);
    expect(preview.inspection()).toMatchObject({ played: 1, dropped: 1 });
    expect(preview.inspection().recent.map(cue => cue.generation)).toEqual([1, 2]);
  });

  it("plays nothing across a seek of a paused actor, whose updates fire no notify, never replays the cue the seek skipped, and plays every notify fired after it resumes", async () => {
    const { preview, output } = await setup(), player = preview.bindActor("fighter", fighter), started = maleDeathStepper();
    player.start(started.clock);
    const seeked = maleDeathStepper(.1 / maleDeathDurationSeconds), paused = { ...seeked.advance(0), playing: false };
    player.advance(started.clock, paused);
    expect(output.play).not.toHaveBeenCalled(); expect(preview.inspection().dropped).toBe(0);
    const resumed = seeked.advance(.1);
    player.advance(paused, resumed); expect(output.play).not.toHaveBeenCalled();
    player.advance(resumed, seeked.advance(.6));
    expect(preview.inspection().recent.map(cue => cue.notify)).toEqual(["Fighter.AnimNotify_Sound757"]);
  });

  it("ends an explicit interruption, retriggers in a new generation and uses independent owners", async () => {
    const { preview, output } = await setup(), first = preview.bindActor("one", fighter), second = preview.bindActor("two", fighter);
    const firstUpdateTo = maleDeathUpdates(first), secondUpdateTo = maleDeathUpdates(second);
    firstUpdateTo(.05); secondUpdateTo(.05);
    const firstOwner = output.play.mock.calls[0]![1], secondOwner = output.play.mock.calls[1]![1];
    expect(firstOwner).not.toBe(secondOwner); output.stopOwner.mockClear();
    first.start(nativeActorClockOf(servedCharacterZeroPlayerProfile.clips.idle, 0, maleDeathDurationSeconds, "loop"));
    expect(output.stopOwner).toHaveBeenCalledExactlyOnceWith(firstOwner);
    maleDeathUpdates(first)(.05);
    expect(preview.inspection().recent.at(-1)?.generation).toBe(3);
    first.dispose(); second.dispose(); expect(preview.inspection().activeOwners).toBe(0);
  });

  it("rejects loop mode and duration changes even when their updates fire an admitted notify", async () => {
    const { preview, output } = await setup(), player = preview.bindActor("fighter", fighter);
    const loopUpdateTo = startedClipUpdates(player, servedClipStepper(fighter, maleDeathClip, maleDeathTiming, "loop"));
    expect(loopUpdateTo(10).firedNotifies).not.toEqual([]);
    const longerUpdateTo = startedClipUpdates(player, servedClipStepper(fighter, maleDeathClip, { ...maleDeathTiming, durationSeconds: 4 }));
    expect(longerUpdateTo(.1).firedNotifies).not.toEqual([]);
    expect(output.play).not.toHaveBeenCalled();
  });

  it("plays a death cue once per play, since its notifies are listed in time order, and again on a replay, because the client keeps no record of fired notifies", async () => {
    const { preview, output } = await setup(), player = preview.bindActor("fighter", fighter);
    const firstPlayUpdateTo = maleDeathUpdates(player);
    firstPlayUpdateTo(.05); firstPlayUpdateTo(.3); firstPlayUpdateTo(.6);
    maleDeathUpdates(player)(.05);
    expect(preview.inspection().recent.map(cue => [cue.notify, cue.generation])).toEqual([["Fighter.AnimNotify_Sound756", 1], ["Fighter.AnimNotify_Sound756", 2]]);
    expect(output.play).toHaveBeenCalledTimes(2);
  });

  it("stops all owned voices on disposal and never accepts work afterward", async () => {
    const { preview, output } = await setup(), player = preview.bindActor("fighter", fighter);
    maleDeathUpdates(player)(.05); output.stopOwner.mockClear();
    expect(output.release).not.toHaveBeenCalled();
    preview.dispose(); preview.dispose(); expect(output.stopOwner).toHaveBeenCalledTimes(1);
    expect(output.release.mock.calls.map(call => call[0]).sort()).toEqual(output.register.mock.calls.map(call => call[0]).sort());
    maleDeathUpdates(player)(.05);
    maleDeathUpdates(preview.bindActor("late", fighter))(.05);
    expect(output.play).toHaveBeenCalledTimes(1); expect(preview.inspection()).toMatchObject({ activeOwners: 0, disposed: true });
  });

  it.each(["object", "sha256"] as const)("rejects a source %s mismatch instead of guessing by appearance", async field => {
    const tampered = copyAssetPackage(fighter); tampered.manifest.source[field] = "changed";
    const { preview, output } = await setup(tampered);
    expect(preview.inspection()).toMatchObject({ available: 0, diagnostics: [maleDeathClip, servedCharacterZeroPlayerProfile.clips.attack].map(clip =>
      expect.objectContaining({ clip, reason: "Source asset identity mismatch" })) });
    expect(output.register).not.toHaveBeenCalled();
  });

  it.each(["timeSeconds", "sound", "animationSet", "type"])("rejects a changed %s tuple without suppressing the other verified cues", async field => {
    const tampered = copyAssetPackage(fighter), event = tampered.manifest.animationEvents!.find(value =>
      (value as Record<string, unknown>).object === "Fighter.AnimNotify_Sound757") as Record<string, unknown>;
    event[field] = field === "timeSeconds" ? .7 : "changed";
    const { preview } = await setup(tampered);
    expect(preview.inspection()).toMatchObject({ available: 3,
      diagnostics: [expect.objectContaining({ notify: "Fighter.AnimNotify_Sound757", reason: "Source notification tuple mismatch" })] });
  });

  it("rejects missing, duplicate and altered payloads with explicit diagnostics", async () => {
    const tampered = copyAssetPackage(fighter), events = tampered.manifest.animationEvents!;
    const first = events.findIndex(value => (value as Record<string, unknown>).object === "Fighter.AnimNotify_Sound756");
    events.splice(first, 1);
    events.push(events.find(value => (value as Record<string, unknown>).object === "Fighter.AnimNotify_Sound757"));
    const file = "audio/chrsound.Character_Public.Death_Fall_Knee.wav";
    const bytes = tampered.files.get(file)!.slice(); bytes[bytes.length - 1]! ^= 1; (tampered.files as Map<string, Uint8Array>).set(file, bytes);
    const { preview } = await setup(tampered);
    expect(preview.inspection().available).toBe(1);
    expect(preview.inspection().diagnostics.map(item => item.reason)).toEqual([
      "Missing or ambiguous source notification", "Missing or ambiguous source notification", `File identity mismatch: ${file}`]);
  });

  it("rejects changed sound provenance even when its file hash is internally consistent", async () => {
    const tampered = copyAssetPackage(fighter), path = "provenance.json";
    const provenance = JSON.parse(new TextDecoder().decode(tampered.files.get(path)));
    provenance.metadata.eventAudio["ChrSound.MHFighter_Basic_Action.MHFighter_Death"].sourceSha256 = "0".repeat(64);
    const bytes = new TextEncoder().encode(JSON.stringify(provenance)); (tampered.files as Map<string, Uint8Array>).set(path, bytes);
    Object.assign(tampered.manifest.files.find(file => file.path === path)!, { bytes: bytes.length, sha256: await sha256(bytes) });
    const { preview } = await setup(tampered);
    expect(preview.inspection()).toMatchObject({ available: 3, diagnostics: [expect.objectContaining({ reason: "Source audio provenance mismatch" })] });
  });

  it("rejects a provenance file that is not UTF-8 JSON through the shared actor model provenance reader", async () => {
    const tampered = copyAssetPackage(fighter), path = "provenance.json", bytes = Uint8Array.of(0xff, 0xfe, 0x7b, 0x7d);
    (tampered.files as Map<string, Uint8Array>).set(path, bytes);
    Object.assign(tampered.manifest.files.find(file => file.path === path)!, { bytes: bytes.length, sha256: await sha256(bytes) });
    const { preview } = await setup(tampered);
    expect(preview.inspection().diagnostics.map(item => item.reason))
      .toContain(`Native actor model ${tampered.manifest.id} provenance.json is not UTF-8 JSON.`);
  });

  it("does not bind a different asset instance by copied id, and reports an absent catalog archive", async () => {
    const { preview, output } = await setup(), player = preview.bindActor("unsupported", copyAssetPackage(fighter));
    maleDeathUpdates(player)(.1); expect(output.play).not.toHaveBeenCalled();
    expect(preview.inspection().diagnostics.at(-1)?.reason).toBe("No verified action-cue source for this asset instance");
    const empty = await setup(null);
    expect(empty.preview.inspection().available).toBe(0); expect(empty.preview.inspection().diagnostics).toHaveLength(2);
  });

  it("names the clips with admitted cues of each live bound pawn, by pawn and not by asset kind, and forgets them on disposal", async () => {
    const { preview } = await setup(), player = preview.bindActor("fighter", fighter), second = preview.bindActor("character-0-1", fighter);
    preview.bindActor("unsupported", copyAssetPackage(fighter));
    expect([...preview.admittedClipsOf("fighter")]).toEqual([maleDeathClip]);
    expect([...preview.admittedClipsOf("character-0-1")]).toEqual([maleDeathClip]);
    expect([...preview.admittedClipsOf("unsupported")]).toEqual([]);
    player.dispose(); second.dispose();
    expect([...preview.admittedClipsOf("fighter")]).toEqual([]);
  });
});

describe.skipIf(servedModelArchivePath(servedCharacterOnePlayerProfile.catalogId) === null)("special attack cue ledger on the served character-model:1 archive", () => {
  const femaleSpecialAttackClip = "SpAtk01_1HS_FFighter", femaleSpecialAttackTiming = { durationSeconds: 47 / 30, frameCount: 47 };
  const femaleSpecialAttackUpdates = (player: NativeActionCuePlayer) =>
    startedClipUpdates(player, servedClipStepper(female, femaleSpecialAttackClip, femaleSpecialAttackTiming));
  const afterFistTwoCueSeconds = .6;
  let female: AssetPackage;
  beforeAll(async () => { female = await readServedModelArchive(servedCharacterOnePlayerProfile.catalogId); });

  it("records the played fist_2 cue on its pawn under the casefolded source sound and releases it on restart and disposal", async () => {
    const { preview, output } = await createPreview(servedCharacterOnePlayerProfile, female, true);
    const ledger = nativePawnSoundLedger(output), player = preview.bindActor("local-player", female);
    femaleSpecialAttackUpdates(player)(afterFistTwoCueSeconds);
    expect(preview.inspection().recent.map(cue => cue.sound)).toContain("ItemSound.Weapon_Fist.fist_2");
    expect(ledger.playing("local-player", "ItemSound.Weapon_Fist.fist_2")).toBe(true);
    expect(ledger.playing("other-pawn", "ItemSound.Weapon_Fist.fist_2")).toBe(false);
    const restartedUpdateTo = femaleSpecialAttackUpdates(player);
    expect(ledger.playing("local-player", "ItemSound.Weapon_Fist.fist_2")).toBe(false);
    restartedUpdateTo(afterFistTwoCueSeconds);
    expect(ledger.playing("local-player", "ItemSound.Weapon_Fist.fist_2")).toBe(true);
    player.dispose();
    expect(ledger.playing("local-player", "ItemSound.Weapon_Fist.fist_2")).toBe(false);
  });
});

describe.skipIf(servedModelArchivePath(servedCharacterZeroPlayerProfile.catalogId) === null)("special attack cues started through the native actor's tween 0 one-shot start at F(0.001) (RW-17b q3)", () => {
  const specialAttackClip = "SpAtk01_1HS_MFighter", servedSpecialAttackTiming = { durationSeconds: 47 / 30, frameCount: 47 };
  const entity: WorldEntity = { id: "fixture", kind: "local-player", appearanceId: "fixture", displayName: "Fixture",
    health: 100, maximumHealth: 100, animation: "idle", position: { x: 0, y: 0, z: 0 }, orientationRadians: 0 };
  let fighter: AssetPackage;
  beforeAll(async () => { fighter = await readServedModelArchive(servedCharacterZeroPlayerProfile.catalogId); });

  it("plays all four admitted SpAtk01_1HS_MFighter cues when the visual starts the special attack clip with tween 0", async () => {
    const { preview, output } = await createPreview(servedCharacterZeroPlayerProfile, fighter, true);
    const servedPlayer = preview.bindActor("fighter", fighter), startedClocks: NativeActorClock[] = [];
    const forwardingPlayer: NativeActionCuePlayer = { start: clock => { startedClocks.push(clock); servedPlayer.start(clock); },
      advance: (previous, current) => servedPlayer.advance(previous, current), dispose: () => servedPlayer.dispose() };
    const engine = new NullEngine(), scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    const asset = copyAssetPackage(withNativeVisualHandFamilies(await nativeVisualFixture({ additionalClipTimings: { [specialAttackClip]: servedSpecialAttackTiming } })));
    asset.manifest.animationEvents = fighter.manifest.animationEvents!;
    const visual = nativeCharacterFactory(new Map([["fixture", { asset, localPlayerAnimationOwners: bareHandedLocalPlayerAnimationOwners(asset), specialAttackClip }]]),
      itemlessEquippedItemSource, unlistedActorMaterialPrograms, { bindActor: () => forwardingPlayer } as unknown as NativeActionCuePreview)(scene, entity);
    try {
      await visual.ready;
      visual.setEntity({ ...entity, animation: "attack", actionPreview: "special-attack" }); visual.animation.setState("attack", true);
      const specialAttackStart = startedClocks.find(clock => clock.clip === specialAttackClip)!;
      expect(specialAttackStart.elapsedSeconds).toBe(Math.fround(.001) * servedSpecialAttackTiming.durationSeconds);
      expect(specialAttackStart.elapsedSeconds).toBeGreaterThan(0);
      for (let tick = 0; tick < 20; tick += 1) visual.animation.update(.1);
      expect(output.play).toHaveBeenCalledTimes(4);
      expect(preview.inspection().recent.map(cue => cue.notify)).toEqual(["Fighter.AnimNotify_Sound681", "Fighter.AnimNotify_Sound682",
        "Fighter.AnimNotify_Sound683", "Fighter.AnimNotify_Sound684"]);
    } finally { visual.dispose(); scene.dispose(); engine.dispose(); }
  });
});
