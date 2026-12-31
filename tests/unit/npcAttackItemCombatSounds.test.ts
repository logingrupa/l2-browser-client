import { describe, expect, it } from "vitest";
import { parseNativeCombatManifest, type NativeCombatAudioBundle } from "../../src/audio/loadNativeCombatAudio";
import { nativePlaySoundGain } from "../../src/audio/nativePlaySoundGain";
import { attackItemSoundSettings, damageSoundSettings } from "../../src/audio/spawnedActorCombatRoutes";
import { actorBundle, baseEntity, combatScene, gremlinBundleId, gremlinRoles, gremlinRowNumbers, soundSet } from "./support/spawnedActorCombatScene";

const greaterMusverenNpcId = 21622;
const greaterMusverenBundleId = `actor-sounds:npc:${greaterMusverenNpcId}`;
const greaterMusverenSourcePointer = "/npcgrp/1431";
const greaterMusverenServedManifest = { schemaVersion: 1, kind: "native-combat-audio-dependencies", sounds: [],
  selections: [{ id: "npc-21622-npcgrp", kind: "actor", label: "Greater Musveren", table: "npcgrp", rowOrdinal: 1431,
    numeric: { soundRadius: 50, soundVolume: 250, soundRandom: 70 },
    numericSource: { soundRadius: { decodedField: "sound_radius", sourcePointer: `${greaterMusverenSourcePointer}/sound_radius` },
      soundVolume: { decodedField: "sound_vol", sourcePointer: `${greaterMusverenSourcePointer}/sound_vol` },
      soundRandom: { decodedField: "sound_random", sourcePointer: `${greaterMusverenSourcePointer}/sound_random` } },
    roles: { attackItem: { field: "attack_sound1", slots: [{ index: 0, reference: "", status: "empty", dependencyId: null,
      sourcePointer: `${greaterMusverenSourcePointer}/attack_sound1/0` }] } } }] };
const greaterMusverenParsed = parseNativeCombatManifest(greaterMusverenServedManifest, "e".repeat(64), greaterMusverenBundleId);
const greaterMusverenBundle: NativeCombatAudioBundle = { id: greaterMusverenParsed.id, manifestSha256: greaterMusverenParsed.manifestSha256,
  selections: greaterMusverenParsed.selections, configNumbers: greaterMusverenParsed.configNumbers, sounds: [] };

describe("NPC attacker AttackItem sounds on a supplied attack", () => {
  it("plays an NPC attacker's AttackItem from its npcgrp attack list at row volume 250 and radius 50 at the attacker, with no chance draw", () => {
    const scene = combatScene({ npcAttacker: true, draws: [0], locations: new Map([["local-player", [0, 1, 0]]]), listener: [0, 1, 0] });
    scene.attack(0x80);
    scene.advanceTo(.4);
    scene.advanceTo(.45);
    expect(scene.records().map(([role, outcome]) => [role, outcome])).toEqual([["attackVoice", "skipped"], ["attackItem", "played"], ["miss", "skipped"]]);
    const attackItem = scene.combat.inspection().recent.find(record => record.role === "attackItem")!;
    expect(attackItem).toMatchObject({ pawnId: "local-player", object: "MonSound.gremlin_atk_1", playSoundVolume: Math.fround(250 / 255), radiusUnits: 50,
      distanceUnits: 0, gain: nativePlaySoundGain(250, 50, 0).gain });
    expect(attackItem.detail).toBe("npcgrp.attack_sound1[1/1] MonSound.gremlin_atk_1; GetAttackItemSound 0x1061ec50 NPC step (verified-ca3 :7-8) npcgrp list "
      + "at +0xd0 vol and +0xcc radius (column binding verified-ca3 :9-10) in actor-sounds:npc:20001: Vol 250, Radius 50");
    expect(scene.voices.map(voice => [voice.key, voice.options.position])).toEqual([["key:MonSound.gremlin_atk_1", [0, 1, 0]]]);
    expect(scene.draws).toEqual([]);
  });

  it("plays nothing for an NPC whose npcgrp attack list holds only an empty name and names npc-attack-item-list-empty with no outputs", () => {
    const scene = combatScene({ npcAttacker: true, attackerBundle: greaterMusverenBundle, draws: [7],
      fighter: { kind: "monster", npcId: greaterMusverenNpcId } });
    scene.attack(0x80);
    scene.advanceTo(.4);
    scene.advanceTo(.45);
    expect(scene.records()).toEqual([["attackVoice", "skipped", "attack-voice-npc-attacker-rejected"],
      ["attackItem", "skipped", "npc-attack-item-list-empty: npcgrp.attack_sound1[1/1] names no sound, so the getter returns null"],
      ["miss", "skipped", "attack-miss-no-impact-sound"]]);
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
    scene.advanceTo(.4);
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

  it("takes the weapon step first for an NPC attacker, so a hand item whose weapon type is unread lists the AttackItem with no draw and no npcgrp pick", () => {
    const scene = combatScene({ npcAttacker: true, fighter: { equipment: { "body-part:7": 2369 } } });
    scene.attack(0x80);
    scene.advanceTo(.4);
    scene.advanceTo(.45);
    expect(scene.records()[1]).toEqual(["attackItem", "listed", "attack-item-weapon-type-unread:2369"]);
    expect(scene.voices).toEqual([]);
  });

  it("skips an NPC AttackItem pick whose sound still plays on the attacker", () => {
    const scene = combatScene({ npcAttacker: true, draws: [0] });
    scene.pawnSounds.started("local-player", "MonSound.gremlin_atk_1", "spawned-actor-combat:local-player", 5);
    scene.attack(0x80);
    scene.advanceTo(.4);
    scene.advanceTo(.45);
    expect(scene.records()[1]).toEqual(["attackItem", "skipped", "npcgrp.attack_sound1[1/1] IsPlaying: MonSound.gremlin_atk_1 still playing on local-player"]);
    expect(scene.voices).toEqual([]);
  });
});
