import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NativeActorClock } from "../../src/assets/native/nativeActorChannelZero";
import { parseActorClipEvents, type ActorClipEvent } from "../../src/assets/native/actorClipEvents";
import type { NativeCatalogIndex, NativeCatalogLookup } from "../../src/assets/native/nativeCatalogIndex";
import type { WeaponHandnessOfItem } from "../../src/assets/native/weapongrpHandness";
import type { NativeCombatAudioBundle } from "../../src/audio/loadNativeCombatAudio";
import { nativeCombatConfigNumberName } from "../../src/audio/nativeCombatConfigNumbers";
import { nativePlaySoundGain } from "../../src/audio/nativePlaySoundGain";
import type { WorldAudioPlaybackReceipt, WorldAudioVoice, WorldAudioVoiceOptions } from "../../src/audio/WorldAudioMixer";
import { actorClipListingEvents, wireSpawnedActorSounds } from "../../src/runtime/spawnedActorSoundWiring";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { liveCaptures } from "../fixtures/liveCaptures20261227Fixture";
import { installMiniDom } from "./support/miniDom";
import { oneShotClipClockAdvancedToSeconds, swordAttackPlayingClip } from "./support/spawnedActorCombatScene";
import { attachSandboxSheetWithFakes, fakeCatalogIndexOver } from "./support/sandboxCommandSheetFakes";

const servedBundles = vi.hoisted(() => new Map<string, NativeCombatAudioBundle>());
const loadedCatalogKeys = vi.hoisted(() => [] as string[]);

vi.mock("../../src/audio/spawnedActorSoundCues", async importOriginal => {
  const original = await importOriginal<typeof import("../../src/audio/spawnedActorSoundCues")>();
  return {
    ...original,
    loadSpawnedActorSounds: async (catalogKey: string, catalogIndex: Pick<NativeCatalogIndex, "lookup">, signal: AbortSignal) => {
      loadedCatalogKeys.push(catalogKey);
      const bundle = servedBundles.get(`actor-sounds:${catalogKey}`);
      return bundle ? { bundle, reason: null } : original.loadSpawnedActorSounds(catalogKey, catalogIndex, signal);
    },
  };
});

const cueObject = "SyntheticSound.Group.CueOne", cueKey = "native-combat:cue-one";

function syntheticBundle(id: string): NativeCombatAudioBundle {
  return { id, manifestSha256: "f".repeat(64), configNumbers: new Map(), sounds: [{ key: cueKey, bytes: new Uint8Array([1]) }],
    selections: [{ id: "synthetic-actor", kind: "actor", label: "Synthetic actor", table: "npcgrp", rowOrdinal: 0, numeric: {},
      roles: { damage: { selection: "synthetic-actor", table: "npcgrp", field: "damage_sound", unadmitted: [],
        slots: [{ index: 0, reference: cueObject, object: cueObject, status: "exact-identity", sourcePointer: "/synthetic/0", key: cueKey }] } } }] };
}

const clipEvents: readonly ActorClipEvent[] = parseActorClipEvents([{ animationSet: "Synthetic.anim", clip: "atk01", normalizedTime: .4, timeSeconds: .4,
  type: "AnimNotify_Sound", object: "Synthetic.AnimNotify_Sound0", function: "None", sound: cueObject, properties: { Sound: cueObject },
  sourceFrames: 30, sourceRate: 30, timingBasis: "source-frames" }]);

const catalogIndex: Pick<NativeCatalogIndex, "lookup"> = {
  lookup: (key): NativeCatalogLookup => servedBundles.has(key)
    ? { status: "converted", key, namedGaps: [], record: { entityCatalogKey: key.slice("actor-sounds:".length) } }
    : { status: "not-in-catalog", key, reason: "not in catalog" },
};

function entity(id: string, patch: Partial<WorldEntity>): WorldEntity {
  return { id, kind: "npc", displayName: id, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, health: 100, maximumHealth: 100, animation: "idle", ...patch };
}

function fakeMixer() {
  const played: WorldAudioPlaybackReceipt[] = [], stoppedOwners: string[] = [], voices: { key: string; options: WorldAudioVoiceOptions }[] = [];
  let nextId = 0;
  return {
    played, stoppedOwners, voices,
    register: vi.fn(),
    release: vi.fn(),
    startVoice(key: string, options: WorldAudioVoiceOptions): WorldAudioVoice {
      voices.push({ key, options });
      return { id: ++nextId, key, owner: options.owner, bus: options.bus, loop: false, durationSeconds: 1, startedAt: 0, active: () => true,
        setGain() {}, setPosition() {}, stop() {} };
    },
    play(key: string, owner: string, offsetSeconds = 0): WorldAudioPlaybackReceipt {
      const receipt = { id: ++nextId, key, owner, contextTime: 0, offsetSeconds, durationSeconds: 1 };
      played.push(receipt);
      return receipt;
    },
    stopOwner(owner: string) { stoppedOwners.push(owner); },
  };
}

const unlistedHandness: WeaponHandnessOfItem = () => Promise.resolve({ status: "unlisted" });

function wiredWithFakes(initialEntities: readonly WorldEntity[] = [], appRandDraws: number[] = [],
  actionCueClipsByEntity: ReadonlyMap<string, ReadonlySet<string>> = new Map(), handnessOfItem: WeaponHandnessOfItem = unlistedHandness) {
  const listeners = new Set<(event: WorldEvent) => void>();
  const adapter = { subscribe(listener: (event: WorldEvent) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; } };
  const emit = (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); };
  const clocks = new Map<string, NativeActorClock>(), listedClipEvents = new Map<string, readonly ActorClipEvent[]>();
  const mixer = fakeMixer(), lifetime = new AbortController();
  const changes = vi.fn();
  const sounds = wireSpawnedActorSounds({ adapter, catalogIndex, mixer, signal: lifetime.signal,
    initialSpawns: initialEntities.map(initial => ({ type: "spawn", entity: initial, collision: null })),
    actionCueClips: entityId => actionCueClipsByEntity.get(entityId) ?? new Set(), appRand: () => appRandDraws.shift() ?? 0, handnessOfItem,
    clipEvents: entityId => listedClipEvents.get(entityId) ?? null, clipClock: entityId => clocks.get(entityId) ?? null,
    meleeAttackActionOf: entityId => { const clip = clocks.get(entityId)?.clip ?? null; return clip === null ? null : swordAttackPlayingClip(clip); },
    location: () => null, listener: () => null });
  const unsubscribeChanges = sounds.subscribe(changes);
  const clockAdvancersByEntity = new Map<string, ReturnType<typeof oneShotClipClockAdvancedToSeconds>>();
  const clockAt = (entityId: string, elapsedSeconds: number) => {
    const clockAdvancedTo = clockAdvancersByEntity.get(entityId) ?? oneShotClipClockAdvancedToSeconds(() => listedClipEvents.get(entityId) ?? []);
    clockAdvancersByEntity.set(entityId, clockAdvancedTo);
    clocks.set(entityId, clockAdvancedTo("atk01", elapsedSeconds));
    sounds.update();
  };
  return { sounds, emit, listeners, mixer, lifetime, changes, unsubscribeChanges, listedClipEvents, clockAt };
}

async function settle() {
  await new Promise(resolve => setTimeout(resolve, 0));
}

const texts = (sounds: ReturnType<typeof wiredWithFakes>["sounds"]) => sounds.entries().map(entry => entry.text);

beforeEach(() => { servedBundles.set("actor-sounds:npc:20001", syntheticBundle("actor-sounds:npc:20001")); });
afterEach(() => { servedBundles.clear(); loadedCatalogKeys.length = 0; });

describe("spawned actor sound wiring", () => {
  it("loads the actor-sounds bundle of a spawned npc once, binds its clip cues when its clip list exists, and plays a cue past its event time", async () => {
    const { sounds, emit, mixer, changes, listedClipEvents, clockAt } = wiredWithFakes();
    emit({ type: "spawn", entity: entity("npc-20001-1", { npcId: 20001 }), collision: null });
    expect(texts(sounds)).toEqual(["npc-20001-1: actor-sounds:npc:20001 loading"]);
    await settle();
    sounds.update();
    expect(texts(sounds)).toEqual(["npc-20001-1: actor-sounds:npc:20001 loaded, waiting for the native model clip list"]);
    listedClipEvents.set("npc-20001-1", clipEvents);
    clockAt("npc-20001-1", .3);
    expect(mixer.register).toHaveBeenCalledWith(cueKey, new Uint8Array([1]));
    expect(mixer.played).toEqual([]);
    clockAt("npc-20001-1", .5);
    expect(mixer.played.map(receipt => receipt.key)).toEqual([cueKey]);
    expect(loadedCatalogKeys).toEqual(["npc:20001"]);
    expect(sounds.entries()).toEqual([{ entityId: "npc-20001-1", tone: "info",
      text: `npc-20001-1: actor-sounds:npc:20001 bound 1 notify cues in atk01, 0 unbound; played 1, dropped 0, last ${cueObject} in atk01` }]);
    expect(changes).toHaveBeenCalled();
  });

  it("releases the binding of a removed entity and forgets it", async () => {
    const { sounds, emit, mixer, listedClipEvents, clockAt } = wiredWithFakes();
    emit({ type: "spawn", entity: entity("npc-20001-1", { npcId: 20001 }), collision: null });
    await settle();
    listedClipEvents.set("npc-20001-1", clipEvents);
    clockAt("npc-20001-1", .1);
    emit({ type: "despawn", entityId: "npc-20001-1" });
    expect(mixer.stoppedOwners).toHaveLength(1);
    expect(mixer.stoppedOwners[0]).toMatch(/^spawned-actor-sounds:\d+:npc-20001-1$/);
    expect(sounds.entries()).toEqual([]);
    clockAt("npc-20001-1", .5);
    expect(mixer.played).toEqual([]);
  });

  it("releases every sound key it registered once the entity despawns or the wiring is disposed", async () => {
    const { emit, mixer, lifetime, listedClipEvents, clockAt } = wiredWithFakes();
    const keysOf = (calls: readonly unknown[][]) => calls.map(call => call[0]).sort();
    emit({ type: "spawn", entity: entity("npc-20001-1", { npcId: 20001 }), collision: null });
    emit({ type: "spawn", entity: entity("npc-20001-2", { npcId: 20001 }), collision: null });
    await settle();
    listedClipEvents.set("npc-20001-1", clipEvents);
    clockAt("npc-20001-1", .1);
    expect(mixer.register).toHaveBeenCalledTimes(3);
    expect(mixer.release).not.toHaveBeenCalled();
    emit({ type: "despawn", entityId: "npc-20001-1" });
    expect(keysOf(mixer.release.mock.calls)).toEqual([cueKey, cueKey]);
    lifetime.abort();
    expect(keysOf(mixer.release.mock.calls)).toEqual(keysOf(mixer.register.mock.calls));
  });

  it("shows the reason of an entity without an actor-sounds record and loads nothing for it", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const { sounds, emit } = wiredWithFakes();
      emit({ type: "spawn", entity: entity("npc-20002-1", { npcId: 20002 }), collision: null });
      await settle();
      expect(sounds.entries()).toEqual([{ entityId: "npc-20002-1", tone: "warning", text: "npc-20002-1: actor-sounds:npc:20002 not in catalog" }]);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it("keys a spawned character by its chargrp index and ignores entities that are neither npc nor character", async () => {
    servedBundles.set("actor-sounds:character:3", syntheticBundle("actor-sounds:character:3"));
    const { sounds, emit } = wiredWithFakes();
    emit({ type: "spawn", entity: entity("character-3-1", { kind: "remote-player", characterTemplateIndex: 3 }), collision: null });
    emit({ type: "spawn", entity: entity("remote-1", { kind: "remote-player" }), collision: null });
    await settle();
    expect(loadedCatalogKeys).toEqual(["character:3", "character:3:attack-voice:0"]);
    expect(texts(sounds)).toEqual(["character-3-1: actor-sounds:character:3 loaded, waiting for the native model clip list; " +
      "attack voice group 0: actor-sounds:character:3:attack-voice:0 not in catalog"]);
  });

  it("releases the earlier binding when the same entity id spawns again", async () => {
    const { sounds, emit, mixer, listedClipEvents, clockAt } = wiredWithFakes();
    listedClipEvents.set("npc-20001-1", clipEvents);
    emit({ type: "spawn", entity: entity("npc-20001-1", { npcId: 20001 }), collision: null });
    await settle();
    clockAt("npc-20001-1", .1);
    emit({ type: "spawn", entity: entity("npc-20001-1", { npcId: 20001 }), collision: null });
    expect(mixer.stoppedOwners).toHaveLength(1);
    expect(texts(sounds)).toEqual(["npc-20001-1: actor-sounds:npc:20001 loading"]);
    expect(loadedCatalogKeys).toEqual(["npc:20001", "npc:20001"]);
  });

  it("releases every binding on dispose and on abort of the runtime signal, and ignores later events", async () => {
    servedBundles.set("actor-sounds:npc:20003", syntheticBundle("actor-sounds:npc:20003"));
    const disposed = wiredWithFakes();
    for (const [id, npcId] of [["npc-20001-1", 20001], ["npc-20003-1", 20003]] as const) {
      disposed.listedClipEvents.set(id, clipEvents);
      disposed.emit({ type: "spawn", entity: entity(id, { npcId }), collision: null });
    }
    await settle();
    disposed.sounds.update();
    disposed.sounds.dispose();
    expect(disposed.mixer.stoppedOwners).toHaveLength(2);
    expect(disposed.sounds.entries()).toEqual([]);
    expect(disposed.listeners.size).toBe(0);
    disposed.sounds.dispose();
    expect(disposed.mixer.stoppedOwners).toHaveLength(2);

    const aborted = wiredWithFakes();
    aborted.listedClipEvents.set("npc-20001-1", clipEvents);
    aborted.emit({ type: "spawn", entity: entity("npc-20001-1", { npcId: 20001 }), collision: null });
    await settle();
    aborted.sounds.update();
    aborted.lifetime.abort();
    expect(aborted.mixer.stoppedOwners).toHaveLength(1);
    expect(aborted.listeners.size).toBe(0);
  });

  it("reads the clip events of a listing, with the events that have no loaded clip, and none before the listing exists", () => {
    const orphan = parseActorClipEvents([{ animationSet: "Synthetic.anim", clip: "missing", normalizedTime: .2, timeSeconds: .2,
      type: "AnimNotify_Sound", object: "Synthetic.AnimNotify_Sound1", function: "None", sound: cueObject, properties: {},
      sourceFrames: 30, sourceRate: 30, timingBasis: "source-frames" }]);
    expect(actorClipListingEvents(null)).toBeNull();
    expect(actorClipListingEvents({ clips: [{ name: "atk01", durationSeconds: 1, events: clipEvents }], eventsWithoutClip: orphan }))
      .toEqual([...clipEvents, ...orphan]);
  });

  it("writes one sandbox-actor-sounds-note per spawned entity and rewrites the notes on every change", async () => {
    const dom = installMiniDom();
    try {
      const { sounds, emit } = wiredWithFakes();
      const attached = attachSandboxSheetWithFakes(dom, { index: fakeCatalogIndexOver(new Map()), actorSounds: sounds });
      emit({ type: "spawn", entity: entity("npc-20001-1", { npcId: 20001 }), collision: null });
      emit({ type: "spawn", entity: entity("npc-20002-1", { npcId: 20002 }), collision: null });
      await settle();
      const notes = attached.note("sandbox-actor-sounds-note");
      expect(notes.map(note => [note.textContent, note.dataset.tone])).toEqual([
        ["npc-20001-1: actor-sounds:npc:20001 loaded, waiting for the native model clip list", "info"],
        ["npc-20002-1: actor-sounds:npc:20002 not in catalog", "warning"],
      ]);
      emit({ type: "despawn", entityId: "npc-20001-1" });
      expect(attached.note("sandbox-actor-sounds-note").map(note => note.textContent)).toEqual(["npc-20002-1: actor-sounds:npc:20002 not in catalog"]);
      attached.release();
      expect(attached.note("sandbox-actor-sounds-note")).toHaveLength(0);
      attached.sheet.dispose();
    } finally { dom.restore(); }
  });

  it("drops a load that settles after the entity was removed", async () => {
    const { sounds, emit, mixer, listedClipEvents } = wiredWithFakes();
    listedClipEvents.set("npc-20001-1", clipEvents);
    emit({ type: "spawn", entity: entity("npc-20001-1", { npcId: 20001 }), collision: null });
    emit({ type: "despawn", entityId: "npc-20001-1" });
    await settle();
    sounds.update();
    expect(sounds.entries()).toEqual([]);
    expect(mixer.register).not.toHaveBeenCalled();
  });
});

describe("local player and combat sounds through the spawned actor sound wiring", () => {
  const fistObject = "ItemSound.Weapon_Fist.fist_1", fistKey = "native-combat:fist-1";
  const voiceObject = "ChrSound.MHFighter_Normal_Attack.MHFighter_Atk_1", voiceKey = "native-combat:voice-1";
  const npcDefenseObject = "MonSound.Public_Hit_Normal.Hit_Normal_3", npcDefenseKey = "native-combat:npc-defense";
  const npcDamageObject = "MonSound.gremlin.gremlin_dmg_1", npcDamageKey = "native-combat:npc-damage";
  const slotOf = (object: string, key: string) => ({ index: 0, reference: object, object, status: "exact-identity" as const, sourcePointer: "/synthetic/0", key });
  const soundSetOf = (selection: string, table: string, field: string, object: string, key: string) =>
    ({ selection, table, field, unadmitted: [], slots: [slotOf(object, key)] });
  const characterBundle: NativeCombatAudioBundle = { id: "actor-sounds:character:0", manifestSha256: "e".repeat(64),
    configNumbers: new Map([[nativeCombatConfigNumberName("CharSound", "Random"), 50], [nativeCombatConfigNumberName("CharSound", "Vol"), 250],
      [nativeCombatConfigNumberName("CharSound", "Radius"), 30]]),
    sounds: [{ key: fistKey, bytes: new Uint8Array([2]) }, { key: cueKey, bytes: new Uint8Array([1]) }],
    selections: [{ id: "character-0-chargrp", kind: "actor", label: "Fighter (chargrp row 0)", table: "chargrp", rowOrdinal: 0, numeric: {},
      roles: { attackItem: soundSetOf("character-0-chargrp", "chargrp", "attack_sound", fistObject, fistKey),
        defense: soundSetOf("character-0-chargrp", "chargrp", "defense_sound", cueObject, cueKey) } }] };
  const voiceBundle: NativeCombatAudioBundle = { id: "actor-sounds:character:0:attack-voice:0", manifestSha256: "d".repeat(64), configNumbers: new Map(),
    sounds: [{ key: voiceKey, bytes: new Uint8Array([3]) }],
    selections: [{ id: "character-0-chargrp-attack-voice-group-0", kind: "actor", label: "Fighter attackVoice group 0", table: "chargrp", rowOrdinal: 0, numeric: {},
      roles: { attackVoice: soundSetOf("character-0-chargrp-attack-voice-group-0", "chargrp", "voice_snd_hand", voiceObject, voiceKey) } }] };
  const gremlinBundle: NativeCombatAudioBundle = { id: "actor-sounds:npc:20001", manifestSha256: "c".repeat(64), configNumbers: new Map(),
    sounds: [{ key: npcDefenseKey, bytes: new Uint8Array([4]) }, { key: npcDamageKey, bytes: new Uint8Array([5]) }],
    selections: [{ id: "npc-20001-npcgrp", kind: "actor", label: "Gremlin", table: "npcgrp", rowOrdinal: 0, numeric: { soundRadius: 50, soundVolume: 250, soundRandom: 70 },
      roles: { defense: soundSetOf("npc-20001-npcgrp", "npcgrp", "defense_sound", npcDefenseObject, npcDefenseKey),
        damage: soundSetOf("npc-20001-npcgrp", "npcgrp", "damage_sound", npcDamageObject, npcDamageKey) } }] };
  const localPlayer = entity("local-player", { kind: "local-player", characterTemplateIndex: 0 });
  const gremlin = entity("npc-20001-1", { kind: "monster", npcId: 20001 });
  const clipEvent = (type: string, object: string, timeSeconds: number, sound: string | null = null, properties: Record<string, unknown> = {}) =>
    ({ animationSet: "Fighter.MFighter_anim", clip: "atk01", normalizedTime: timeSeconds, timeSeconds, type, object, function: "None", sound,
      properties, sourceFrames: 30, sourceRate: 30, timingBasis: "source-frames" });
  const attackClipEvents = parseActorClipEvents([clipEvent("AnimNotify_AttackItem", "Fighter.AnimNotify_AttackItem1", .2),
    clipEvent("AnimNotify_AttackVoice", "Fighter.AnimNotify_AttackVoice1", .25, null, { Random: 50, Volume: 250, Radius: 30 }),
    clipEvent("AnimNotify_AttackShot", "Fighter.AnimNotify_AttackShot1", .4), clipEvent("AnimNotify_Sound", "Fighter.AnimNotify_Sound1", .3, cueObject, { Sound: cueObject })]);

  beforeEach(() => {
    servedBundles.set(characterBundle.id, characterBundle);
    servedBundles.set(voiceBundle.id, voiceBundle);
    servedBundles.set(gremlinBundle.id, gremlinBundle);
  });

  it("loads the local player's character bundle and its attack voice group bundle from the initial spawns", async () => {
    const { sounds } = wiredWithFakes([localPlayer]);
    await settle();
    expect(loadedCatalogKeys).toEqual(["character:0", "character:0:attack-voice:0"]);
    expect(texts(sounds)).toEqual(["local-player: actor-sounds:character:0 loaded, waiting for the native model clip list; " +
      "attack voice group 0: actor-sounds:character:0:attack-voice:0 loaded"]);
  });

  it("leaves the AnimNotify_Sound cues of every clip the action cue preview admitted for a pawn to the preview, whatever its kind", async () => {
    servedBundles.set("actor-sounds:character:3", { ...characterBundle, id: "actor-sounds:character:3" });
    const previewClips = new Map([["local-player", new Set(["atk01"])], ["character-3-1", new Set(["atk01"])]]);
    const { emit, mixer, listedClipEvents, clockAt, sounds } = wiredWithFakes([localPlayer], [], previewClips);
    emit({ type: "spawn", entity: entity("character-3-1", { kind: "remote-player", characterTemplateIndex: 3 }), collision: null });
    emit({ type: "spawn", entity: entity("character-3-2", { kind: "remote-player", characterTemplateIndex: 3 }), collision: null });
    await settle();
    for (const id of ["local-player", "character-3-1", "character-3-2"]) listedClipEvents.set(id, attackClipEvents);
    for (const elapsedSeconds of [.1, .35, .9]) for (const id of ["local-player", "character-3-1", "character-3-2"]) clockAt(id, elapsedSeconds);
    expect(mixer.played.map(receipt => [receipt.key, receipt.owner.split(":").at(-1)])).toEqual([[cueKey, "character-3-2"]]);
    expect(texts(sounds)[1]).toBe("character-3-1: actor-sounds:character:3 bound 0 notify cues, 0 unbound; played 0, dropped 0; " +
      "action cue preview owns the notify cues in atk01; attack voice group 0: actor-sounds:character:3:attack-voice:0 not in catalog");
    expect(sounds.entries()[1]?.tone).toBe("info");
  });

  it("follows an attack record: the attacker's attackItem and attackVoice, then the target's defense and gated damage, and the hit again when the stopped position crosses the AttackShot once more", async () => {
    const { emit, mixer, listedClipEvents, clockAt, sounds } = wiredWithFakes([localPlayer], [0, 50, 0, 0, 70, 0, 0, 70, 0]);
    emit({ type: "spawn", entity: gremlin, collision: null });
    await settle();
    listedClipEvents.set("local-player", attackClipEvents);
    clockAt("local-player", .9);
    emit({ type: "update", entity: { ...localPlayer, animation: "attack", animationSequence: 1 } });
    emit({ type: "attack", attackerId: "local-player", targetId: gremlin.id, flags: 0, soulshot: false });
    clockAt("local-player", .1);
    clockAt("local-player", .5);
    const baseGain = nativePlaySoundGain(250, 30, null).gain;
    expect(mixer.voices.map(voice => [voice.key, voice.options.owner, voice.options.gain])).toEqual([
      [fistKey, "spawned-actor-combat:local-player", baseGain],
      [voiceKey, "spawned-actor-combat:local-player", baseGain],
      [npcDefenseKey, `spawned-actor-combat:${gremlin.id}`, baseGain],
      [npcDamageKey, `spawned-actor-combat:${gremlin.id}`, baseGain]]);
    expect(sounds.combatInspection().recent.map(record => [record.role, record.outcome])).toEqual([
      ["attackItem", "played"], ["attackVoice", "played"], ["defense", "played"], ["damage", "played"]]);
    clockAt("local-player", .9);
    expect(mixer.voices.slice(4).map(voice => voice.key)).toEqual([npcDefenseKey, npcDamageKey]);
    expect(sounds.combatInspection().recent.slice(4).map(record => [record.notify, record.role, record.outcome])).toEqual([
      ["Fighter.AnimNotify_AttackShot1", "defense", "played"], ["Fighter.AnimNotify_AttackShot1", "damage", "played"]]);
  });

  it("passes the attacker's targeted skill-cast event to the combat sounds, which stop its pending attack, so no later AttackShot plays the target's defense or damage", async () => {
    const { emit, mixer, listedClipEvents, clockAt, sounds } = wiredWithFakes([localPlayer], [0, 50, 0, 0, 70, 0]);
    emit({ type: "spawn", entity: gremlin, collision: null });
    await settle();
    listedClipEvents.set("local-player", attackClipEvents);
    clockAt("local-player", .9);
    emit({ type: "update", entity: { ...localPlayer, animation: "attack", animationSequence: 1 } });
    emit({ type: "attack", attackerId: "local-player", targetId: gremlin.id, flags: 0, soulshot: false });
    clockAt("local-player", .1);
    emit({ type: "skill-cast", casterId: "remote-caster", skillId: 3, level: 1, hitTimeMilliseconds: 1080, magicSkillUseFirstShortList: [], targetId: gremlin.id });
    expect(sounds.combatInspection().pendingAttackers).toEqual(["local-player"]);
    emit({ type: "skill-cast", casterId: "local-player", skillId: 3, level: 1, hitTimeMilliseconds: 1080, magicSkillUseFirstShortList: [], targetId: gremlin.id });
    clockAt("local-player", .5);
    expect(mixer.voices).toEqual([]);
    expect(sounds.combatInspection().recent.map(record => [record.role, record.outcome, record.detail]))
      .toEqual([["attack", "skipped", "targeted-skill-cast-stops-pending-attack: skill-shot-plays-no-hit-sound"]]);
  });

  it("plays attack voice group 0 for a pawn whose sole hand item weapongrp does not list, a filled non-weapon field (RW-4 q3)", async () => {
    const { emit, sounds } = wiredWithFakes([localPlayer]);
    await settle();
    emit({ type: "update", entity: { ...localPlayer, equipment: { "body-part:7": 2369 } } });
    await settle();
    expect(loadedCatalogKeys).toEqual(["character:0", "character:0:attack-voice:0"]);
    expect(texts(sounds)[0]).toMatch(/; attack voice group 0: actor-sounds:character:0:attack-voice:0 /);
  });

  describe("an armed attacker", () => {
    const servedHandnessOneItemId = 7826, shieldItemId = 18;
    const oneHandedVoiceObject = "ChrSound.MHFighter_Normal_Attack.MHFighter_1H_Atk_1", oneHandedVoiceKey = "native-combat:voice-1hs-1";
    const oneHandedVoiceBundle: NativeCombatAudioBundle = { id: "actor-sounds:character:0:attack-voice:1", manifestSha256: "b".repeat(64), configNumbers: new Map(),
      sounds: [{ key: oneHandedVoiceKey, bytes: new Uint8Array([6]) }],
      selections: [{ id: "character-0-chargrp-attack-voice-group-1", kind: "actor", label: "Fighter attackVoice group 1", table: "chargrp", rowOrdinal: 0, numeric: {},
        roles: { attackVoice: soundSetOf("character-0-chargrp-attack-voice-group-1", "chargrp", "voice_snd_1hs", oneHandedVoiceObject, oneHandedVoiceKey) } }] };
    const handnessOneWeapon: WeaponHandnessOfItem = itemId => Promise.resolve(itemId === servedHandnessOneItemId
      ? { status: "listed", record: { tag: 0, handness: 1, addBone: 0 } } : { status: "unlisted" });
    const armed = (equipment: NonNullable<WorldEntity["equipment"]>): WorldEvent => ({ type: "update", entity: { ...localPlayer, equipment } });

    beforeEach(() => { servedBundles.set(oneHandedVoiceBundle.id, oneHandedVoiceBundle); });

    it("loads attack voice group 1 for a sole handness 1 weapongrp item, plays its voice, lists the unbuilt weapongrp attackItem bundle and plays the hit on each AttackShot fire", async () => {
      const { emit, mixer, listedClipEvents, clockAt, sounds } = wiredWithFakes([localPlayer], [50, 0, 0, 70, 0, 0, 70, 0], new Map(), handnessOneWeapon);
      emit({ type: "spawn", entity: gremlin, collision: null });
      await settle();
      emit(armed({ "body-part:7": servedHandnessOneItemId }));
      expect(texts(sounds)[0]).toMatch(/; attack voice attack-voice-group-resolving$/);
      await settle();
      expect(loadedCatalogKeys).toEqual(["character:0", "npc:20001", "character:0:attack-voice:0", "character:0:attack-voice:1"]);
      expect(texts(sounds)[0]).toMatch(/; attack voice group 1: actor-sounds:character:0:attack-voice:1 loaded$/);
      expect(mixer.release).toHaveBeenCalledWith(voiceKey);
      listedClipEvents.set("local-player", attackClipEvents);
      clockAt("local-player", .9);
      emit({ type: "update", entity: { ...localPlayer, equipment: { "body-part:7": servedHandnessOneItemId }, animation: "attack", animationSequence: 1 } });
      emit({ type: "attack", attackerId: "local-player", targetId: gremlin.id, flags: 0, soulshot: false });
      clockAt("local-player", .1);
      clockAt("local-player", .5);
      expect(mixer.voices.map(voice => voice.key)).toEqual([oneHandedVoiceKey, npcDefenseKey, npcDamageKey]);
      expect(sounds.combatInspection().recent.map(record => [record.role, record.outcome, record.outcome === "played" ? record.object : record.detail])).toEqual([
        ["attackItem", "listed", "equipped-item-bundles-not-built:weapongrp/attackItem"], ["attackVoice", "played", oneHandedVoiceObject],
        ["defense", "played", npcDefenseObject], ["damage", "played", npcDamageObject]]);
      clockAt("local-player", .9);
      expect(mixer.voices.map(voice => voice.key)).toEqual([oneHandedVoiceKey, npcDefenseKey, npcDamageKey, npcDefenseKey, npcDamageKey]);
    });

    it("keeps attack voice group 1 when a head armor is worn beside the handness 1 weapon, reading only the weapon's handness", async () => {
      const handnessOfItem = vi.fn(handnessOneWeapon);
      const { emit, sounds } = wiredWithFakes([localPlayer], [], new Map(), handnessOfItem);
      await settle();
      emit(armed({ "body-part:6": 26, "body-part:7": servedHandnessOneItemId }));
      await settle();
      expect(handnessOfItem.mock.calls.map(call => call[0])).toEqual([servedHandnessOneItemId]);
      expect(loadedCatalogKeys).toEqual(["character:0", "character:0:attack-voice:0", "character:0:attack-voice:1"]);
      expect(texts(sounds)[0]).toMatch(/; attack voice group 1: actor-sounds:character:0:attack-voice:1 loaded$/);
    });

    it("keeps attack voice group 1 for a weapon beside a left hand item weapongrp does not list, which fills the left field as a non-weapon (RW-4 q3)", async () => {
      const handnessOfItem = vi.fn(handnessOneWeapon);
      const { emit, sounds } = wiredWithFakes([localPlayer], [], new Map(), handnessOfItem);
      await settle();
      emit(armed({ "body-part:7": servedHandnessOneItemId, "body-part:8": shieldItemId }));
      await settle();
      expect(handnessOfItem.mock.calls.map(call => call[0])).toEqual([servedHandnessOneItemId, shieldItemId]);
      expect(texts(sounds)[0]).toMatch(/; attack voice group 1: actor-sounds:character:0:attack-voice:1 loaded$/);
    });

    it("loads attack voice group 1 for the sword in the right hand beside a handness 0 shield in the left, as eq1-q1 shows", async () => {
      const pinned = liveCaptures.swordWithShieldWeaponType;
      const swordBesideShield: WeaponHandnessOfItem = itemId => Promise.resolve(itemId === pinned.swordItemId ? { status: "listed", record: { tag: 0, handness: 1, addBone: 0 } }
        : itemId === pinned.shieldItemId ? { status: "listed", record: { tag: 0, handness: 0, addBone: 0 } } : { status: "unlisted" });
      const { emit, sounds } = wiredWithFakes([localPlayer], [], new Map(), swordBesideShield);
      await settle();
      emit(armed({ "body-part:7": pinned.swordItemId, "body-part:8": pinned.shieldItemId }));
      await settle();
      expect(loadedCatalogKeys).toEqual(["character:0", "character:0:attack-voice:0", "character:0:attack-voice:1"]);
      expect(texts(sounds)[0]).toMatch(/; attack voice group 1: actor-sounds:character:0:attack-voice:1 loaded$/);
    });

    it("drops a weapon type resolve that the next equipment change superseded", async () => {
      let settleWeaponHandness: () => void = () => { throw new Error("the weapon handness was never read"); };
      const pendingWeaponHandness: WeaponHandnessOfItem = () => new Promise(resolve => {
        settleWeaponHandness = () => resolve({ status: "listed", record: { tag: 0, handness: 1, addBone: 0 } });
      });
      const { emit, sounds } = wiredWithFakes([localPlayer], [], new Map(), pendingWeaponHandness);
      await settle();
      emit(armed({ "body-part:7": servedHandnessOneItemId }));
      await settle();
      emit(armed({}));
      await settle();
      settleWeaponHandness();
      await settle();
      expect(loadedCatalogKeys).toEqual(["character:0", "character:0:attack-voice:0"]);
      expect(texts(sounds)[0]).toMatch(/; attack voice group 0: actor-sounds:character:0:attack-voice:0 loaded$/);
    });

    it("names a weapon type read that failed instead of keeping the earlier group", async () => {
      const { emit, sounds } = wiredWithFakes([localPlayer], [], new Map(), () => Promise.reject(new Error("weapongrp row 3 has no tag and handness")));
      await settle();
      emit(armed({ "body-part:7": servedHandnessOneItemId }));
      await settle();
      expect(texts(sounds)[0]).toMatch(/; attack voice attack-voice-group-failed: weapongrp row 3 has no tag and handness$/);
    });
  });
});
