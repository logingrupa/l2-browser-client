import { describe, expect, it } from "vitest";
import type { NativeActorClock } from "../../src/assets/native/nativeActorChannelZero";
import { parseActorClipEvents } from "../../src/assets/native/actorClipEvents";
import type { WeaponAnimTypeRead } from "../../src/assets/native/skillAnimationSelection";
import { nativePlaySoundGain } from "../../src/audio/nativePlaySoundGain";
import { attackHitBranch } from "../../src/audio/spawnedActorCombatRoutes";
import { createSpawnedActorCombatSounds, type SkillCastEvent } from "../../src/audio/spawnedActorCombatSounds";
import type { WorldEntity } from "../../src/world/worldTypes";
import { actorBundle, attackClip, baseEntity, combatScene, fighterAttackEvents, fighterAttackEventsWithVoice, fighterBundle, gremlinBundleId, gremlinRoles, gremlinRowNumbers,
  servedOneHandedAttackClip, servedOneHandedAttackEvents, servedOneHandedAttackVoiceSeconds, soundSet, swordAttackPlayingClip } from "./support/spawnedActorCombatScene";
import { firedNotifyOf, nativeActorClockOf } from "./support/nativeActorClockFixture";
import { servedAttackShot167Record } from "./support/servedSpecialAttackClipFixture";
import { liveCaptureCitation, liveCaptureManifestPrefix, liveCaptures } from "../fixtures/liveCaptures20261227Fixture";

const servedHandnessOneItemId = 7826;

describe("player combat sounds on a supplied attack", () => {
  it("plays chargrp attackItem at AttackItem, attackVoice at AttackVoice and the npcgrp defense and gated damage at AttackShot, each on the update that crosses it", () => {
    const scene = combatScene({ draws: [50, 1, 4, 0, 70, 0] });
    scene.attack(0);
    scene.advanceTo(.4);
    scene.advanceTo(.5);
    expect(scene.voices.map(voice => [voice.key, voice.options.owner])).toEqual([
      ["key:ChrSound.MHFighter_Atk_2", "spawned-actor-combat:local-player"],
      ["key:ItemSound.fist_2", "spawned-actor-combat:local-player"],
      ["key:MonSound.Hit_Normal_3", "spawned-actor-combat:npc-20001-1"],
      ["key:MonSound.gremlin_dmg_1", "spawned-actor-combat:npc-20001-1"]]);
    expect(scene.draws).toEqual([]);
  });

  it("fires one update that crosses the whole notify list in list order, AttackShot first, and fires the AttackShot again once the stopped position crosses it", () => {
    const scene = combatScene({ draws: [0, 70, 0, 50, 1, 4, 0, 70, 0] });
    scene.attack(0);
    scene.advanceTo(.5);
    expect(scene.voices.map(voice => voice.key)).toEqual(["key:MonSound.Hit_Normal_3", "key:MonSound.gremlin_dmg_1",
      "key:ChrSound.MHFighter_Atk_2", "key:ItemSound.fist_2"]);
    scene.advanceTo(.5);
    expect(scene.records().slice(4).map(([role, outcome]) => [role, outcome])).toEqual([["defense", "played"], ["damage", "played"]]);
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
    scene.advanceTo(.4);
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

  it("plays no impact sound and draws no appRand on a missed AttackShot, while the attacker's swing and voice still play", () => {
    const undrawn = 9;
    const scene = combatScene({ draws: [0, 0, 0, undrawn] });
    scene.combat.recordAttack({ type: "attack", attackerId: "local-player", targetId: "npc-20001-1", flags: 0x80, soulshot: false });
    scene.advanceTo(.4);
    scene.advanceTo(.45);
    expect(scene.records()).toEqual([["attackVoice", "played", expect.any(String)], ["attackItem", "played", expect.any(String)],
      ["miss", "skipped", "attack-miss-no-impact-sound"]]);
    expect(scene.voices.map(voice => voice.key)).toEqual(["key:ChrSound.MHFighter_Atk_1", "key:ItemSound.fist_1"]);
    expect(scene.draws).toEqual([undrawn]);
    expect(scene.combat.inspection().verifiedSilentRoutes.find(route => route.name === "attack-miss-no-impact-sound")?.detail)
      .toContain("Action_Attack returns 0 at 0x10626be1");
  });

  const skillClipEvents = [...fighterAttackEvents, ...parseActorClipEvents([servedAttackShot167Record])];
  const untargetedPowerStrikeCast = { type: "skill-cast", casterId: "local-player", skillId: 3, level: 1, hitTimeMilliseconds: 1080 , magicSkillUseFirstShortList: []} as const;
  const powerStrikeCast = { ...untargetedPowerStrikeCast, targetId: "npc-20001-1" } as const;
  const recordsAfterCastOverPendingAttack = (cast: SkillCastEvent) => {
    const scene = combatScene({ draws: [0, 0, 0, 0, 0, 0], clipEvents: skillClipEvents });
    scene.attack(0);
    scene.combat.recordSkillCast(cast);
    scene.advanceTo(0, servedAttackShot167Record.clip);
    scene.advanceTo(1, servedAttackShot167Record.clip);
    expect(scene.voices).toEqual([]);
    expect(scene.combat.inspection().pendingAttackers).toEqual([]);
    return { scene, records: scene.records() };
  };

  it("stops the caster's pending attack on a targeted Power Strike 3:1 cast as SS-2 q1 NActionStop traces it and labels the drop and its shot verified silent", () => {
    const withoutCast = combatScene({ draws: [0, 0, 0, 0, 0, 0], clipEvents: skillClipEvents });
    withoutCast.attack(0);
    withoutCast.advanceTo(0, servedAttackShot167Record.clip);
    withoutCast.advanceTo(1, servedAttackShot167Record.clip);
    expect(withoutCast.records().map(([role]) => role)).toEqual(["defense", "damage"]);
    const { scene, records } = recordsAfterCastOverPendingAttack(powerStrikeCast);
    expect(records).toEqual([["attack", "skipped", "targeted-skill-cast-stops-pending-attack: skill-shot-plays-no-hit-sound"]]);
    scene.combat.recordSkillCast(powerStrikeCast);
    expect(scene.records()).toHaveLength(1);
    const inspection = scene.combat.inspection();
    expect(inspection.verifiedSilentRoutes.map(route => route.name)).toEqual(["attack-miss-no-impact-sound", "skill-shot-plays-no-hit-sound",
      "targeted-skill-cast-stops-pending-attack", "attack-shot-outside-sword-action", "attack-item-outside-sword-or-bow-action"]);
    const stopDetail = inspection.verifiedSilentRoutes.find(route => route.name === "targeted-skill-cast-stops-pending-attack")?.detail;
    expect(stopDetail).toContain("q1.json cea2cd37, manifest 1af05ad0");
    expect(stopDetail).toContain("NActionStop(caster) at 0x1049c848 before SetMagicInfo");
    expect(stopDetail).toContain("zeroes totalShots and completedShots");
    const { skillCancelsSwordAttack } = liveCaptures;
    for (const pin of [liveCaptureCitation(skillCancelsSwordAttack), liveCaptureManifestPrefix, liveCaptures.limit, skillCancelsSwordAttack.skillClip,
      skillCancelsSwordAttack.skillShotSound, `${skillCancelsSwordAttack.castDelayMilliseconds} ms into a sword attack`]) {
      expect(stopDetail).toContain(pin);
    }
    expect(inspection.namedGaps.map(gap => gap.name)).not.toContain("skill-cast-pending-attack-drop-untraced");
  });

  it("lists a pending attack stopped by a targeted cast of any skill other than Power Strike 3:1 under the open shot dispatch gaps", () => {
    for (const cast of [{ ...powerStrikeCast, level: 2 }, { ...powerStrikeCast, skillId: 4 }]) {
      expect(recordsAfterCastOverPendingAttack(cast).records).toEqual([["attack", "listed",
        "targeted-skill-cast-stops-pending-attack: skill-effect-shot-upstream-gates-unaudited or agent-trigger-shot-action-attack-unported"]]);
    }
  });

  it("drops a pending attack on a cast without a target under the named non-targeted port rule gap, never the verified targeted stop", () => {
    expect(recordsAfterCastOverPendingAttack(untargetedPowerStrikeCast).records)
      .toEqual([["attack", "listed", "non-targeted-skill-cast-pending-attack-drop-untraced: skill-shot-plays-no-hit-sound"]]);
    const { scene, records } = recordsAfterCastOverPendingAttack({ ...untargetedPowerStrikeCast, skillId: 4 });
    expect(records).toEqual([["attack", "listed",
      "non-targeted-skill-cast-pending-attack-drop-untraced: skill-effect-shot-upstream-gates-unaudited or agent-trigger-shot-action-attack-unported"]]);
    const gaps = scene.combat.inspection().namedGaps;
    expect(gaps.find(gap => gap.name === "non-targeted-skill-cast-pending-attack-drop-untraced")?.detail).toContain("traces only the accepted targeted");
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
    expect(details.defense).toContain("GetDefenseItemSound 0x1061f0a0 (verified-ca2) npcgrp list at +0xd0 vol and +0xcc radius "
      + "(column binding verified-ca3 :9-10) in actor-sounds:npc:20001");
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

  it("plays the weapon type 1 attack voice at the AttackVoice notify time of the served Atk02_1HS_MFighter clip the attack selection chose, and weapon type 0 at Atk01_Hand", () => {
    const armed = combatScene({ draws: [0, 0], fighterWeaponType: { status: "resolved", weaponType: 1 }, clipEvents: servedOneHandedAttackEvents,
      playingClip: servedOneHandedAttackClip });
    armed.attack(0x80);
    armed.advanceTo(servedOneHandedAttackVoiceSeconds - .01);
    expect(armed.records()).toEqual([]);
    armed.advanceTo(servedOneHandedAttackVoiceSeconds + .01);
    expect(armed.records()).toEqual([["attackVoice", "played", expect.any(String)]]);
    expect(armed.combat.inspection().recent[0]).toMatchObject({ notify: "Fighter.AnimNotify_AttackVoice70", object: "ChrSound.MHFighter_Atk_1" });
    expect(armed.voices[0]!.options).not.toHaveProperty("offsetSeconds");
    const bareHanded = combatScene({ draws: [0, 0], fighterWeaponType: { status: "resolved", weaponType: 0 } });
    bareHanded.attack(0x80);
    bareHanded.advanceTo(.32);
    expect(bareHanded.records()).toEqual([["attackVoice", "played", expect.any(String)]]);
    expect(bareHanded.voices.map(voice => voice.key)).toEqual(["key:ChrSound.MHFighter_Atk_1"]);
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
    let clock: NativeActorClock | null = null;
    const withEmptySlot = { ...fighterBundle, selections: [{ ...fighterBundle.selections[0]!, roles: { ...fighterBundle.selections[0]!.roles,
      attackItem: soundSet("fighter", "chargrp", "attack_sound", ["ItemSound.fist_1"], 3) } }] };
    const combat = createSpawnedActorCombatSounds({ mixer: { startVoice: () => null, stopOwner() {} }, pawnSounds: scene.pawnSounds, appRand: () => 3,
      actor: entityId => entityId === "local-player" ? { entity: scene.fighter, sounds: { bundleId: withEmptySlot.id, bundle: withEmptySlot, reason: null }, attackVoice: null, weaponType: null,
        meleeAttackAction: swordAttackPlayingClip(attackClip) } : entityId === scene.target.id ? { entity: scene.target, sounds: null, attackVoice: null, weaponType: null,
        meleeAttackAction: null } : null,
      clipEvents: () => fighterAttackEvents, clipClock: () => clock, location: () => null, listener: () => null });
    combat.recordAttack({ type: "attack", attackerId: "local-player", targetId: scene.target.id, flags: 0x80, soulshot: false });
    const attackItemNotify = fighterAttackEvents.find(event => event.type === "AnimNotify_AttackItem")!;
    clock = nativeActorClockOf(attackClip, attackItemNotify.timeSeconds, 43 / 30, "once", [firedNotifyOf(attackClip, attackItemNotify.ordinal, attackItemNotify.timeSeconds)]);
    combat.update();
    expect(combat.inspection().recent.find(record => record.role === "attackItem")?.detail).toBe("chargrp.attack_sound[4/4] is an unadmitted original slot");
  });

  it("lists the attackItem of an attacker whose hand slot item has an unread weapon type and the undecoded defense armor slot of a target in a chest item", () => {
    const scene = combatScene({ draws: [0, 0, 0, 0], fighter: { equipment: { "body-part:7": 2369 } },
      target: baseEntity("character-0-2", { characterTemplateIndex: 0, equipment: { "body-part:10": 1101 } }) });
    scene.attack(0);
    scene.advanceTo(.4);
    scene.advanceTo(.5);
    expect(scene.records().map(([role, outcome, detail]) => [role, outcome, outcome === "played" ? "" : detail])).toEqual([
      ["attackVoice", "played", ""], ["attackItem", "listed", "attack-item-weapon-type-unread:2369"],
      ["defense", "listed", "defense-armor-slot-undecoded:1101"], ["damage", "played", ""]]);
  });

  it("lists the unbuilt weapongrp attackItem bundle of an attacker whose hand items decode to a weapon type, WT_BOW included, and the hand slot ids with the reason while the weapon type is unread or unresolved", () => {
    const records = (fighterWeaponType: WeaponAnimTypeRead | undefined, equipment: NonNullable<WorldEntity["equipment"]> = { "body-part:7": servedHandnessOneItemId }) => {
      const scene = combatScene({ draws: [0, 0, 0, 0, 0], fighter: { equipment },
        ...(fighterWeaponType ? { fighterWeaponType } : {}) });
      scene.attack(0);
      scene.advanceTo(.5);
      return scene.records().filter(([role]) => role === "attackItem");
    };
    expect(records({ status: "resolved", weaponType: 1 })).toEqual([["attackItem", "listed", "equipped-item-bundles-not-built:weapongrp/attackItem"]]);
    expect(records({ status: "resolved", weaponType: liveCaptures.bowWeaponType.weaponType }, { "body-part:14": liveCaptures.bowWeaponType.bowItemId }))
      .toEqual([["attackItem", "listed", "equipped-item-bundles-not-built:weapongrp/attackItem"]]);
    expect(records({ status: "unresolved", reason: "weapongrp-not-in-catalog" }))
      .toEqual([["attackItem", "listed", `attack-item-weapon-type-unresolved:${servedHandnessOneItemId}:weapongrp-not-in-catalog`]]);
    expect(records(undefined)).toEqual([["attackItem", "listed", `attack-item-weapon-type-unread:${servedHandnessOneItemId}`]]);
  });

  it("plays the chargrp fist attackItem of a bare-handed attacker wearing a body-part armor, because only hand slots 7, 8 and 14 hold a weapon", () => {
    const scene = combatScene({ draws: [0, 0, 0, 0, 0, 0], fighter: { equipment: { "body-part:11": 1103 } }, fighterWeaponType: { status: "resolved", weaponType: 0 } });
    scene.attack(0);
    scene.advanceTo(.5);
    expect(scene.combat.inspection().recent.find(record => record.role === "attackItem"))
      .toMatchObject({ outcome: "played", pawnId: "local-player", object: expect.stringMatching(/^ItemSound\.fist_/) });
  });

  it("plays the chargrp attackItem of an attacker in chest armor only, and lists the defense of a target with only undecoded body-part items", () => {
    const scene = combatScene({ draws: [0, 0, 0, 0, 0], fighter: { equipment: { "body-part:10": 1101 } },
      target: baseEntity("character-0-2", { characterTemplateIndex: 0, equipment: { "body-part:7": 2369 } }) });
    scene.attack(0);
    scene.advanceTo(.4);
    scene.advanceTo(.5);
    expect(scene.records().map(([role, outcome, detail]) => [role, outcome, outcome === "played" ? "" : detail])).toEqual([
      ["attackVoice", "played", ""], ["attackItem", "played", ""],
      ["defense", "listed", "defense-armor-slot-undecoded:2369"], ["damage", "played", ""]]);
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
      "equipped-item-bundles-not-built", "skill-effect-shot-upstream-gates-unaudited", "process-hit-wall-defense-not-ported", "agent-trigger-shot-action-attack-unported",
      "non-targeted-skill-cast-pending-attack-drop-untraced", "attack-miss-live-capture-pending"]);
    for (const retiredGap of ["skill-cast-pending-attack-drop-untraced", "skill-cast-attack-overlap-live-capture-pending", "attack-miss-sound-route-unverified", "attack-notify-volume-route-unverified", "defense-item-sound-settings-unverified", "attack-voice-threshold-comparison-unverified",
      "npc-attack-item-branch-unverified", "npcgrp-sound-radius-column-binding"]) {
      expect(gapNames).not.toContain(retiredGap);
    }
    scene.attack(0);
    scene.advanceTo(.5);
    scene.combat.dispose();
    expect(scene.stoppedOwners.sort()).toEqual(["spawned-actor-combat:local-player", "spawned-actor-combat:npc-20001-1"]);
  });
});
