import { describe, expect, it } from "vitest";
import { readMeleeAttackOnAttack } from "../../src/assets/native/meleeAttackAnimationSelection";
import { readNativeAnimationFamilyClips } from "../../src/assets/native/nativeAnimationFamilyClips";
import { resolveEquippedWeaponAnimType } from "../../src/assets/native/nativeWeaponAnimType";
import {
  selectCurrentWaitAnimation, selectRunAnimation, selectTurnAnimation, selectWalkAnimation, standingWaitType, type PawnCurrentWaitInputs,
} from "../../src/assets/native/pawnLocomotionAnimationSelection";
import { selectSkillAnimation } from "../../src/assets/native/skillAnimationSelection";
import type { WeaponHandnessOfItem } from "../../src/assets/native/weapongrpHandness";
import { liveCaptures } from "../fixtures/liveCaptures20261227Fixture";
import { animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterBowReferences } from "./support/nativeAnimationFamiliesFixture";

const servedBowHandness = 5;
const standingOutOfCombat: PawnCurrentWaitInputs = { combatStance: false, waitType: standingWaitType, dead: false };
const servedPowerStrikeToken = "S";
const families = readNativeAnimationFamilyClips(packageWithAnimationFamilies(animationFamiliesDocument(servedMFighterBowReferences)));
const pinned = liveCaptures.bowWeaponType;
const bowHandnessOfItem: WeaponHandnessOfItem = itemId => Promise.resolve(itemId === pinned.bowItemId
  ? { status: "listed", record: { tag: 0, handness: servedBowHandness, addBone: 0 } } : { status: "unlisted" });

async function resolvedBowWeaponType() {
  const read = await resolveEquippedWeaponAnimType({ "body-part:14": pinned.bowItemId }, bowHandnessOfItem, "player");
  expect(read).toEqual({ status: "resolved", weaponType: pinned.weaponType });
  return read;
}

describe("WT_BOW from bow 13 in the both-hands field through every CurWeaponType consumer", () => {
  it("plays the served Run, Walk, Turn, Wait and AtkWait Bow clips at index 5", async () => {
    const bow = await resolvedBowWeaponType();
    expect(selectRunAnimation(bow, families, "Wait_Bow_MFighter")).toEqual({ status: "play", key: "RunAnimName[5]", clip: "Run_Bow_MFighter" });
    expect(selectWalkAnimation(bow, families, "Wait_Bow_MFighter")).toEqual({ status: "play", key: "WalkAnimName[5]", clip: "Walk_Bow_MFighter" });
    expect(selectTurnAnimation(bow, families, "Wait_Bow_MFighter")).toEqual({ status: "play", key: "TurnAnimName[5]", clip: "Walk_Bow_MFighter" });
    expect(selectCurrentWaitAnimation(bow, families, standingOutOfCombat)).toEqual({ status: "play", key: "WaitAnimName[5]", clip: "Wait_Bow_MFighter" });
    expect(selectCurrentWaitAnimation(bow, families, { ...standingOutOfCombat, combatStance: true })).toEqual({ status: "play", key: "AtkWaitAnimName[5]", clip: "AtkWait_Bow_MFighter" });
  });

  it("keeps the untraced OnAttack action 2 gap for the bow attack instead of drawing Atk01_Bow_MFighter", async () => {
    expect(readMeleeAttackOnAttack(await resolvedBowWeaponType(), families)).toEqual({ status: "gap", reason: "melee-attack-bow-action-unported" });
  });

  it("selects SpAtk01_Bow_MFighter for the S token with the Wait_Bow_MFighter post-wait", async () => {
    expect(selectSkillAnimation(servedPowerStrikeToken, await resolvedBowWeaponType(), families)).toMatchObject({ status: "selected", weaponTypeName: "WT_BOW",
      slices: [{ key: "SpAtk01AnimName[5]", status: "bound", clip: "SpAtk01_Bow_MFighter" }], postWait: { status: "selected", key: "WaitAnimName[5]", clip: "Wait_Bow_MFighter" } });
  });
});
