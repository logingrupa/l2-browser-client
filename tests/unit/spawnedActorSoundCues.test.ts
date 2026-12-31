import { afterEach, describe, expect, it, vi } from "vitest";
import type { NativeActorClock } from "../../src/assets/native/nativeActorChannelZero";
import { nativeClipNotifiesOfClip, parseActorClipEvents } from "../../src/assets/native/actorClipEvents";
import { buildNativeCatalogIndex } from "../../src/assets/native/nativeCatalogIndex";
import { sha256 } from "../../src/assets/package/readAssetPackage";
import type { NativeCombatAudioBundle, NativeCombatSlot } from "../../src/audio/loadNativeCombatAudio";
import { nativePawnSoundLedger } from "../../src/audio/nativePawnSounds";
import { bindSpawnedActorSoundCues, loadSpawnedActorSounds } from "../../src/audio/spawnedActorSoundCues";
import type { WorldAudioPlaybackReceipt } from "../../src/audio/WorldAudioMixer";
import { firedNotifyOf, nativeActorClockOf, nativeClipClockStepper } from "./support/nativeActorClockFixture";
import { catalogWith } from "../support/nativeCatalogIndexFixtures";

const slot = (index: number, object: string, key: string): NativeCombatSlot => ({ index, reference: object, object,
  status: "exact-identity", sourcePointer: `/synthetic/${index}`, key });

function syntheticBundle(id: string, sounds: readonly { object: string; key: string }[]): NativeCombatAudioBundle {
  return { id, manifestSha256: "f".repeat(64), configNumbers: new Map(), sounds: sounds.map((sound, index) => ({ key: sound.key, bytes: new Uint8Array([index + 1]) })),
    selections: [{ id: "synthetic-actor", kind: "actor", label: "Synthetic actor", table: "npcgrp", rowOrdinal: 0, numeric: {},
      roles: { damage: { selection: "synthetic-actor", table: "npcgrp", field: "damage_sound",
        slots: sounds.map((sound, index) => slot(index, sound.object, sound.key)), unadmitted: [] } } }] };
}

const syntheticClipFrames = 30, syntheticClipRate = 30;

function soundEvent(clip: string, sound: string | null, timeSeconds: number, notify = `Synthetic.AnimNotify_Sound${timeSeconds}`) {
  return { animationSet: "Synthetic.anim", clip, normalizedTime: timeSeconds * syntheticClipRate / syntheticClipFrames, timeSeconds,
    type: sound ? "AnimNotify_Sound" : "AnimNotify_AttackVoice", object: notify, function: "None", sound, properties: sound ? { Sound: sound } : {},
    sourceFrames: syntheticClipFrames, sourceRate: syntheticClipRate, timingBasis: "source-frames" };
}

function fakeMixer() {
  const registered = new Map<string, Uint8Array>(), registrations: string[] = [], releases: string[] = [];
  const played: WorldAudioPlaybackReceipt[] = [], stoppedOwners: string[] = [];
  let nextId = 0;
  return {
    registered, registrations, releases, played, stoppedOwners,
    register(key: string, bytes: Uint8Array) { registered.set(key, bytes); registrations.push(key); },
    release(key: string) { releases.push(key); },
    play(key: string, owner: string): WorldAudioPlaybackReceipt {
      const receipt = { id: ++nextId, key, owner, contextTime: 0, durationSeconds: 1 };
      played.push(receipt);
      return receipt;
    },
    stopOwner(owner: string) { stoppedOwners.push(owner); },
  };
}

function drivenBinding(bundle: NativeCombatAudioBundle, sourceClipEvents: unknown[], entityId = "npc-entity-1", mixer = fakeMixer()) {
  let clock: NativeActorClock | null = null;
  const clipEvents = parseActorClipEvents(sourceClipEvents), pawnSounds = nativePawnSoundLedger(mixer);
  const playedCues: { readonly clip: string; readonly object: string; readonly accepted: boolean }[] = [];
  const binding = bindSpawnedActorSoundCues({ entityId, clipEvents, bundle, mixer, pawnSounds, clipClock: () => clock,
    cuePlayed: (cue, accepted) => { playedCues.push({ clip: cue.clip, object: cue.object, accepted }); } });
  const advanceTo = (next: NativeActorClock | null) => { clock = next; binding.update(); };
  const playClip = (clip: string, mode: NativeActorClock["mode"] = "once") => {
    const stepper = nativeClipClockStepper({ clip, durationSeconds: syntheticClipFrames / syntheticClipRate, frameCount: syntheticClipFrames, mode,
      notifies: nativeClipNotifiesOfClip(clipEvents, clip) });
    return (deltaSeconds: number) => { const next = stepper.advance(deltaSeconds); advanceTo(next); return next; };
  };
  return { binding, mixer, pawnSounds, advanceTo, playClip, playedCues };
}

const cueOne = { object: "SyntheticSound.Group.CueOne", key: "native-combat:cue-one" };
const cueTwo = { object: "SyntheticSound.Group.CueTwo", key: "native-combat:cue-two" };

afterEach(() => { vi.unstubAllGlobals(); });

describe("spawned actor sound cues", () => {
  it("plays a bound notify cue only on the update whose fired list holds it, at offset 0, and once per update", () => {
    const { mixer, advanceTo, playClip } = drivenBinding(syntheticBundle("actor-sounds:npc:20001", [cueOne]), [soundEvent("atk01", cueOne.object, .4)]);
    expect(mixer.registered.get(cueOne.key)).toEqual(new Uint8Array([1]));
    const attackUpdate = playClip("atk01");
    attackUpdate(0);
    attackUpdate(.3);
    expect(mixer.played).toEqual([]);
    const firingUpdate = attackUpdate(.2);
    expect(firingUpdate.firedNotifies.map(fired => fired.eventOrdinal)).toEqual([0]);
    advanceTo(firingUpdate);
    attackUpdate(.4);
    expect(mixer.played.map(receipt => receipt.key)).toEqual([cueOne.key]);
  });

  it("reports a played cue with the clip that fired it, even when another clip took channel 0 later in that update", () => {
    const { advanceTo, playedCues } = drivenBinding(syntheticBundle("actor-sounds:npc:20001", [cueOne]), [soundEvent("atk01", cueOne.object, .4)]);
    const durationSeconds = syntheticClipFrames / syntheticClipRate;
    advanceTo(nativeActorClockOf("wait", 0, durationSeconds, "loop", [firedNotifyOf("atk01", 0, .4 * durationSeconds)]));
    expect(playedCues).toEqual([{ clip: "atk01", object: cueOne.object, accepted: true }]);
  });

  it("plays the cue again whenever UpdateAnimation fires it again and nothing for a notify fired on a clip without that cue", () => {
    const { mixer, advanceTo, playClip } = drivenBinding(syntheticBundle("actor-sounds:npc:20001", [cueOne]),
      [soundEvent("atk01", cueOne.object, .4), soundEvent("wait", null, .4)]);
    playClip("atk01")(.5);
    const replayedAttackUpdate = playClip("atk01");
    replayedAttackUpdate(.1);
    replayedAttackUpdate(.35);
    expect(mixer.played).toHaveLength(2);
    const waitUpdate = playClip("wait");
    expect(waitUpdate(.6).firedNotifies.map(fired => fired.eventOrdinal)).toEqual([1]);
    advanceTo(null);
    expect(mixer.played).toHaveLength(2);
  });

  it("plays a looping clip cue on every pass UpdateAnimation fires, once in an update that spans several passes, which ends at the fired notify", () => {
    const { mixer, playClip } = drivenBinding(syntheticBundle("actor-sounds:npc:20001", [cueOne]), [soundEvent("wait", cueOne.object, .4)]);
    const waitUpdate = playClip("wait", "loop");
    waitUpdate(.2);
    waitUpdate(.3);
    waitUpdate(.9);
    waitUpdate(.15);
    expect(mixer.played).toHaveLength(2);
    const spanningUpdate = waitUpdate(2);
    expect(spanningUpdate.firedNotifies.map(fired => fired.eventOrdinal)).toEqual([0]);
    expect(spanningUpdate.elapsedSeconds).toBeCloseTo(2.4, 6);
    expect(mixer.played).toHaveLength(3);
  });

  it("plays each entity's own bundle and never the other entity's cue", () => {
    const mixer = fakeMixer(), bothNotifies = [soundEvent("atk01", cueOne.object, .4), soundEvent("atk01", cueTwo.object, .4)];
    const first = drivenBinding(syntheticBundle("actor-sounds:npc:20001", [cueOne]), bothNotifies, "npc-entity-1", mixer);
    const second = drivenBinding(syntheticBundle("actor-sounds:npc:20002", [cueTwo]), bothNotifies, "npc-entity-2", mixer);
    expect(first.playClip("atk01")(.5).firedNotifies.map(fired => fired.eventOrdinal)).toEqual([0, 1]);
    expect(second.playClip("atk01")(.5).firedNotifies.map(fired => fired.eventOrdinal)).toEqual([0, 1]);
    expect(mixer.played.map(receipt => [receipt.key, receipt.owner.endsWith(":npc-entity-1") ? "first" : "second"]))
      .toEqual([[cueOne.key, "first"], [cueTwo.key, "second"]]);
  });

  it("lists a notify without a bundle slot as unbound with its sound identity and plays nothing for it", () => {
    const { binding, mixer, playClip } = drivenBinding(syntheticBundle("actor-sounds:npc:20001", [cueOne]),
      [soundEvent("atk01", "SyntheticSound.Group.Missing", .4, "Synthetic.AnimNotify_Sound9"), soundEvent("atk01", null, .2)]);
    expect(binding.coverage.bound).toEqual([]);
    expect(binding.coverage.unbound).toEqual([{ clip: "atk01", notify: "Synthetic.AnimNotify_Sound9", sound: "SyntheticSound.Group.Missing",
      timeSeconds: .4, reason: "notify-sound-has-no-bundle-slot" }]);
    expect(playClip("atk01")(.9).firedNotifies.map(fired => fired.eventOrdinal)).toEqual([0, 1]);
    expect(mixer.played).toEqual([]);
    expect(mixer.registered.size).toBe(0);
  });

  it("lists a group-less notify that agrees with several bundle sounds as unbound instead of picking one", () => {
    const sameLeaf = [{ object: "SyntheticSound.GroupA.Hit", key: "native-combat:a" }, { object: "SyntheticSound.GroupB.Hit", key: "native-combat:b" }];
    const { binding } = drivenBinding(syntheticBundle("actor-sounds:npc:20001", sameLeaf), [soundEvent("atk01", "SyntheticSound.Hit", .4)]);
    expect(binding.coverage.unbound.map(notify => notify.reason)).toEqual(["notify-sound-matches-several-bundle-sounds"]);
  });

  it("keeps only notify cues and never plays a role slot by itself", () => {
    const { binding, mixer, playClip } = drivenBinding(syntheticBundle("actor-sounds:npc:20001", [cueOne, cueTwo]), [soundEvent("atk01", null, .4)]);
    expect(binding.coverage).toEqual({ bundleId: "actor-sounds:npc:20001", bound: [], unbound: [] });
    expect(playClip("atk01")(.9).firedNotifies.map(fired => fired.eventOrdinal)).toEqual([0]);
    expect(mixer.played).toEqual([]);
  });

  it("records each played cue on the shared pawn sound ledger until its owner is released", () => {
    const mixerWithClock = Object.assign(fakeMixer(), { contextTime: () => 0 });
    const { binding, pawnSounds, playClip } = drivenBinding(syntheticBundle("actor-sounds:npc:20001", [cueOne]),
      [soundEvent("atk01", cueOne.object, .4)], "npc-entity-1", mixerWithClock);
    playClip("atk01")(.5);
    expect(pawnSounds.playing("npc-entity-1", cueOne.object.toUpperCase())).toBe(true);
    binding.dispose();
    expect(pawnSounds.playing("npc-entity-1", cueOne.object)).toBe(false);
  });

  it("stops the playing cue and plays nothing more once disposed", () => {
    const { binding, mixer, playClip } = drivenBinding(syntheticBundle("actor-sounds:npc:20001", [cueOne]), [soundEvent("atk01", cueOne.object, .4)]);
    playClip("atk01")(.5);
    binding.dispose();
    expect(mixer.stoppedOwners).toEqual([mixer.played[0]!.owner]);
    const replayedAttackUpdate = playClip("atk01");
    replayedAttackUpdate(.1);
    expect(replayedAttackUpdate(.5).firedNotifies.map(fired => fired.eventOrdinal)).toEqual([0]);
    binding.dispose();
    expect(mixer.played).toHaveLength(1);
    expect(mixer.stoppedOwners).toHaveLength(1);
  });

  it("registers each bound sound key once and releases it once when disposed", () => {
    const { binding, mixer } = drivenBinding(syntheticBundle("actor-sounds:npc:20001", [cueOne, cueTwo]),
      [soundEvent("atk01", cueOne.object, .2), soundEvent("atk02", cueOne.object, .4), soundEvent("atk01", cueTwo.object, .6)]);
    expect(mixer.registrations).toEqual([cueOne.key, cueTwo.key]);
    expect(mixer.releases).toEqual([]);
    binding.dispose();
    binding.dispose();
    expect(mixer.releases).toEqual([cueOne.key, cueTwo.key]);
  });

  it("refuses to bind a bundle that is not an actor-sounds bundle", () => {
    expect(() => drivenBinding(syntheticBundle("native-combat-audio", [cueOne]), [])).toThrow("bind only actor-sounds: bundles");
  });
});

describe("loading a spawned actor's sound bundle", () => {
  async function servedCombatAudio(bundleIds: readonly string[]) {
    const wav = new Uint8Array([82, 73, 70, 70]), wavSha = await sha256(wav), packageSha = "a".repeat(64);
    const manifest = { schemaVersion: 1, kind: "native-combat-audio-dependencies",
      sounds: [{ dependencyId: `IMPORTA-PC:${packageSha}:7`, file: `audio/${wavSha}.wav`, bytes: wav.length, sha256: wavSha, mime: "audio/wav",
        source: { object: "syntheticsound.group.cueone", packageSha256: packageSha, exportIndex: 7 } }],
      selections: [{ id: "npc-20001-npcgrp", kind: "actor", label: "Synthetic", table: "npcgrp", rowOrdinal: 0, roles: { damage: {
        field: "damage_sound", slots: [{ index: 0, reference: "SyntheticSound.CueOne", status: "unique-package-leaf-candidate",
          dependencyId: `IMPORTA-PC:${packageSha}:7`, sourcePointer: "/data/npc/0/damage_sound" }] } } }] };
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest)), manifestSha = await sha256(manifestBytes);
    const combatAudio = bundleIds.map(id => ({ id, manifest: `/l2/combat-audio/${manifestSha}/manifest.json`,
      manifestBytes: manifestBytes.length, manifestSha256: manifestSha }));
    const files = new Map<string, Uint8Array>([["/l2/catalog.json", new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, models: [], combatAudio }))],
      [`/l2/combat-audio/${manifestSha}/manifest.json`, manifestBytes], [`/l2/combat-audio/${manifestSha}/audio/${wavSha}.wav`, wav]]);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const bytes = files.get(url);
      return bytes ? new Response(bytes.slice()) : new Response(null, { status: 404 });
    }));
    return buildNativeCatalogIndex(catalogWith({ combatAudio }), new AbortController().signal);
  }

  it("loads the actor-sounds bundle of any catalog key the index lists", async () => {
    const index = await servedCombatAudio(["actor-sounds:npc:20001", "actor-sounds:character:3"]);
    const outcome = await loadSpawnedActorSounds("npc:20001", index, new AbortController().signal);
    expect(outcome.reason).toBeNull();
    expect(outcome.bundle?.id).toBe("actor-sounds:npc:20001");
    expect((await loadSpawnedActorSounds("character:3", index, new AbortController().signal)).bundle?.id).toBe("actor-sounds:character:3");
  });

  it("answers null with the reason for a catalog key without an actor-sounds record", async () => {
    const index = await servedCombatAudio(["actor-sounds:npc:20001"]);
    await expect(loadSpawnedActorSounds("npc:20002", index, new AbortController().signal))
      .resolves.toEqual({ bundle: null, reason: "actor-sounds:npc:20002 not in catalog" });
  });
});
