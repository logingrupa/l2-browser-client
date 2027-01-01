import { describe, expect, it } from "vitest";
import { createMeleeAttackAnimation } from "../../src/animation/meleeAttackAnimation";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { attackPlayAnimPacing, attackPlayRateSource, clipPacingOfAttackPlayAnim } from "../../src/animation/meleeAttackPlayRate";
import {
  animationRateReadByGetter, authoredAttackAnimationRateOfFamilyKey, type NativeAnimationRates,
} from "../../src/assets/native/nativeProfileAnimationRates";
import { followServedAttackSpeedRate } from "../../src/runtime/servedSpeedRateServerInputs";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterMeleeAttackReferences } from "./support/nativeAnimationFamiliesFixture";
import { attackRateAr1 } from "../fixtures/attackRateAr1Fixture";
import { servedMFighterAnimationRates } from "../fixtures/servedAnimationRatesFixture";
import { currentWaitAnimationUnreadInTest } from "./support/nativeVisualPawnLocomotionFixture";

const meleeWeaponTypes: ReadonlySet<number> = new Set([1, 3]);
const bowWeaponType = 5;
const servedFamiliesPackage = packageWithAnimationFamilies(animationFamiliesDocument(servedMFighterMeleeAttackReferences));
const swordChannelZero = { clip: "AtkWait_1HS_MFighter", replacedSinceAttackEvent: false, isLoadedClip: () => true, attackShotCountOfClip: () => 1 };

function oneHandedSwordMelee(animationRates: NativeAnimationRates | undefined = undefined) {
  return createMeleeAttackAnimation({ currentWaitAnimation: currentWaitAnimationUnreadInTest, animationRates, families: memoizedAnimationFamilyClipsOrFailure(servedFamiliesPackage), appRand: () => 0, weaponType: () => ({ status: "resolved", weaponType: 1 }) });
}

describe("attack PlayAnim rate and tween (AR-1 q1, q4, q6)", () => {
  it("reads 0 as 1 for an authored Atk0nAnimRate, as GetAtk0NAnimRate does for a weapon type without a row", () => {
    expect(animationRateReadByGetter(0)).toBe(1);
    expect(animationRateReadByGetter(Math.fround(0.8333))).toBe(Math.fround(0.8333));
  });

  it("reads the served Atk0nAnimRate of the drawn family key as the float32 pawn property, the served 0 of type 6 kept as 0", () => {
    expect(authoredAttackAnimationRateOfFamilyKey(servedMFighterAnimationRates, "Atk02AnimName[1]")).toBe(Math.fround(0.8333));
    expect(authoredAttackAnimationRateOfFamilyKey(servedMFighterAnimationRates, "Atk01AnimName[5]")).toBe(Math.fround(1.1111));
    expect(authoredAttackAnimationRateOfFamilyKey(servedMFighterAnimationRates, "Atk01AnimName[6]")).toBe(0);
    expect(authoredAttackAnimationRateOfFamilyKey(undefined, "Atk01AnimName[1]")).toBeNull();
    expect(() => authoredAttackAnimationRateOfFamilyKey(servedMFighterAnimationRates, "RunAnimName[1]")).toThrow("names no Atk01");
  });

  it("gives the q6 MFighter sword fixture: rate 0.91663 and tween 0.1200 at attack speed rate 1, rate 1.09996 and tween 0.1000 at 1.2", () => {
    const atk01AnimRate = Math.fround(0.8333);
    expect(attackRateAr1.liveAttackAnimRates.sword.rates[0]).toBe(atk01AnimRate);
    const atRateOne = attackPlayAnimPacing("melee", atk01AnimRate, 1);
    const atRateOnePointTwo = attackPlayAnimPacing("melee", atk01AnimRate, Math.fround(1.2));
    if (atRateOne.status !== "served" || atRateOnePointTwo.status !== "served") throw new Error("Both inputs are served.");
    expect(atRateOne.rate).toBeCloseTo(0.91663, 5);
    expect(atRateOne.tweenSeconds).toBeCloseTo(0.12, 4);
    expect(atRateOnePointTwo.rate).toBeCloseTo(1.09996, 5);
    expect(atRateOnePointTwo.tweenSeconds).toBeCloseTo(0.1, 4);
  });

  it("matches the float32 PlayAnim rate and tween of all nine captured attacks bit for bit", () => {
    expect(attackRateAr1.attacks).toHaveLength(9);
    for (const attack of attackRateAr1.attacks) {
      const process = meleeWeaponTypes.has(attack.weaponType) ? "melee" : "ranged";
      expect(attack.weaponType === bowWeaponType || process === "melee").toBe(true);
      expect(attackPlayAnimPacing(process, attack.getRate, attack.attackSpeedRate6b0)).toMatchObject({ status: "served",
        rate: attack.playAnim.rate, tweenSeconds: attack.playAnim.tween });
    }
  });

  it("plays the MFighter bow at r with tween 0.2 / r and no 1.1 scale", () => {
    const bowAnimRate = Math.fround(1.1111);
    expect(attackRateAr1.liveAttackAnimRates.bow.rates[0]).toBe(bowAnimRate);
    expect(attackPlayAnimPacing("ranged", bowAnimRate, 1)).toEqual({ status: "served", attackRate: bowAnimRate, rate: bowAnimRate,
      tweenSeconds: Math.fround(0.2 / bowAnimRate) });
  });

  it("plays a throw attack, whose weapon type 6 has no row, at rate 1 with tween 0.2 at attack speed rate 1", () => {
    expect(attackPlayAnimPacing("ranged", 0, 1)).toEqual({ status: "served", attackRate: 1, rate: 1, tweenSeconds: Math.fround(0.2) });
  });

  it("names each unserved input instead of using 1, and plays the clip at its source rate with no tween until both are served", () => {
    expect(attackPlayAnimPacing("melee", null, 1)).toEqual({ status: "unserved", missingInputs: ["attack-anim-rate-unserved"] });
    expect(attackPlayAnimPacing("ranged", Math.fround(0.8333), null)).toEqual({ status: "unserved", missingInputs: ["attack-speed-rate-unserved"] });
    const neither = attackPlayAnimPacing("melee", null, null);
    expect(neither).toEqual({ status: "unserved", missingInputs: ["attack-anim-rate-unserved", "attack-speed-rate-unserved"] });
    expect(clipPacingOfAttackPlayAnim(neither)).toEqual({ rate: 1, tweenSeconds: 0 });
    expect(clipPacingOfAttackPlayAnim({ status: "served", attackRate: 1, rate: 2, tweenSeconds: .05 })).toEqual({ rate: 2, tweenSeconds: .05 });
    expect(attackPlayRateSource).toContain("0x108ceb98");
    expect(attackPlayRateSource).toContain("channel +0x14, the last frame position 1 - 1/46, not a rate");
  });
});

describe("served attack speed rate on the local player melee attack", () => {
  it("plays the drawn sword clip at the served Atk01AnimRate[1] and the served attack speed rate, as the q6 MFighter sword capture", () => {
    const melee = oneHandedSwordMelee(servedMFighterAnimationRates);
    melee.setServedAttackSpeedRate(1);
    melee.runOnAttack();
    melee.tickNativeActionProcess(swordChannelZero);
    const inspection = melee.inspection();
    expect(inspection.lastPlayAnim).toEqual({ clip: "Atk01_1HS_MFighter", pacing: attackPlayAnimPacing("melee", Math.fround(0.8333), 1) });
    expect(inspection.lastPlayAnim?.pacing).toMatchObject({ status: "served" });
    expect(inspection.namedGaps.map(gap => gap.name)).not.toContain("attack-anim-rate-unserved");
  });

  it("keeps attack-anim-rate-unserved for a profile without animationRates and drops attack-speed-rate-unserved once the rate is served", () => {
    const melee = oneHandedSwordMelee();
    melee.runOnAttack();
    melee.tickNativeActionProcess(swordChannelZero);
    expect(melee.inspection()).toMatchObject({ attackSpeedRate: null, lastPlayAnim: { clip: "Atk01_1HS_MFighter",
      pacing: { status: "unserved", missingInputs: ["attack-anim-rate-unserved", "attack-speed-rate-unserved"] } } });
    melee.setServedAttackSpeedRate(1.2);
    melee.runOnAttack();
    melee.tickNativeActionProcess(swordChannelZero);
    const inspection = melee.inspection();
    expect(inspection).toMatchObject({ attackSpeedRate: Math.fround(1.2),
      lastPlayAnim: { pacing: { status: "unserved", missingInputs: ["attack-anim-rate-unserved"] } } });
    expect(inspection.namedGaps.map(gap => gap.name)).toContain("attack-anim-rate-unserved");
    expect(inspection.namedGaps.map(gap => gap.name)).not.toContain("attack-speed-rate-unserved");
    melee.setServedAttackSpeedRate(undefined);
    expect(melee.inspection().attackSpeedRate).toBeNull();
  });

  it("refuses a served attack speed rate that is not a finite positive number", () => {
    const melee = oneHandedSwordMelee();
    for (const served of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "1.2"]) expect(() => melee.setServedAttackSpeedRate(served)).toThrow(RangeError);
  });

  it("follows the pawn's own served attackSpeedRate from its initial spawn and each update, and nothing from another pawn", () => {
    const listeners: ((event: WorldEvent) => void)[] = [];
    const adapter = { subscribe(listener: (event: WorldEvent) => void) { listeners.push(listener); return () => { listeners.length = 0; }; } };
    const localPlayer: WorldEntity = { id: "local-player", kind: "local-player", displayName: "Fixture", position: { x: 0, y: 0, z: 0 },
      orientationRadians: 0, health: 100, maximumHealth: 100, animation: "idle", attackSpeedRate: 1.21 };
    const served: unknown[] = [];
    const release = followServedAttackSpeedRate(adapter, [{ type: "spawn", entity: localPlayer, collision: null }], "local-player",
      { setServedAttackSpeedRate: value => { served.push(value); } });
    for (const listener of listeners) {
      listener({ type: "update", entity: { ...localPlayer, id: "npc-1", kind: "monster", attackSpeedRate: 2 } });
      listener({ type: "update", entity: { ...localPlayer, attackSpeedRate: 1.5 } });
      const { attackSpeedRate: _unserved, ...withoutRate } = localPlayer;
      listener({ type: "update", entity: withoutRate });
    }
    expect(served).toEqual([1.21, 1.5, undefined]);
    release();
    expect(listeners).toHaveLength(0);
  });
});
