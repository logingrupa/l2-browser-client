import { describe, expect, it, vi } from "vitest";
import { createMeleeAttackAnimation } from "../../src/animation/meleeAttackAnimation";
import { memoizedAnimationFamilyClipsOrFailure, readNativeAnimationFamilyClips } from "../../src/assets/native/nativeAnimationFamilyClips";
import { drawSwordAttackAnimation, readMeleeAttackOnAttack, readRangedAttackAnimation } from "../../src/assets/native/meleeAttackAnimationSelection";
import type { WeaponAnimTypeRead } from "../../src/assets/native/skillAnimationSelection";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterBowReferences, servedMFighterMeleeAttackReferences, servedMFighterWeaponTypes,
} from "./support/nativeAnimationFamiliesFixture";
import { liveCaptureCitation, liveCaptureManifestPrefix, liveCaptures } from "../fixtures/liveCaptures20261227Fixture";
import { throwEndTa1, throwEndTa1ManifestPrefix, throwEndTa1ReportCitation } from "../fixtures/throwEndTa1Fixture";
import { currentWaitAnimationUnreadInTest } from "./support/nativeVisualPawnLocomotionFixture";

const servedFamiliesPackage = packageWithAnimationFamilies(animationFamiliesDocument(servedMFighterMeleeAttackReferences));
const families = readNativeAnimationFamilyClips(servedFamiliesPackage);
const servedFamilies = () => families;
const familiesWithoutAtk02OneHanded = readNativeAnimationFamilyClips(packageWithAnimationFamilies(animationFamiliesDocument(
  servedMFighterMeleeAttackReferences.filter(reference => reference.key !== "Atk02AnimName[1]"))));
const weaponType = (name: keyof typeof servedMFighterWeaponTypes) => ({ status: "resolved" as const, weaponType: servedMFighterWeaponTypes[name] });
const drawing = (draws: readonly number[]) => {
  const remaining = [...draws];
  return vi.fn(() => { const draw = remaining.shift(); if (draw === undefined) throw new Error("appRand drawn more often than the test supplied"); return draw; });
};
const swordAttackChoice = (name: keyof typeof servedMFighterWeaponTypes, swordFamilies: typeof families, appRand: () => number) => {
  const onAttack = readMeleeAttackOnAttack(weaponType(name), swordFamilies);
  if (onAttack.status !== "process" || onAttack.process !== "SwordAttackProcess") throw new Error(`${name} reads no SwordAttackProcess on attack`);
  return drawSwordAttackAnimation(swordFamilies, appRand, () => weaponType(name));
};
const selectedClips = (name: keyof typeof servedMFighterWeaponTypes, draws: readonly number[]) => {
  const appRand = drawing(draws);
  return draws.map(() => swordAttackChoice(name, families, appRand)).map(choice => choice.status === "play" ? choice.clip : choice.status);
};
const swordChannelZero = { clip: "AtkWait_1HS_MFighter", replacedSinceAttackEvent: false, isLoadedClip: () => true, attackShotCountOfClip: () => 1 };
const swordAttackStateOne = { process: "SwordAttackProcess", action: 1, attackState: 1, targetHeld: true } as const;

describe("melee attack animation selection", () => {
  it("draws appRand() % 3 over Atk01 to Atk03AnimName[WT_1HS] on every attack, so a repeated draw repeats the clip", () => {
    expect(selectedClips("WT_1HS", [0, 1, 2, 4, 7, 10])).toEqual(["Atk01_1HS_MFighter", "Atk02_1HS_MFighter", "Atk03_1HS_MFighter",
      "Atk02_1HS_MFighter", "Atk02_1HS_MFighter", "Atk02_1HS_MFighter"]);
    expect(swordAttackChoice("WT_1HS", families, drawing([5]))).toEqual({ status: "play", process: "SwordAttackProcess", appRandDraw: 5,
      key: "Atk03AnimName[1]", clip: "Atk03_1HS_MFighter" });
  });

  it("plays the served Atk01_Hand_MFighter for every WT_HAND draw, because the served profile authors it in all three slots", () => {
    expect(selectedClips("WT_HAND", [0, 1, 2])).toEqual(["Atk01_Hand_MFighter", "Atk01_Hand_MFighter", "Atk01_Hand_MFighter"]);
  });

  it("reads WT_THROW as ThrowAttackProcess, WT_BOW as BowAttackProcess and WT_1HS as SwordAttackProcess, with no draw at the attack event", () => {
    expect(readMeleeAttackOnAttack(weaponType("WT_THROW"), families)).toEqual({ status: "process", process: "ThrowAttackProcess" });
    expect(readMeleeAttackOnAttack(weaponType("WT_BOW"), families)).toEqual({ status: "process", process: "BowAttackProcess" });
    expect(readMeleeAttackOnAttack(weaponType("WT_1HS"), families)).toEqual({ status: "process", process: "SwordAttackProcess" });
  });

  it("reads Atk01AnimName[w] with no draw for the bow and throw processes, keeping the current sequence at attack state 4 for a None name", () => {
    expect(readRangedAttackAnimation(families, "ThrowAttackProcess", () => weaponType("WT_THROW"))).toEqual({ status: "keep-current",
      process: "ThrowAttackProcess", appRandDraw: null, key: "Atk01AnimName[6]" });
    const bowFamilies = readNativeAnimationFamilyClips(packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterMeleeAttackReferences,
      ...servedMFighterBowReferences])));
    expect(readRangedAttackAnimation(bowFamilies, "BowAttackProcess", () => weaponType("WT_BOW"))).toEqual({ status: "play", process: "BowAttackProcess",
      appRandDraw: null, key: "Atk01AnimName[5]", clip: "Atk01_Bow_MFighter" });
  });

  it("keeps the current sequence and stops the action when the drawn sword attack name is None", () => {
    expect(swordAttackChoice("WT_1HS", familiesWithoutAtk02OneHanded, drawing([1]))).toEqual({ status: "keep-current",
      process: "SwordAttackProcess", appRandDraw: 1, key: "Atk02AnimName[1]" });
  });

  it("names an unread, unresolved or unknown weapon type and unreadable families instead of drawing", () => {
    const appRand = drawing([]);
    expect(readMeleeAttackOnAttack(null, families)).toEqual({ status: "gap", reason: "melee-attack-weapon-type-unread" });
    expect(readMeleeAttackOnAttack({ status: "unresolved", reason: "weapongrp-not-in-catalog" }, families))
      .toEqual({ status: "gap", reason: "weapongrp-not-in-catalog" });
    expect(readMeleeAttackOnAttack({ status: "resolved", weaponType: 8 }, families)).toEqual({ status: "gap", reason: "melee-attack-weapon-type-unknown:8" });
    expect(readMeleeAttackOnAttack(weaponType("WT_1HS"), "melee-attack-families-unavailable:no file"))
      .toEqual({ status: "gap", reason: "melee-attack-families-unavailable:no file" });
    expect(drawSwordAttackAnimation("melee-attack-families-unavailable:no file", appRand, () => weaponType("WT_1HS")))
      .toEqual({ status: "gap", reason: "melee-attack-families-unavailable:no file" });
    expect(appRand).not.toHaveBeenCalled();
  });

  it("holds the sword attack at action 1, state 1 from the event and draws appRand() % 3 only in the first native tick's state 1, after the shared stream's earlier draws", () => {
    const sharedStream = drawing([0, 2]);
    const melee = createMeleeAttackAnimation({ currentWaitAnimation: currentWaitAnimationUnreadInTest, animationRates: undefined, families: servedFamilies, appRand: sharedStream, weaponType: () => weaponType("WT_1HS") });
    melee.runOnAttack();
    expect(melee.action()).toEqual(swordAttackStateOne);
    expect(sharedStream).not.toHaveBeenCalled();
    expect(sharedStream()).toBe(0);
    expect(melee.tickNativeActionProcess(swordChannelZero)).toEqual({
      action: { process: "SwordAttackProcess", action: 1, attackState: 3, clip: "Atk03_1HS_MFighter", attackShotCount: 1, targetHeld: true },
      clipToPlay: { clip: "Atk03_1HS_MFighter", pacing: { status: "unserved", missingInputs: ["attack-anim-rate-unserved", "attack-speed-rate-unserved"] } } });
    expect(melee.inspection().last).toMatchObject({ status: "play", appRandDraw: 2, key: "Atk03AnimName[1]" });
    expect(melee.tickNativeActionProcess({ ...swordChannelZero, clip: "Atk03_1HS_MFighter" })).toMatchObject({ action: { attackState: 3 }, clipToPlay: null });
    expect(sharedStream).toHaveBeenCalledTimes(2);
  });

  it("reads CurWeaponType in state 1 right after the appRand() % 3 draw, so a weapon change after the attack event picks the new weapon's attack name", () => {
    const reads: string[] = [];
    let currentWeaponType = weaponType("WT_1HS");
    const appRand = vi.fn(() => { reads.push("appRand"); return 0; });
    const melee = createMeleeAttackAnimation({ currentWaitAnimation: currentWaitAnimationUnreadInTest, animationRates: undefined, families: servedFamilies, appRand,
      weaponType: () => { reads.push("CurWeaponType"); return currentWeaponType; } });
    melee.runOnAttack();
    currentWeaponType = weaponType("WT_HAND");
    reads.length = 0;
    expect(melee.tickNativeActionProcess(swordChannelZero)).toMatchObject({ clipToPlay: { clip: "Atk01_Hand_MFighter" } });
    expect(melee.inspection().last).toMatchObject({ status: "play", appRandDraw: 0, key: `Atk01AnimName[${servedMFighterWeaponTypes.WT_HAND}]` });
    expect(reads).toEqual(["appRand", "CurWeaponType"]);
  });

  it("names an unread or unresolved weapon type in state 1 after the draw has taken its appRand() value", () => {
    const appRand = drawing([2, 1]);
    expect(drawSwordAttackAnimation(families, appRand, () => null)).toEqual({ status: "gap", reason: "melee-attack-weapon-type-unread" });
    expect(drawSwordAttackAnimation(families, appRand, () => ({ status: "unresolved", reason: "weapongrp-not-in-catalog" })))
      .toEqual({ status: "gap", reason: "weapongrp-not-in-catalog" });
    expect(appRand).toHaveBeenCalledTimes(2);
  });

  it("stops a sword attack in state 1 without a draw when another clip took channel 0 after the attack event", () => {
    const appRand = drawing([]);
    const melee = createMeleeAttackAnimation({ currentWaitAnimation: currentWaitAnimationUnreadInTest, animationRates: undefined, families: servedFamilies, appRand, weaponType: () => weaponType("WT_1HS") });
    melee.runOnAttack();
    expect(melee.tickNativeActionProcess({ ...swordChannelZero, clip: "SpAtk01_1HS_MFighter", replacedSinceAttackEvent: true }))
      .toEqual({ action: { process: "none", action: 0, targetHeld: false }, clipToPlay: null });
    expect(appRand).not.toHaveBeenCalled();
  });

  it("counts every attack, names a chosen clip the loaded model lacks and lists the open rate inputs, linked pawn, AttackStop wait, draw, arrow item and projectile gaps", () => {
    let currentWeaponType = weaponType("WT_1HS");
    const melee = createMeleeAttackAnimation({ currentWaitAnimation: currentWaitAnimationUnreadInTest, animationRates: undefined, families: servedFamilies, appRand: drawing([1, 0]), weaponType: () => currentWeaponType });
    melee.runOnAttack();
    expect(melee.tickNativeActionProcess(swordChannelZero)).toMatchObject({ clipToPlay: { clip: "Atk02_1HS_MFighter" } });
    melee.runOnAttack();
    expect(melee.tickNativeActionProcess({ ...swordChannelZero, isLoadedClip: clip => clip !== "Atk01_1HS_MFighter" }))
      .toEqual({ action: { process: "untraced", reason: "melee-attack-clip-unlisted:Atk01_1HS_MFighter" }, clipToPlay: null });
    currentWeaponType = weaponType("WT_THROW");
    melee.runOnAttack();
    expect(melee.action()).toEqual({ process: "ThrowAttackProcess", action: 7, attackState: 1, targetHeld: true });
    melee.tickNativeActionProcess(swordChannelZero);
    const inspection = melee.inspection();
    expect(inspection).toMatchObject({ attacks: 3, last: { status: "keep-current", key: "Atk01AnimName[6]" },
      action: { process: "ThrowAttackProcess", action: 7, attackState: 4, targetHeld: true } });
    expect(inspection.namedGaps.map(gap => gap.name)).toEqual(["attack-anim-rate-unserved", "attack-speed-rate-unserved",
      "melee-attack-linked-pawn-unported", "melee-attack-stop-wait-drawn-without-a-replacing-cast", "bow-attack-arrow-item-unread",
      "attack-projectile-arrival-unported", "sword-attack-shot-states-four-and-five-untracked"]);
    for (const retired of ["melee-attack-bow-action-unported", "melee-attack-spawned-pawns-unported", "throw-attack-forced-weapon-type-only",
      "throw-attack-playable-clip-code-only", "melee-attack-current-name-draws-unported", "melee-attack-action-clear-one-update-late",
      "melee-attack-stop-wait-unported"]) expect(inspection.namedGaps.map(gap => gap.name)).not.toContain(retired);
    expect(inspection.namedGaps.find(gap => gap.name === "attack-projectile-arrival-unported")?.detail).toContain("ANProjectile 0x104e2e30");
    for (const pin of ["GetCurAtkAnimName 0x10616f90", "never matches and is never played", "seeded by rdtsc", "manifest 151e1fa9", "q6.json ee72280a"]) {
      expect(inspection.source).toContain(pin);
    }
    for (const pin of ["q1.json cea2cd37", "NActionStop at 0x1049c848", "AttackStop 0x1062f880"]) expect(inspection.source).toContain(pin);
    expect(inspection.source).toContain("SwordAttackProcess 0x10631f3b");
    expect(inspection.source).toContain("2 for CurWeaponType 5");
  });

  it("redraws the clip on every attack as the six live attacks Atk01, Atk01, Atk03, Atk01, Atk02, Atk01 show, and keeps the wait for a forced WT_THROW", () => {
    const { sixSwordAttacks, forcedThrowAttack } = liveCaptures;
    expect(selectedClips("WT_1HS", [0, 3, 2, 6, 1, 9])).toEqual(sixSwordAttacks.clips);
    const melee = createMeleeAttackAnimation({ currentWaitAnimation: currentWaitAnimationUnreadInTest, animationRates: undefined, families: servedFamilies, appRand: drawing([]), weaponType: () => ({ status: "resolved", weaponType: forcedThrowAttack.weaponType }) });
    melee.runOnAttack();
    melee.tickNativeActionProcess({ ...swordChannelZero, clip: forcedThrowAttack.keptClip });
    expect(melee.inspection().last).toMatchObject({ status: "keep-current", process: "ThrowAttackProcess", appRandDraw: null });
    for (const pin of [liveCaptureCitation(sixSwordAttacks), liveCaptureCitation(forcedThrowAttack), liveCaptureManifestPrefix, liveCaptures.limit, forcedThrowAttack.keptClip]) {
      expect(melee.inspection().source).toContain(pin);
    }
    expect(melee.inspection().source).toContain(liveCaptureCitation(liveCaptures.skillCancelsSwordAttack));
    for (const pin of [throwEndTa1ManifestPrefix, `${throwEndTa1.capture.file} ${throwEndTa1.capture.sha256.slice(0, 8)}`, "no WT_THROW item"]) {
      expect(melee.inspection().source).toContain(pin);
    }
  });

  it("advances the forced WT_THROW action one native tick per call and names the unported throw projectile", () => {
    const melee = createMeleeAttackAnimation({ currentWaitAnimation: currentWaitAnimationUnreadInTest, animationRates: undefined, families: servedFamilies, appRand: drawing([]), weaponType: () => weaponType("WT_THROW") });
    melee.runOnAttack();
    const throwChannelZero = { ...swordChannelZero, clip: throwEndTa1.channelZeroClip };
    expect(melee.tickNativeActionProcess(throwChannelZero).action).toEqual({ process: "ThrowAttackProcess", action: 7, attackState: 4, targetHeld: true });
    expect(melee.tickNativeActionProcess(throwChannelZero).action).toEqual({ process: "ThrowAttackProcess", action: 7, attackState: 6, targetHeld: true });
    expect(melee.tickNativeActionProcess(throwChannelZero).action).toEqual({ process: "none", action: 0, targetHeld: true });
    expect(melee.tickNativeActionProcess(throwChannelZero)).toEqual({ action: { process: "none", action: 0, targetHeld: false }, clipToPlay: null });
    expect(melee.inspection().action).toEqual({ process: "none", action: 0, targetHeld: false });
    const projectileGap = melee.inspection().namedGaps.find(gap => gap.name === "attack-projectile-arrival-unported")?.detail;
    for (const pin of ["weapongrp projectile class (+0x120)", "the NpcInfo right-hand id for an NPC", "q4.json 64a70d7b"]) expect(projectileGap).toContain(pin);
    expect(melee.inspection().source).toContain(throwEndTa1ReportCitation("q2"));
    expect(melee.inspection().source)
      .toContain(`for action 1 only (0x106bd16d, rea-in/20261227-throw-end-ta1 (${throwEndTa1ManifestPrefix}, Engine.dll 4dd2f63c) ${throwEndTa1ReportCitation("q3")})`);
  });

  it("records the OnAttack gap as the last attack when a later attack meets an unresolved weapon type, so the readout no longer shows the earlier clip", () => {
    let currentWeaponType: WeaponAnimTypeRead = weaponType("WT_1HS");
    const melee = createMeleeAttackAnimation({ currentWaitAnimation: currentWaitAnimationUnreadInTest, animationRates: undefined, families: servedFamilies, appRand: drawing([1]), weaponType: () => currentWeaponType });
    melee.runOnAttack();
    expect(melee.tickNativeActionProcess(swordChannelZero)).toMatchObject({ clipToPlay: { clip: "Atk02_1HS_MFighter" } });
    currentWeaponType = { status: "unresolved", reason: "weapongrp-not-in-catalog" };
    melee.runOnAttack();
    expect(melee.inspection()).toMatchObject({ attacks: 2, last: { status: "gap", reason: "weapongrp-not-in-catalog" },
      action: { process: "untraced", reason: "weapongrp-not-in-catalog" } });
  });

  it("names unreadable families once per lifetime instead of throwing on attack", () => {
    const melee = createMeleeAttackAnimation({ currentWaitAnimation: currentWaitAnimationUnreadInTest, animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(packageWithAnimationFamilies({ schemaVersion: 2 })), appRand: drawing([]), weaponType: () => weaponType("WT_1HS") });
    melee.runOnAttack();
    expect(melee.action()).toMatchObject({ process: "untraced", reason: expect.stringMatching(/^melee-attack-families-unavailable:.*schemaVersion must be 1/) as unknown });
  });
});
