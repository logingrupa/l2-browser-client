import { describe, expect, it } from "vitest";
import { createPawnLocomotionAnimation, type PawnChannelZero } from "../../src/animation/pawnLocomotionAnimation";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import { animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterWeaponTypes } from "./support/nativeAnimationFamiliesFixture";

const rw9Citation = "rea-deliveries/20261231-magic-cancel-rw9 cases.json";
const servedMoveMultiplier = 1;
const exactReference = (key: string, line: number, name: string) =>
  ({ key, line, reference: name, selectionPath: "base-class-direct-getter", status: "exact", matchingExportedClips: [{ name }] });

function npcLocomotion(weaponType: number, references: readonly unknown[]) {
  const locomotion = createPawnLocomotionAnimation({ families: memoizedAnimationFamilyClipsOrFailure(packageWithAnimationFamilies(animationFamiliesDocument(references))),
    weaponType: () => ({ status: "resolved", weaponType }), runStart: () => npcRunsFromFirstTick, animationRates: undefined });
  locomotion.setServedMoveMultiplier(servedMoveMultiplier);
  return locomotion;
}

const channelPlaying = (clip: string): PawnChannelZero => ({ clip, rate: 1, elapsedSeconds: 0, completed: false, isLoadedClip: () => true });
const waitAtTweenZero = (clip: string) => ({ kind: "play", clip, pacing: { rate: servedMoveMultiplier, tweenSeconds: 0 } });

const orcShaman18013References = [
  ...["CastShortAnimName", "CastMidAnimName", "CastLongAnimName", "CastEndAnimName"].map((field, line) => exactReference(`${field}[0]`, line + 1, "atkwait")),
  exactReference("MagicShotAnimName[0]", 5, "spatk01"), exactReference("WaitAnimName[0]", 6, "Wait"), exactReference("Atk01AnimName[0]", 7, "atk01"),
];

describe(`MagicCancel 0x10512760 on any pawn compares channel 0 by name with the cast slots of the current weapon type (${rw9Citation})`, () => {
  it("snaps NPC 18013's atkwait cast slot to Wait at tween 0, and after the shot leaves atk01 for the next tick's Wait at tween 0.2", () => {
    const orcShaman = npcLocomotion(0, orcShaman18013References);
    expect(orcShaman.playMagicCancelWait(channelPlaying("atkwait"))).toEqual(waitAtTweenZero("Wait"));
    expect(orcShaman.inspection().lastPlayed.magicCancelWait).toEqual({ key: "WaitAnimName[0]", clip: "Wait" });
    const afterTheShot = npcLocomotion(0, orcShaman18013References);
    expect(afterTheShot.playMagicCancelWait(channelPlaying("atk01"))).toEqual({ kind: "keep" });
    expect(afterTheShot.tickStationary({ deltaSeconds: .1, yawRadians: 0, channel: channelPlaying("atk01") }))
      .toEqual({ kind: "play", clip: "Wait", pacing: { rate: servedMoveMultiplier, tweenSeconds: Math.fround(.2) } });
  });

  it("ends NPC 20296's throw on atkwait at tween 0, as its MagicShot name equals the throw clip atk01", () => {
    const throwWeaponType = servedMFighterWeaponTypes.WT_THROW;
    const lizardmanScout = npcLocomotion(throwWeaponType, [exactReference(`MagicShotAnimName[${throwWeaponType}]`, 1, "atk01"),
      exactReference(`AtkWaitAnimName[${throwWeaponType}]`, 2, "atkwait"), exactReference(`WaitAnimName[${throwWeaponType}]`, 3, "wait")]);
    lizardmanScout.setCombatStance(true);
    expect(lizardmanScout.playMagicCancelWait(channelPlaying("atk01"))).toEqual(waitAtTweenZero("atkwait"));
  });

  it("requests nothing over a sword attack clip, SpAtk01 or an idle wait, and reads the slots of the current weapon type only", () => {
    const fighter = npcLocomotion(1, [exactReference("CastMidAnimName[1]", 1, "CastMid_MFighter"), exactReference("CastMidAnimName[0]", 2, "CastMid_Hand_MFighter"),
      exactReference("WaitAnimName[1]", 3, "Wait_1HS_MFighter")]);
    for (const clip of ["Atk03_1HS_MFighter", "SpAtk01_1HS_MFighter", "Wait_1HS_MFighter", "CastMid_Hand_MFighter"]) {
      expect(fighter.playMagicCancelWait(channelPlaying(clip))).toEqual({ kind: "keep" });
    }
    expect(fighter.playMagicCancelWait(channelPlaying("CastMid_MFighter"))).toEqual(waitAtTweenZero("Wait_1HS_MFighter"));
  });
});
