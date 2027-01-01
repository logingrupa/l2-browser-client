import { describe, expect, it, vi } from "vitest";
import { createMeleeAttackAnimation, type MeleeAttackAnimation } from "../../src/animation/meleeAttackAnimation";
import type { MeleeAttackActionState } from "../../src/animation/meleeAttackAction";
import type { NativeActorClock } from "../../src/assets/native/nativeActorChannelZero";
import type { NativeAnimationFamilyClips } from "../../src/assets/native/nativeAnimationFamilyClips";
import { readNativeAnimationFamilyClips } from "../../src/assets/native/nativeAnimationFamilyClips";
import { parseNativeAnimationRates, servedAnimationRateArrayNames, type NativeAnimationRates } from "../../src/assets/native/nativeProfileAnimationRates";
import { nativePawnSoundLedger } from "../../src/audio/nativePawnSounds";
import { createSpawnedActorCombatSounds } from "../../src/audio/spawnedActorCombatSounds";
import { npcAttacksRw5, npcAttacksRw5ManifestPrefix, npcAttacksRw5ReportCitation } from "../fixtures/npcAttacksRw5Fixture";
import { servedMFighterAnimationRates } from "../fixtures/servedAnimationRatesFixture";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterBowReferences, servedMFighterMeleeAttackReferences, servedMFighterWeaponTypes,
} from "./support/nativeAnimationFamiliesFixture";
import { nativeActorClockOf } from "./support/nativeActorClockFixture";
import { attackClip, baseEntity, combatScene, fighterAttackEvents, fighterBundle, oneShotNotifiesFiredInOneUpdate } from "./support/spawnedActorCombatScene";
import { everyRateRowAbsentAnimationRates, syntheticNpcFamilyClips } from "./support/syntheticNpcAnimationFamilies";
import { currentWaitAnimationUnreadInTest } from "./support/nativeVisualPawnLocomotionFixture";

const weaponTypeSlots = 8;
const servedAttackSpeedRate = npcAttacksRw5.attackSpeedRate;
const oneHanded = servedMFighterWeaponTypes.WT_1HS, bow = servedMFighterWeaponTypes.WT_BOW, throwing = servedMFighterWeaponTypes.WT_THROW;
const slotAt = (weaponType: number, clip: string) => Array.from({ length: weaponType + 1 }, (_, index) => index === weaponType ? clip : null);
const npcFamilies = (atk01: string, atk02: string, atk03: string, weaponType: number): NativeAnimationFamilyClips => syntheticNpcFamilyClips({
  Atk01AnimName: slotAt(weaponType, atk01), Atk02AnimName: slotAt(weaponType, atk02), Atk03AnimName: slotAt(weaponType, atk03) }, []);
const mfighterFamilies = readNativeAnimationFamilyClips(packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterMeleeAttackReferences,
  ...servedMFighterBowReferences])));

function npcRatesWithOneRow(array: "Atk01AnimRate", weaponType: number, text: string): NativeAnimationRates {
  const absentExcept = (index: number | null) => Array.from({ length: weaponTypeSlots }, (_, slot) => slot).filter(slot => slot !== index);
  return parseNativeAnimationRates({ source: { path: "system/LineageMonster.int", sha256: "c".repeat(64) }, section: "synthetic_npc",
    arrays: Object.fromEntries(servedAnimationRateArrayNames.map(name => {
      const authored = name === array ? weaponType : null;
      return [name, { values: Array.from({ length: weaponTypeSlots }, (_, slot) => slot === authored ? Number(text) : 0),
        rows: authored === null ? [] : [{ index: authored, key: `${name}[${authored}]`, text, line: 1 }],
        absent: { indexes: absentExcept(authored), reason: "animation-rate-row-absent" } }];
    })) }, "Synthetic NPC section with one rate row");
}

function servedMelee(families: NativeAnimationFamilyClips, weaponType: number, appRand: () => number, animationRates: NativeAnimationRates): MeleeAttackAnimation {
  const melee = createMeleeAttackAnimation({ currentWaitAnimation: currentWaitAnimationUnreadInTest, families: () => families, weaponType: () => ({ status: "resolved", weaponType }), appRand, animationRates });
  melee.setServedAttackSpeedRate(servedAttackSpeedRate);
  return melee;
}

function drawing(draws: readonly number[]) {
  const remaining = [...draws];
  return vi.fn(() => { const draw = remaining.shift(); if (draw === undefined) throw new Error("appRand drawn more often than the capture drew"); return draw; });
}

const channelZero = (clip: string | null) => ({ clip, replacedSinceAttackEvent: false, isLoadedClip: () => true, attackShotCountOfClip: () => 1 });

function attackAndFirstTick(melee: MeleeAttackAnimation, channelZeroClip: string | null = "wait") {
  melee.runOnAttack();
  return melee.tickNativeActionProcess(channelZero(channelZeroClip));
}

describe("one melee owner for every pawn against the RW-5 live attacks", () => {
  it("follows the 20301 draws over its atk01, atk02, atk01 slots at rate 1.32 and tween 0.08333, its absent Atk0NAnimRate read as 1", () => {
    const captured = npcAttacksRw5.npcSwordAttacks.npc20301;
    const melee = servedMelee(npcFamilies("atk01", "atk02", "atk01", oneHanded), oneHanded, drawing(captured.appRand), everyRateRowAbsentAnimationRates);
    const plays = captured.appRand.map(() => attackAndFirstTick(melee).clipToPlay);
    expect(plays.map(play => play?.clip)).toEqual(captured.clips);
    for (const play of plays) expect(play?.pacing).toMatchObject({ status: "served", attackRate: Math.fround(servedAttackSpeedRate), rate: captured.rate, tweenSeconds: captured.tween });
    expect(melee.inspection().attacks).toBe(6);
    expect(npcAttacksRw5.npcSwordAttacks.npc20001).toMatchObject({ rate: captured.rate, tween: captured.tween });
  });

  it("picks each of Atk01 to Atk03 by a seeded appRand() % 3 on distinct clips", () => {
    const melee = servedMelee(npcFamilies("atk01", "atk02", "atk03", 0), 0, drawing([3, 7, 5]), everyRateRowAbsentAnimationRates);
    expect([0, 1, 2].map(() => attackAndFirstTick(melee).clipToPlay?.clip)).toEqual(["atk01", "atk02", "atk03"]);
    expect(melee.inspection().last).toMatchObject({ status: "play", appRandDraw: 5, key: "Atk03AnimName[0]" });
  });

  it("plays the CharInfo MFighter 1HS draws 0, 2, 1, 2, 0, 1 at rate 1.099956 and tween 0.100004 through the same owner", () => {
    const captured = npcAttacksRw5.characterSwordAttacks;
    const melee = servedMelee(mfighterFamilies, oneHanded, drawing(captured.appRand), servedMFighterAnimationRates);
    const plays = captured.appRand.map(() => attackAndFirstTick(melee).clipToPlay);
    expect(plays.map(play => play?.clip)).toEqual(captured.clips);
    for (const play of plays) expect(play?.pacing).toMatchObject({ status: "served", rate: captured.rate, tweenSeconds: captured.tween });
  });

  it("reads the bow's Atk01AnimName[5] with no draw at r = AttackSpeedRate x Atk01AnimRate[5] and tween 0.2 / r, without the 1.1", () => {
    const appRand = drawing([]);
    const npcBow = servedMelee(npcFamilies("atk01", "atk02", "atk01", bow), bow, appRand, npcRatesWithOneRow("Atk01AnimRate", bow, "1.5"));
    const npcCapture = npcAttacksRw5.bowPlays["npc20301 bow"], characterCapture = npcAttacksRw5.bowPlays["char bow"];
    for (let attack = 0; attack < 3; attack += 1) {
      expect(attackAndFirstTick(npcBow)).toEqual({ action: { process: "BowAttackProcess", action: 2, attackState: 4, clip: npcCapture.clip, targetHeld: true },
        clipToPlay: { clip: npcCapture.clip, pacing: expect.objectContaining({ status: "served", rate: npcCapture.rate, tweenSeconds: npcCapture.tween }) as unknown } });
      npcBow.tickNativeActionProcess(channelZero("wait"));
    }
    expect(appRand).not.toHaveBeenCalled();
    const characterBow = servedMelee(mfighterFamilies, bow, appRand, servedMFighterAnimationRates);
    expect(attackAndFirstTick(characterBow).clipToPlay).toEqual({ clip: characterCapture.clip,
      pacing: expect.objectContaining({ status: "served", rate: characterCapture.rate, tweenSeconds: characterCapture.tween }) as unknown });
  });

  it("plays a type 6 throw clip at rate 1.44 and tween 0.13889, holds state 4 while it plays and clears the action as the 20296 states 1, 4, 5, 6, 0 end", () => {
    const capture = npcAttacksRw5.throwPlays["npc20296 throw"];
    const melee = servedMelee(npcFamilies("atk01", "atk01", "atk01", throwing), throwing, drawing([]), npcRatesWithOneRow("Atk01AnimRate", throwing, "1.2"));
    const played = attackAndFirstTick(melee);
    expect(played).toEqual({ action: { process: "ThrowAttackProcess", action: 7, attackState: 4, clip: capture.clip, targetHeld: true },
      clipToPlay: { clip: capture.clip, pacing: expect.objectContaining({ status: "served", rate: capture.rate, tweenSeconds: capture.tween }) as unknown } });
    expect(melee.tickNativeActionProcess(channelZero(capture.clip)).action).toBe(played.action);
    expect(melee.tickNativeActionProcess(channelZero("wait")).action).toEqual({ process: "none", action: 0, targetHeld: true });
    expect(melee.tickNativeActionProcess(channelZero("wait")).action).toEqual({ process: "none", action: 0, targetHeld: false });
    expect(npcAttacksRw5.throwStates["npc20296 throw"]).toEqual(["1->4", "4->5", "5->6", "6->0"]);
  });

  it("runs states 4, 6, 0 for a throw without a type 6 clip, PlayAnim returning 0, and keeps state 4 while channel 0 holds no clip", () => {
    const withoutClip = servedMelee(npcFamilies("atk01", "atk01", "atk01", oneHanded), throwing, drawing([]), everyRateRowAbsentAnimationRates);
    const states: MeleeAttackActionState[] = [attackAndFirstTick(withoutClip, "Wait_Hand_MFighter").action];
    for (let tick = 0; tick < 3; tick += 1) states.push(withoutClip.tickNativeActionProcess(channelZero("Wait_Hand_MFighter")).action);
    expect(states.map(state => "attackState" in state ? state.attackState : 0)).toEqual([4, 6, 0, 0]);
    expect(npcAttacksRw5.throwStates["char throw"]).toEqual(["1->4", "4->6", "6->0"]);
    const noClipAtAll = servedMelee(npcFamilies("atk01", "atk01", "atk01", oneHanded), throwing, drawing([]), everyRateRowAbsentAnimationRates);
    expect(attackAndFirstTick(noClipAtAll, null).action).toMatchObject({ attackState: 4 });
    expect(noClipAtAll.tickNativeActionProcess(channelZero(null)).action).toMatchObject({ process: "ThrowAttackProcess", attackState: 4 });
    expect(npcAttacksRw5.throwStates["npc20001 throw"]).toEqual(["1->4"]);
  });

  it("draws the sword clip before the AttackItem sound from the one shared appRand stream", () => {
    const draws: string[] = [];
    const stream = [1, 2];
    const drawFromSharedStream = (consumer: string) => {
      draws.push(consumer);
      const draw = stream.shift();
      if (draw === undefined) throw new Error("the shared stream was drawn more often than the test supplied");
      return draw;
    };
    const fighter = baseEntity("local-player", { kind: "local-player", characterTemplateIndex: 0, animation: "attack", animationSequence: 1 });
    const target = baseEntity("npc-20001-1", { kind: "monster", npcId: 20001 });
    const melee = servedMelee(npcFamilies("Atk01_Wait", attackClip, "Atk03_Wait", 0), 0, () => drawFromSharedStream("melee"), everyRateRowAbsentAnimationRates);
    let clock: NativeActorClock | null = null;
    const combat = createSpawnedActorCombatSounds({ mixer: { startVoice: () => null, stopOwner() {} }, pawnSounds: nativePawnSoundLedger({ stopOwner() {} }),
      appRand: () => drawFromSharedStream("attackItem"),
      actor: entityId => entityId === fighter.id ? { entity: fighter, sounds: { bundleId: fighterBundle.id, bundle: fighterBundle, reason: null }, attackVoice: null,
        weaponType: null, meleeAttackAction: melee.action() } : entityId === target.id ? { entity: target, sounds: null, attackVoice: null, weaponType: null,
        meleeAttackAction: null } : null,
      clipEvents: () => fighterAttackEvents, location: () => null, listener: () => null,
      clipClock: () => clock });
    combat.recordAttack({ type: "attack", attackerId: fighter.id, targetId: target.id, flags: 0x80, soulshot: false });
    expect(attackAndFirstTick(melee).clipToPlay?.clip).toBe(attackClip);
    clock = nativeActorClockOf(attackClip, 0, 43 / 30); combat.update();
    clock = nativeActorClockOf(attackClip, .4, 43 / 30, "once", oneShotNotifiesFiredInOneUpdate(fighterAttackEvents, attackClip, 0, .4)); combat.update();
    expect(draws).toEqual(["melee", "attackItem"]);
    expect(combat.inspection().recent.find(record => record.role === "attackItem")?.detail).toMatch(/^chargrp\.attack_sound\[3\/3\]/);
  });

  it("plays no hit sound for the AttackShot of a bow attack, whose action is 2", () => {
    const scene = combatScene({ fighterMeleeAttackAction: { process: "BowAttackProcess", action: 2, attackState: 4, clip: attackClip, targetHeld: true }, draws: [0, 0, 0] });
    scene.attack(0);
    scene.advanceTo(.5);
    expect(scene.records().filter(([role]) => role === "defense" || role === "damage")).toEqual([]);
    expect(scene.records()).toContainEqual(["attack", "skipped", "attack-shot-outside-sword-action: BowAttackProcess action 2"]);
  });

  it("plays the AttackItem sound for a bow attack (action 2) and none for a throw (action 7), an untraced action or an absent target, with no appRand draw", () => {
    const attackItemRecords = (scene: ReturnType<typeof combatScene>) => { scene.attack(0); scene.advanceTo(.5); return scene.records().filter(([role]) => role === "attackItem"); };
    const bowScene = combatScene({ fighterMeleeAttackAction: { process: "BowAttackProcess", action: 2, attackState: 4, clip: attackClip, targetHeld: true }, draws: [99, 0] });
    expect(attackItemRecords(bowScene)).toEqual([["attackItem", "played", expect.stringMatching(/^chargrp\.attack_sound\[1\/3\]/) as unknown]]);
    const throwScene = combatScene({ fighterMeleeAttackAction: { process: "ThrowAttackProcess", action: 7, attackState: 4, clip: attackClip, targetHeld: true }, draws: [99] });
    expect(attackItemRecords(throwScene)).toEqual([["attackItem", "skipped", "attack-item-outside-sword-or-bow-action: ThrowAttackProcess action 7"]]);
    const untracedScene = combatScene({ fighterMeleeAttackAction: { process: "untraced", reason: "weapongrp-not-in-catalog" }, draws: [99] });
    expect(attackItemRecords(untracedScene)).toEqual([["attackItem", "skipped", "attack-item-outside-sword-or-bow-action: action untraced (weapongrp-not-in-catalog)"]]);
    const targetlessScene = combatScene({ draws: [99] });
    targetlessScene.entities.delete(targetlessScene.target.id);
    expect(attackItemRecords(targetlessScene)).toEqual([["attackItem", "skipped", "attack-item-outside-sword-or-bow-action: target npc-20001-1 absent"]]);
    for (const scene of [bowScene, throwScene, untracedScene, targetlessScene]) expect(scene.draws).toEqual([]);
    expect(throwScene.combat.inspection().verifiedSilentRoutes.find(route => route.name === "attack-item-outside-sword-or-bow-action")?.detail)
      .toContain(npcAttacksRw5ReportCitation("q3"));
  });

  it("cites the RW-5 delivery for the shared path, the bow, the throw and the absent rates", () => {
    const melee = servedMelee(npcFamilies("atk01", "atk02", "atk01", oneHanded), oneHanded, drawing([]), everyRateRowAbsentAnimationRates);
    const { source } = melee.inspection();
    for (const pin of [npcAttacksRw5ManifestPrefix, npcAttacksRw5ReportCitation("q1"), npcAttacksRw5ReportCitation("q2"), npcAttacksRw5ReportCitation("q3"),
      npcAttacksRw5ReportCitation("q4"), npcAttacksRw5ReportCitation("q7"), "test no bNpc (+0x694)", "EnableSpineRotation 0x1061c7d0"]) expect(source).toContain(pin);
  });
});
