import { describe, expect, it } from "vitest";
import { animationFamiliesFile, readNativeAnimationFamilyClips } from "../../src/assets/native/nativeAnimationFamilyClips";
import { selectSkillAnimation } from "../../src/assets/native/skillAnimationSelection";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterPackageId, servedMFighterSpecialAttackReferences, servedMFighterWeaponTypes,
} from "./support/nativeAnimationFamiliesFixture";

const servedPowerStrikeToken = "S";
const servedIceBoltToken = "f";
const families = readNativeAnimationFamilyClips(packageWithAnimationFamilies(animationFamiliesDocument()));
const weaponType = (name: keyof typeof servedMFighterWeaponTypes) => ({ status: "resolved" as const, weaponType: servedMFighterWeaponTypes[name] });

describe("skill animation selection", () => {
  it("selects SpAtk01AnimName[CurWeaponType] for the S token, so WT_1HS plays SpAtk01_1HS_MFighter followed by the served wait_1HS_MFighter", () => {
    expect(selectSkillAnimation(servedPowerStrikeToken, weaponType("WT_1HS"), families)).toEqual({
      status: "selected", clip: "SpAtk01_1HS_MFighter", key: "SpAtk01AnimName[1]", weaponTypeName: "WT_1HS",
      postWait: { status: "selected", clip: "Wait_1HS_MFighter", key: "WaitAnimName[1]", gaps: [
        "skill-anim-post-wait-combat-flag-unstaged", "skill-anim-post-wait-rate-unresolved:pawn+0x6b4", "skill-anim-post-wait-start-untraced:UpdateMovementAnimation"] } });
  });

  it("names an absent wait family value as a post-wait gap and still selects the skill clip", () => {
    expect(selectSkillAnimation(servedPowerStrikeToken, weaponType("WT_2HS"), families)).toMatchObject({ status: "selected",
      postWait: { status: "gap", reason: "skill-anim-family-value-none:WaitAnimName[2]" } });
  });

  it("names the absent WT_HAND family value instead of playing a clip", () => {
    expect(selectSkillAnimation(servedPowerStrikeToken, weaponType("WT_HAND"), families)).toEqual({
      status: "gap", reason: "skill-anim-family-value-none:SpAtk01AnimName[0]" });
  });

  it("resolves the lowercase family value spatk01_2HS_MFighter to its exported clip through the served clip resolution", () => {
    expect(selectSkillAnimation(servedPowerStrikeToken, weaponType("WT_2HS"), families)).toMatchObject({ status: "selected", clip: "SpAtk01_2HS_MFighter" });
  });

  it("names a token other than S as undecoded", () => {
    expect(selectSkillAnimation(servedIceBoltToken, weaponType("WT_1HS"), families)).toEqual({ status: "gap", reason: "skill-anim-token-undecoded:f" });
  });

  it("passes an unresolved weapon type through and names a weapon type outside the served enum", () => {
    expect(selectSkillAnimation(servedPowerStrikeToken, { status: "unresolved", reason: "skill-anim-hand-slot-undecoded:8" }, families))
      .toEqual({ status: "gap", reason: "skill-anim-hand-slot-undecoded:8" });
    expect(selectSkillAnimation(servedPowerStrikeToken, { status: "resolved", weaponType: 8 }, families))
      .toEqual({ status: "gap", reason: "skill-anim-weapon-type-unknown:8" });
  });
});

describe("native animation family clips", () => {
  it("refuses a package without the animation families file", () => {
    const asset: AssetPackage = { manifest: { id: servedMFighterPackageId } as AssetPackage["manifest"], files: new Map() };
    expect(() => readNativeAnimationFamilyClips(asset)).toThrow(`has no ${animationFamiliesFile}`);
  });

  it.each([
    ["a schema other than 1", { ...animationFamiliesDocument(), schemaVersion: 2 }, "schemaVersion must be 1"],
    ["a duplicated weapon type index", { ...animationFamiliesDocument(), weaponTypes: { ...servedMFighterWeaponTypes, WT_EXTRA: 1 } }, "WT_EXTRA has no unique index"],
    ["a bound reference without one exported clip",
      animationFamiliesDocument([{ ...servedMFighterSpecialAttackReferences[0], matchingExportedClips: [] }]), "SpAtk01AnimName[1] is exact without exactly one"],
    ["a key repeated with a different clip",
      animationFamiliesDocument([servedMFighterSpecialAttackReferences[0], { ...servedMFighterSpecialAttackReferences[1], key: "SpAtk01AnimName[1]" }]),
      "SpAtk01AnimName[1] resolves to differing clips"],
  ])("refuses families with %s", (_label, document, problem) => {
    expect(() => readNativeAnimationFamilyClips(packageWithAnimationFamilies(document))).toThrow(problem);
  });

  it("keeps a byte-identical repeated reference", () => {
    const repeated = readNativeAnimationFamilyClips(packageWithAnimationFamilies(animationFamiliesDocument([
      servedMFighterSpecialAttackReferences[0], servedMFighterSpecialAttackReferences[0]])));
    expect(repeated.clipOfKey("SpAtk01AnimName[1]")).toEqual({ status: "bound", clip: "SpAtk01_1HS_MFighter" });
  });
});
