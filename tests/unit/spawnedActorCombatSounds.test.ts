import { describe, expect, it } from "vitest";
import type { NativeActorClock } from "../../src/assets/native/NativeActor";
import { parseActorClipEvents, type ActorClipEvent } from "../../src/assets/native/actorClipEvents";
import { attackVoiceGroupOfEntity } from "../../src/audio/attackVoiceGroup";
import { parseNativeCombatManifest, type NativeCombatAudioBundle, type NativeCombatRole, type NativeCombatSoundSet } from "../../src/audio/loadNativeCombatAudio";
import { nativeCombatConfigNumberName } from "../../src/audio/nativeCombatConfigNumbers";
import { nativePawnSoundLedger } from "../../src/audio/nativePawnSounds";
import { nativePlaySoundGain } from "../../src/audio/nativePlaySoundGain";
import { attackHitBranch, attackItemSoundSettings, damageSoundSettings, sessionSeededAppRand } from "../../src/audio/spawnedActorCombatRoutes";
import { createSpawnedActorCombatSounds, type SpawnedActorCombatActor } from "../../src/audio/spawnedActorCombatSounds";
import type { WorldAudioVector, WorldAudioVoice, WorldAudioVoiceOptions } from "../../src/audio/WorldAudioMixer";
import type { WorldEntity } from "../../src/world/worldTypes";

const servedCharacterSoundConfig = new Map([[nativeCombatConfigNumberName("CharSound", "Random"), 50],
  [nativeCombatConfigNumberName("CharSound", "Vol"), 250], [nativeCombatConfigNumberName("CharSound", "Radius"), 30]]);

function soundSet(selection: string, table: string, field: string, objects: readonly string[], unadmittedCount = 0): NativeCombatSoundSet {
  return { selection, table, field,
    slots: objects.map((object, index) => ({ index, reference: object, object, status: "exact-identity" as const, sourcePointer: `/data/${field}/${index}`, key: `key:${object}` })),
    unadmitted: Array.from({ length: unadmittedCount }, (_, offset) => ({ index: objects.length + offset, reference: "", status: "empty" })) };
}

function actorBundle(id: string, table: string, roles: Partial<Record<NativeCombatRole, NativeCombatSoundSet>>,
  configNumbers: ReadonlyMap<string, number> = new Map(), numeric: Readonly<Record<string, number>> = {}): NativeCombatAudioBundle {
  return { id, manifestSha256: "f".repeat(64), configNumbers, sounds: [],
    selections: [{ id: `${id}-selection`, kind: "actor", label: id, table, rowOrdinal: 0, numeric, roles }] };
}

const fighterBundle = actorBundle("actor-sounds:character:0", "chargrp", {
  attackItem: soundSet("fighter", "chargrp", "attack_sound", ["ItemSound.fist_1", "ItemSound.fist_2", "ItemSound.fist_3"]),
  defense: soundSet("fighter", "chargrp", "defense_sound", ["ItemSound.armor_underwear_1"]),
  damage: soundSet("fighter", "chargrp", "damage_sound", ["ChrSound.MHFighter_Dmg_1"]),
}, servedCharacterSoundConfig);
const fighterVoiceBundle = actorBundle("actor-sounds:character:0:attack-voice:0", "chargrp", {
  attackVoice: soundSet("fighter-voice", "chargrp", "voice_snd_hand", ["ChrSound.MHFighter_Atk_1", "ChrSound.MHFighter_Atk_2"]),
});
const gremlinBundleId = "actor-sounds:npc:20001";
const gremlinRoles = {
  attackItem: soundSet("gremlin", "npcgrp", "attack_sound1", ["MonSound.gremlin_atk_1"]),
  defense: soundSet("gremlin", "npcgrp", "defense_sound1", ["MonSound.Hit_Normal_3"]),
  damage: soundSet("gremlin", "npcgrp", "damage_sound", ["MonSound.gremlin_dmg_1"]),
};
const gremlinRowNumbers = { soundRadius: 50, soundVolume: 250, soundRandom: 70 };
const gremlinBundle = actorBundle(gremlinBundleId, "npcgrp", gremlinRoles, new Map(), gremlinRowNumbers);

const greaterMusverenNpcId = 21622;
const greaterMusverenBundleId = `actor-sounds:npc:${greaterMusverenNpcId}`;
const greaterMusverenSourcePointer = "/npcgrp/1431";
const greaterMusverenServedManifest = { schemaVersion: 1, kind: "native-combat-audio-dependencies", sounds: [],
  selections: [{ id: "npc-21622-npcgrp", kind: "actor", label: "Greater Musveren", table: "npcgrp", rowOrdinal: 1431,
    numeric: { soundRadius: 50, soundVolume: 250, soundRandom: 70 },
    numericSource: { soundRadius: { decodedField: "sound_vol", sourcePointer: `${greaterMusverenSourcePointer}/sound_vol` },
      soundVolume: { decodedField: "sound_radius", sourcePointer: `${greaterMusverenSourcePointer}/sound_radius` },
      soundRandom: { decodedField: "sound_random", sourcePointer: `${greaterMusverenSourcePointer}/sound_random` } },
    roles: { attackItem: { field: "attack_sound1", slots: [{ index: 0, reference: "", status: "empty", dependencyId: null,
      sourcePointer: `${greaterMusverenSourcePointer}/attack_sound1/0` }] } } }] };
const greaterMusverenParsed = parseNativeCombatManifest(greaterMusverenServedManifest, "e".repeat(64), greaterMusverenBundleId);
const greaterMusverenBundle: NativeCombatAudioBundle = { id: greaterMusverenParsed.id, manifestSha256: greaterMusverenParsed.manifestSha256,
  selections: greaterMusverenParsed.selections, configNumbers: greaterMusverenParsed.configNumbers, sounds: [] };

const baseEntity = (id: string, patch: Partial<WorldEntity>): WorldEntity => ({ id, kind: "remote-player", displayName: id, position: { x: 0, y: 0, z: 0 },
  orientationRadians: 0, health: 100, maximumHealth: 100, animation: "idle", ...patch });

const attackClip = "Atk01_Hand_MFighter";
const notifyEvent = (type: string, object: string, timeSeconds: number, properties: Record<string, unknown> = {}) =>
  ({ animationSet: "Fighter.MFighter_anim", clip: attackClip, normalizedTime: timeSeconds, timeSeconds, type, object, function: "None", sound: null,
    properties, sourceFrames: 43, sourceRate: 30, timingBasis: "source-frames" });
const fighterAttackEventsWithVoice = (voiceProperties: Record<string, unknown>) => parseActorClipEvents([
  notifyEvent("AnimNotify_AttackShot", "Fighter.AnimNotify_AttackShot145", .42),
  notifyEvent("AnimNotify_AttackVoice", "Fighter.AnimNotify_AttackVoice64", .31, voiceProperties),
  notifyEvent("AnimNotify_AttackItem", "Fighter.AnimNotify_AttackItem118", .3666),
]);
const fighterAttackEvents = fighterAttackEventsWithVoice({ Random: 50, Volume: 250, Radius: 30 });

interface CombatSceneOptions {
  readonly draws?: number[];
  readonly fighter?: Partial<WorldEntity>;
  readonly target?: WorldEntity;
  readonly npcAttacker?: boolean;
  readonly attackerBundle?: NativeCombatAudioBundle;
  readonly targetBundle?: NativeCombatAudioBundle;
  readonly clipEvents?: readonly ActorClipEvent[];
  readonly locations?: ReadonlyMap<string, WorldAudioVector>;
  readonly listener?: WorldAudioVector;
}

function combatScene(options: CombatSceneOptions = {}) {
  const draws = [...options.draws ?? []];
  const voices: { key: string; options: WorldAudioVoiceOptions }[] = [], stoppedOwners: string[] = [];
  const mixer = {
    contextTime: () => 0,
    startVoice(key: string, voiceOptions: WorldAudioVoiceOptions): WorldAudioVoice {
      voices.push({ key, options: voiceOptions });
      return { id: voices.length, key, owner: voiceOptions.owner, bus: voiceOptions.bus, loop: false, durationSeconds: 2, startedAt: 0, active: () => true,
        setGain() {}, setPosition() {}, stop() {} };
    },
    stopOwner(owner: string) { stoppedOwners.push(owner); },
  };
  const pawnSounds = nativePawnSoundLedger(mixer);
  const pawnIdentity: Partial<WorldEntity> = options.npcAttacker ? { kind: "monster", npcId: 20001 } : { kind: "local-player", characterTemplateIndex: 0 };
  const fighter = baseEntity("local-player", { ...pawnIdentity, animation: "attack", animationSequence: 1, ...options.fighter });
  const target = options.target ?? baseEntity("npc-20001-1", { kind: "monster", npcId: 20001 });
  const attackerBundle = options.attackerBundle ?? (options.npcAttacker ? gremlinBundle : fighterBundle);
  const targetBundle = options.targetBundle ?? (target.npcId === undefined ? fighterBundle : gremlinBundle);
  const bundles = new Map<string, Omit<SpawnedActorCombatActor, "entity">>([
    [fighter.id, { sounds: { bundleId: attackerBundle.id, bundle: attackerBundle, reason: null },
      attackVoice: { bundleId: fighterVoiceBundle.id, bundle: fighterVoiceBundle, reason: null } }],
    [target.id, { sounds: { bundleId: targetBundle.id, bundle: targetBundle, reason: null }, attackVoice: null }],
  ]);
  const entities = new Map([[fighter.id, fighter], [target.id, target]]);
  let clock: NativeActorClock | null = null;
  const combat = createSpawnedActorCombatSounds({ mixer, pawnSounds, appRand: () => { const draw = draws.shift(); if (draw === undefined) throw new Error("appRand drawn more often than expected"); return draw; },
    actor: entityId => { const entity = entities.get(entityId); return entity ? { entity, ...bundles.get(entityId)! } : null; },
    clipEvents: () => options.clipEvents ?? fighterAttackEvents, clipClock: entityId => entityId === fighter.id ? clock : null,
    location: entityId => options.locations?.get(entityId) ?? null, listener: () => options.listener ?? null });
  const advanceTo = (elapsedSeconds: number) => {
    clock = { clip: attackClip, mode: "once", elapsedSeconds, durationSeconds: 43 / 30, playing: true, completed: false };
    combat.update();
  };
  const attack = (flags: number, soulshot = false) => {
    combat.recordAttack({ type: "attack", attackerId: fighter.id, targetId: target.id, flags, soulshot });
    advanceTo(0);
  };
  const records = () => combat.inspection().recent.map(record => [record.role, record.outcome, record.detail]);
  return { combat, voices, stoppedOwners, pawnSounds, entities, fighter, target, advanceTo, attack, records, draws };
}

describe("player combat sounds on a supplied attack", () => {
  it("plays chargrp attackItem at AttackItem, attackVoice at AttackVoice and the npcgrp defense and gated damage at AttackShot, in notify time order", () => {
    const scene = combatScene({ draws: [50, 1, 4, 0, 70, 0] });
    scene.attack(0);
    scene.advanceTo(.5);
    expect(scene.voices.map(voice => [voice.key, voice.options.owner])).toEqual([
      ["key:ChrSound.MHFighter_Atk_2", "spawned-actor-combat:local-player"],
      ["key:ItemSound.fist_2", "spawned-actor-combat:local-player"],
      ["key:MonSound.Hit_Normal_3", "spawned-actor-combat:npc-20001-1"],
      ["key:MonSound.gremlin_dmg_1", "spawned-actor-combat:npc-20001-1"]]);
    expect(scene.draws).toEqual([]);
  });

  it("passes float32(Vol / 255) as the PlaySound volume and plays the PlaySound output gain, the SoundVolume base with no listener", () => {
    const scene = combatScene({ draws: [0, 0, 0], target: baseEntity("character-0-1", { characterTemplateIndex: 0 }) });
    scene.combat.recordAttack({ type: "attack", attackerId: "local-player", targetId: "character-0-1", flags: 0x80, soulshot: false });
    scene.advanceTo(.4);
    const base = nativePlaySoundGain(250, 30, null).gain;
    expect(base).toBeCloseTo(250 / 255 * .2, 6);
    expect(scene.voices.map(voice => [voice.options.gain, voice.options.position])).toEqual([[base, undefined], [base, undefined]]);
    expect(scene.combat.inspection().recent.at(-1)).toMatchObject({ role: "attackItem", outcome: "played", playSoundVolume: 0.9803921580314636,
      gain: base, radiusUnits: 30, distanceUnits: null });
  });

  it("attenuates each combat sound by the PlaySound radius curve at the listener distance from the sounding pawn", () => {
    const scene = combatScene({ draws: [0, 0, 0, 0, 0, 0], locations: new Map([["local-player", [0, 1, 0]], ["npc-20001-1", [4, 1, 0]]]), listener: [0, 1, 3] });
    scene.attack(0);
    scene.advanceTo(.5);
    const attacker = nativePlaySoundGain(250, 30, 300), target = nativePlaySoundGain(250, 50, 500);
    expect(attacker.gain).toBeLessThan(attacker.base);
    expect(scene.voices.map(voice => [voice.key, voice.options.gain, voice.options.position])).toEqual([
      ["key:ChrSound.MHFighter_Atk_1", attacker.gain, [0, 1, 0]], ["key:ItemSound.fist_1", attacker.gain, [0, 1, 0]],
      ["key:MonSound.Hit_Normal_3", target.gain, [4, 1, 0]], ["key:MonSound.gremlin_dmg_1", target.gain, [4, 1, 0]]]);
    expect(scene.combat.inspection().recent.map(record => record.distanceUnits)).toEqual([300, 300, 500, 500]);
  });

  it.each([
    [0x40 | 0x20 | 0x10, false, "shield", "shield-defense-fallback"],
    [0x20 | 0x10, false, "critical", "equipped-item-bundles-not-built:[EtcSound] CriticalSound"],
    [0x10, false, "soulshot", "equipped-item-bundles-not-built:[EtcSound] SoulShotSound"],
    [0, true, "soulshot", "equipped-item-bundles-not-built:[EtcSound] SoulShotSound"],
  ])("follows the CA-1 hit order for flags %i (soulshot %s): the %s branch is listed and the damage still follows", (flags, soulshot, role, detail) => {
    const scene = combatScene({ draws: [0, 0, 0, 70, 0] });
    scene.combat.recordAttack({ type: "attack", attackerId: "local-player", targetId: "npc-20001-1", flags, soulshot });
    scene.advanceTo(.4);
    scene.advanceTo(.45);
    expect(scene.records().slice(2)).toEqual([[role, "listed", detail], ["damage", "played", expect.stringContaining("npcgrp.damage_sound[1/1]")]]);
  });

  it("orders the hit branches miss, shield, critical, soulshot, then defense", () => {
    expect([0x80 | 0x40, 0x40 | 0x20, 0x20 | 0x10, 0x10, 0].map(flags => attackHitBranch(flags, false)))
      .toEqual(["miss", "shield", "critical", "soulshot", "defense"]);
    expect(attackHitBranch(0, true)).toBe("soulshot");
  });

  it("lists a missed AttackShot and plays no hit or damage sound", () => {
    const scene = combatScene({ draws: [0, 0, 0] });
    scene.combat.recordAttack({ type: "attack", attackerId: "local-player", targetId: "npc-20001-1", flags: 0x80, soulshot: false });
    scene.advanceTo(.4);
    scene.advanceTo(.45);
    expect(scene.records().slice(2)).toEqual([["miss", "listed", "attack-miss-sound-route-unverified"]]);
    expect(scene.voices).toHaveLength(2);
  });

  it("admits the player damage sound at appRand() % 100 = Random 50 and rejects it at 51, from the target bundle config", () => {
    const target = baseEntity("character-0-1", { characterTemplateIndex: 0 });
    const admitted = combatScene({ draws: [0, 0, 0, 0, 150, 0], target });
    admitted.combat.recordAttack({ type: "attack", attackerId: "local-player", targetId: target.id, flags: 0, soulshot: false });
    admitted.advanceTo(.4); admitted.advanceTo(.45);
    expect(admitted.records().slice(2).map(([role, outcome]) => [role, outcome])).toEqual([["defense", "played"], ["damage", "played"]]);
    const rejected = combatScene({ draws: [0, 0, 0, 0, 51], target });
    rejected.combat.recordAttack({ type: "attack", attackerId: "local-player", targetId: target.id, flags: 0, soulshot: false });
    rejected.advanceTo(.4); rejected.advanceTo(.45);
    expect(rejected.records().at(-1)).toEqual(["damage", "skipped", "appRand() % 100 = 51 > Random 50 (GetDamageSound 0x1061f9a0 (verified-ca1) "
      + "chargrp list at ALAudio.int [CharSound] Vol and Radius in actor-sounds:character:0, [CharSound] Random)"]);
    expect(rejected.voices.map(voice => voice.key)).toEqual(["key:ChrSound.MHFighter_Atk_1", "key:ItemSound.fist_1", "key:ItemSound.armor_underwear_1"]);
  });

  it("names the verified getter and its numbers in each record and the verified npcgrp column binding on NPC numbers", () => {
    const scene = combatScene({ draws: [0, 0, 0, 0, 0, 0] });
    scene.attack(0);
    scene.advanceTo(.5);
    const details = Object.fromEntries(scene.combat.inspection().recent.map(record => [record.role, record.detail]));
    expect(details.attackVoice).toContain("AnimNotify_AttackVoice 0x106bd860 Fighter.AnimNotify_AttackVoice64 Volume +0x38, Radius +0x3c and Random +0x40 (verified-ca2)");
    expect(details.attackItem).toContain("GetAttackItemSound 0x1061ec50 (verified-ca2 :13, verified-ca1 Corrected :29) chargrp list at ALAudio.int [CharSound] Vol and Radius");
    expect(details.defense).toContain("GetDefenseItemSound 0x1061f0a0 (verified-ca2) npcgrp list at +0xd0 vol and +0xcc radius in actor-sounds:npc:20001 "
      + "(column binding verified-ca3 :9-10)");
    expect(Object.values(details).join(" ")).not.toContain("unverified");
  });

  it("plays a player target's chargrp defense with no chance draw at [CharSound] 250 and 30 at the target location", () => {
    const target = baseEntity("character-0-1", { characterTemplateIndex: 0 });
    const scene = combatScene({ draws: [0, 0, 0, 0, 150, 0], target, locations: new Map([["local-player", [0, 1, 0]], [target.id, [4, 1, 0]]]), listener: [0, 1, 3] });
    scene.combat.recordAttack({ type: "attack", attackerId: "local-player", targetId: target.id, flags: 0, soulshot: false });
    scene.advanceTo(.45);
    expect(scene.combat.inspection().recent.find(record => record.role === "defense")).toMatchObject({ pawnId: target.id, outcome: "played",
      object: "ItemSound.armor_underwear_1", playSoundVolume: Math.fround(250 / 255), radiusUnits: 30 });
    expect(scene.voices.find(voice => voice.key === "key:ItemSound.armor_underwear_1")?.options.position).toEqual([4, 1, 0]);
    expect(scene.draws).toEqual([]);
  });

  it("plays an NPC target's npcgrp defense at its row radius 50 and volume 250 at the target location", () => {
    const scene = combatScene({ draws: [0, 0, 0, 0, 0, 0], locations: new Map([["npc-20001-1", [4, 1, 0]]]), listener: [0, 1, 3] });
    scene.attack(0);
    scene.advanceTo(.45);
    expect(scene.combat.inspection().recent.find(record => record.role === "defense")).toMatchObject({ pawnId: "npc-20001-1", outcome: "played",
      object: "MonSound.Hit_Normal_3", playSoundVolume: Math.fround(250 / 255), radiusUnits: 50 });
    expect(scene.voices.find(voice => voice.key === "key:MonSound.Hit_Normal_3")?.options.position).toEqual([4, 1, 0]);
  });

  it.each([
    ["no defense list", actorBundle(gremlinBundleId, "npcgrp", { attackItem: gremlinRoles.attackItem, damage: gremlinRoles.damage }, new Map(), gremlinRowNumbers),
      "combat-role-absent:actor-sounds:npc:20001/defense"],
    ["no row numbers", actorBundle(gremlinBundleId, "npcgrp", gremlinRoles), "npcgrp-sound-numbers-absent:actor-sounds:npc:20001"],
  ])("plays no defense for an NPC target with %s and never falls to the chargrp list", (_case, targetBundle, detail) => {
    const scene = combatScene({ draws: [0, 0, 0, 0, 0], targetBundle });
    scene.attack(0);
    scene.advanceTo(.45);
    expect(scene.records().find(([role]) => role === "defense")).toEqual(["defense", "listed", detail]);
    expect(scene.voices.map(voice => voice.key)).not.toContain("key:ItemSound.armor_underwear_1");
    expect(scene.voices.map(voice => voice.key)).not.toContain("key:MonSound.Hit_Normal_3");
  });

  it("plays the attack voice at the notify Volume and Radius, not the attacker [CharSound], and lists a notify without them", () => {
    const scene = combatScene({ draws: [0, 0], clipEvents: fighterAttackEventsWithVoice({ Random: 50, Volume: 200, Radius: 40 }) });
    scene.attack(0x80);
    scene.advanceTo(.32);
    expect(scene.combat.inspection().recent.at(-1)).toMatchObject({ role: "attackVoice", outcome: "played", playSoundVolume: Math.fround(200 / 255),
      radiusUnits: 40, gain: nativePlaySoundGain(200, 40, null).gain });
    const silent = combatScene({ clipEvents: fighterAttackEventsWithVoice({ Random: 50 }) });
    silent.attack(0x80);
    silent.advanceTo(.32);
    expect(silent.records()).toEqual([["attackVoice", "listed", "attack-voice-notify-volume-or-radius-absent:Fighter.AnimNotify_AttackVoice64"]]);
  });

  it("admits the attack voice at appRand() % 100 = the notify Random and rejects it at Random + 1 before the pick, at the attacker location", () => {
    const notifyEvents = fighterAttackEventsWithVoice({ Random: 30, Volume: 200, Radius: 40 });
    const admitted = combatScene({ draws: [130, 0], clipEvents: notifyEvents, locations: new Map([["local-player", [0, 1, 0]], ["npc-20001-1", [4, 1, 0]]]),
      listener: [0, 1, 3] });
    admitted.attack(0x80);
    admitted.advanceTo(.32);
    expect(admitted.combat.inspection().recent.at(-1)).toMatchObject({ role: "attackVoice", outcome: "played", pawnId: "local-player",
      playSoundVolume: Math.fround(200 / 255), radiusUnits: 40 });
    expect(admitted.voices.map(voice => voice.options.position)).toEqual([[0, 1, 0]]);
    const rejected = combatScene({ draws: [31], clipEvents: notifyEvents });
    rejected.attack(0x80);
    rejected.advanceTo(.32);
    expect(rejected.records()).toEqual([["attackVoice", "skipped", "appRand() % 100 = 31 > notify threshold 30"]]);
  });

  it("skips an AttackVoice pick whose sound still plays on the attacker", () => {
    const scene = combatScene({ draws: [0, 1] });
    scene.pawnSounds.started("local-player", "ChrSound.MHFighter_Atk_2", "spawned-actor-combat:local-player", 5);
    scene.attack(0x80);
    scene.advanceTo(.32);
    expect(scene.records()).toEqual([["attackVoice", "skipped", "chargrp.voice_snd_hand[2/2] IsPlaying: ChrSound.MHFighter_Atk_2 still playing on local-player"]]);
    expect(scene.voices).toEqual([]);
  });

  it("skips an AttackItem pick whose sound still plays on the attacker, whichever owner started it", () => {
    const scene = combatScene({ draws: [0, 1, 1] });
    scene.pawnSounds.started("local-player", "itemsound.FIST_2", "native-action:1:local-player", 5);
    scene.attack(0x80);
    scene.advanceTo(.4);
    expect(scene.records()).toEqual([["attackVoice", "played", expect.any(String)],
      ["attackItem", "skipped", "chargrp.attack_sound[2/3] IsPlaying: ItemSound.fist_2 still playing on local-player"]]);
  });

  it("plays an unarmed player's AttackItem by appRand() % count with no chance draw, at [CharSound] 250 and 30 at the attacker location", () => {
    const scene = combatScene({ draws: [0, 0, 5], locations: new Map([["local-player", [0, 1, 0]]]), listener: [0, 1, 0] });
    scene.attack(0x80);
    scene.advanceTo(.4);
    expect(scene.combat.inspection().recent.at(-1)).toMatchObject({ role: "attackItem", outcome: "played", pawnId: "local-player", object: "ItemSound.fist_3",
      playSoundVolume: Math.fround(250 / 255), radiusUnits: 30, distanceUnits: 0 });
    expect(scene.voices.at(-1)?.options.position).toEqual([0, 1, 0]);
    expect(scene.draws).toEqual([]);
  });

  it("picks appRand() % count over the whole original list and leaves an unadmitted original slot silent", () => {
    const scene = combatScene();
    const withEmptySlot = { ...fighterBundle, selections: [{ ...fighterBundle.selections[0]!, roles: { ...fighterBundle.selections[0]!.roles,
      attackItem: soundSet("fighter", "chargrp", "attack_sound", ["ItemSound.fist_1"], 3) } }] };
    const combat = createSpawnedActorCombatSounds({ mixer: { startVoice: () => null, stopOwner() {} }, pawnSounds: scene.pawnSounds, appRand: () => 3,
      actor: entityId => entityId === "local-player" ? { entity: scene.fighter, sounds: { bundleId: withEmptySlot.id, bundle: withEmptySlot, reason: null }, attackVoice: null } : null,
      clipEvents: () => fighterAttackEvents, clipClock: () => ({ clip: attackClip, mode: "once", elapsedSeconds: .37, durationSeconds: 43 / 30, playing: true, completed: false }),
      location: () => null, listener: () => null });
    combat.recordAttack({ type: "attack", attackerId: "local-player", targetId: "npc-20001-1", flags: 0x80, soulshot: false });
    combat.update();
    expect(combat.inspection().recent.find(record => record.role === "attackItem")?.detail).toBe("chargrp.attack_sound[4/4] is an unadmitted original slot");
  });

  it("lists the attackItem of an attacker with an undecoded hand slot item and the armorgrp defense of a target in upper armor", () => {
    const scene = combatScene({ draws: [0, 0, 0, 0], fighter: { equipment: { "body-part:7": 2369 } },
      target: baseEntity("character-0-2", { characterTemplateIndex: 0, equipment: { upper: 1101 } }) });
    scene.attack(0);
    scene.advanceTo(.5);
    expect(scene.records().map(([role, outcome, detail]) => [role, outcome, outcome === "played" ? "" : detail])).toEqual([
      ["attackVoice", "played", ""], ["attackItem", "listed", "attack-item-hand-slot-undecoded:2369"],
      ["defense", "listed", "equipped-item-bundles-not-built:armorgrp/defense"], ["damage", "played", ""]]);
  });

  it("plays the chargrp attackItem of an attacker in upper armor only, and lists the defense of a target with only undecoded body-part items", () => {
    const scene = combatScene({ draws: [0, 0, 0, 0, 0], fighter: { equipment: { upper: 1101 } },
      target: baseEntity("character-0-2", { characterTemplateIndex: 0, equipment: { "body-part:7": 2369 } }) });
    scene.attack(0);
    scene.advanceTo(.5);
    expect(scene.records().map(([role, outcome, detail]) => [role, outcome, outcome === "played" ? "" : detail])).toEqual([
      ["attackVoice", "played", ""], ["attackItem", "played", ""],
      ["defense", "listed", "defense-armor-slot-undecoded:2369"], ["damage", "played", ""]]);
  });

  it("plays an NPC attacker's AttackItem from its npcgrp attack list at row volume 250 and radius 50 at the attacker, with no chance draw", () => {
    const scene = combatScene({ npcAttacker: true, draws: [0], locations: new Map([["local-player", [0, 1, 0]]]), listener: [0, 1, 0] });
    scene.attack(0x80);
    scene.advanceTo(.45);
    expect(scene.records().map(([role, outcome]) => [role, outcome])).toEqual([["attackVoice", "skipped"], ["attackItem", "played"], ["miss", "listed"]]);
    const attackItem = scene.combat.inspection().recent.find(record => record.role === "attackItem")!;
    expect(attackItem).toMatchObject({ pawnId: "local-player", object: "MonSound.gremlin_atk_1", playSoundVolume: Math.fround(250 / 255), radiusUnits: 50,
      distanceUnits: 0, gain: nativePlaySoundGain(250, 50, 0).gain });
    expect(attackItem.detail).toBe("npcgrp.attack_sound1[1/1] MonSound.gremlin_atk_1; GetAttackItemSound 0x1061ec50 NPC step (verified-ca3 :7-8) npcgrp list "
      + "at +0xd0 vol and +0xcc radius in actor-sounds:npc:20001 (column binding verified-ca3 :9-10): Vol 250, Radius 50");
    expect(scene.voices.map(voice => [voice.key, voice.options.position])).toEqual([["key:MonSound.gremlin_atk_1", [0, 1, 0]]]);
    expect(scene.draws).toEqual([]);
  });

  it("plays nothing for an NPC whose npcgrp attack list holds only an empty name and names npc-attack-item-list-empty with no outputs", () => {
    const scene = combatScene({ npcAttacker: true, attackerBundle: greaterMusverenBundle, draws: [7],
      fighter: { kind: "monster", npcId: greaterMusverenNpcId } });
    scene.attack(0x80);
    scene.advanceTo(.45);
    expect(scene.records()).toEqual([["attackVoice", "skipped", "attack-voice-npc-attacker-rejected"],
      ["attackItem", "skipped", "npc-attack-item-list-empty: npcgrp.attack_sound1[1/1] names no sound, so the getter returns null"],
      ["miss", "listed", "attack-miss-sound-route-unverified"]]);
    expect(scene.combat.inspection().recent.find(record => record.role === "attackItem")).toMatchObject({ object: null, playSoundVolume: null, gain: null,
      radiusUnits: null, distanceUnits: null });
    expect(scene.voices).toEqual([]);
    expect(scene.draws).toEqual([]);
  });

  it("names npc-attack-item-name-none when the appRand() % count pick lands on an empty name of a longer NPC list", () => {
    const withEmptyName = actorBundle(gremlinBundleId, "npcgrp", { ...gremlinRoles,
      attackItem: soundSet("gremlin", "npcgrp", "attack_sound1", ["MonSound.gremlin_atk_1"], 1) }, new Map(), gremlinRowNumbers);
    const scene = combatScene({ npcAttacker: true, attackerBundle: withEmptyName, draws: [3] });
    scene.attack(0x80);
    scene.advanceTo(.45);
    expect(scene.records()[1]).toEqual(["attackItem", "skipped", "npc-attack-item-name-none: npcgrp.attack_sound1[2/2] names no sound, so the getter returns null"]);
    expect(scene.voices).toEqual([]);
  });

  it("reads the served Greater Musveren npcgrp row by native offset: radius +0xcc 50, volume +0xd0 250 and chance +0xd4 70", () => {
    const musveren = baseEntity("npc-21622-1", { kind: "monster", npcId: greaterMusverenNpcId });
    expect(greaterMusverenParsed.selections[0]!.numeric).toEqual({ soundRadius: 50, soundVolume: 250, soundRandom: 70 });
    expect(attackItemSoundSettings(musveren, greaterMusverenBundle)).toMatchObject({ radiusUnits: 50, volume: 250 });
    expect(damageSoundSettings(musveren, greaterMusverenBundle)).toMatchObject({ radiusUnits: 50, volume: 250, chancePercent: 70 });
    expect(attackItemSoundSettings(musveren, greaterMusverenBundle)).not.toHaveProperty("chancePercent");
  });

  it("takes the weapon step first for an NPC attacker, so an undecoded hand item lists the AttackItem with no draw and no npcgrp pick", () => {
    const scene = combatScene({ npcAttacker: true, fighter: { equipment: { "body-part:7": 2369 } } });
    scene.attack(0x80);
    scene.advanceTo(.45);
    expect(scene.records()[1]).toEqual(["attackItem", "listed", "attack-item-hand-slot-undecoded:2369"]);
    expect(scene.voices).toEqual([]);
  });

  it("skips an NPC AttackItem pick whose sound still plays on the attacker", () => {
    const scene = combatScene({ npcAttacker: true, draws: [0] });
    scene.pawnSounds.started("local-player", "MonSound.gremlin_atk_1", "spawned-actor-combat:local-player", 5);
    scene.attack(0x80);
    scene.advanceTo(.45);
    expect(scene.records()[1]).toEqual(["attackItem", "skipped", "npcgrp.attack_sound1[1/1] IsPlaying: MonSound.gremlin_atk_1 still playing on local-player"]);
    expect(scene.voices).toEqual([]);
  });

  it("drops an attack record once the attacker starts another animation, so its notifies play nothing", () => {
    const scene = combatScene();
    scene.attack(0);
    scene.entities.set("local-player", { ...scene.fighter, animationSequence: 2 });
    scene.advanceTo(.5);
    expect(scene.records()).toEqual([]);
    expect(scene.combat.inspection().pendingAttackers).toEqual([]);
  });

  it("names an attack record whose attacker is not tracked instead of dropping it silently", () => {
    const scene = combatScene();
    scene.combat.recordAttack({ type: "attack", attackerId: "remote-9", targetId: "npc-20001-1", flags: 0, soulshot: false });
    scene.combat.update();
    expect(scene.records()).toEqual([["attack", "listed", "attack-attacker-absent:remote-9"]]);
    expect(scene.combat.inspection().pendingAttackers).toEqual([]);
  });

  it("names the open gaps in the inspection and stops the voices of released pawns", () => {
    const scene = combatScene({ draws: [50, 1, 4, 0, 70, 0] });
    const gapNames = scene.combat.inspection().namedGaps.map(gap => gap.name);
    expect(gapNames).toEqual(["cursed-weapon-level-source", "riding-weapon-type", "soulshot-wire-argument-hop", "shield-defense-fallback",
      "equipped-item-bundles-not-built", "skill-effect-shot-upstream-gates-unaudited", "process-hit-wall-defense-not-ported", "attack-miss-sound-route-unverified"]);
    for (const retiredGap of ["attack-notify-volume-route-unverified", "defense-item-sound-settings-unverified", "attack-voice-threshold-comparison-unverified",
      "npc-attack-item-branch-unverified", "npcgrp-sound-radius-column-binding"]) {
      expect(gapNames).not.toContain(retiredGap);
    }
    scene.attack(0);
    scene.advanceTo(.5);
    scene.combat.dispose();
    expect(scene.stoppedOwners.sort()).toEqual(["spawned-actor-combat:local-player", "spawned-actor-combat:npc-20001-1"]);
  });

  it("draws appRand from a session-seeded stream that repeats for the same session seed", () => {
    const first = sessionSeededAppRand(7), second = sessionSeededAppRand(7);
    const firstDraws = [first(), first(), first()];
    expect([second(), second(), second()]).toEqual(firstDraws);
    expect(firstDraws.every(draw => Number.isInteger(draw) && draw >= 0)).toBe(true);
  });
});

describe("attack voice group g from the verified CA-1 rules", () => {
  it("gives a pawn with no hand slot item group 0, also with only an upper item", () => {
    expect(attackVoiceGroupOfEntity({})).toEqual({ status: "resolved", group: 0 });
    expect(attackVoiceGroupOfEntity({ equipment: { upper: 1101 } })).toEqual({ status: "resolved", group: 0 });
  });

  it("names the undecoded hand slots of a pawn with body-part items instead of guessing its group", () => {
    expect(attackVoiceGroupOfEntity({ equipment: { "body-part:7": 2369, "body-part:8": 18 } }))
      .toEqual({ status: "unresolved", reason: "attack-voice-hand-slot-undecoded:18,2369" });
  });
});
