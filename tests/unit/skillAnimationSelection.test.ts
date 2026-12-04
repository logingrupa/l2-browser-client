import { describe, expect, it } from "vitest";
import { animationFamiliesFile, readNativeAnimationFamilyClips } from "../../src/assets/native/nativeAnimationFamilyClips";
import { overrideLastSkillAnimationSlice, selectSkillAnimation, type SkillAnimationSlice } from "../../src/assets/native/skillAnimationSelection";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterPackageId, servedMFighterSpecialAttackReferences, servedMFighterWeaponTypes,
} from "./support/nativeAnimationFamiliesFixture";
import { servedIceBoltToken, servedMFighterCastReferences, servedMMagicCastReferences, servedMMagicWeaponTypes } from "./support/servedIceBoltClipsFixture";

const servedPowerStrikeToken = "S";
const families = readNativeAnimationFamilyClips(packageWithAnimationFamilies(animationFamiliesDocument()));
const weaponType = (name: keyof typeof servedMFighterWeaponTypes) => ({ status: "resolved" as const, weaponType: servedMFighterWeaponTypes[name] });
const mmagicFamilies = readNativeAnimationFamilyClips(packageWithAnimationFamilies({ ...animationFamiliesDocument(servedMMagicCastReferences),
  section: "MMagic", weaponTypes: servedMMagicWeaponTypes }));
const mfighterCastFamilies = readNativeAnimationFamilyClips(packageWithAnimationFamilies(animationFamiliesDocument(servedMFighterCastReferences)));
const trimmedWeaponTypeOneCastKeys = new Set(["CastMidAnimName[1]", "CastEndAnimName[1]"]);
const mfighterCastFamiliesTrimmedOfWeaponTypeOneCastSlices = readNativeAnimationFamilyClips(packageWithAnimationFamilies(animationFamiliesDocument(
  servedMFighterCastReferences.filter(reference => !trimmedWeaponTypeOneCastKeys.has(reference.key)))));

describe("skill animation selection", () => {
  it("selects SpAtk01AnimName[CurWeaponType] for the S token, so WT_1HS plays SpAtk01_1HS_MFighter followed by the served wait_1HS_MFighter", () => {
    expect(selectSkillAnimation(servedPowerStrikeToken, weaponType("WT_1HS"), families)).toEqual({
      status: "selected", slices: [{ key: "SpAtk01AnimName[1]", status: "bound", clip: "SpAtk01_1HS_MFighter" }], flexibleSlice: null, weaponTypeName: "WT_1HS",
      postWait: { status: "selected", clip: "Wait_1HS_MFighter", key: "WaitAnimName[1]", gaps: [
        "skill-anim-post-wait-combat-flag-unstaged", "skill-anim-post-wait-rate-unresolved:pawn+0x6b4", "skill-anim-post-wait-start-untraced:UpdateMovementAnimation"] } });
  });

  it("keeps the current sequence after the skill clip when the wait family value is None, and still selects the skill clip", () => {
    expect(selectSkillAnimation(servedPowerStrikeToken, weaponType("WT_2HS"), families)).toMatchObject({ status: "selected",
      postWait: { status: "keep-current", key: "WaitAnimName[2]" } });
  });

  it("names a wait family value that resolves to no exported clip as a post-wait gap", () => {
    const unboundWait = readNativeAnimationFamilyClips(packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterSpecialAttackReferences,
      { key: "WaitAnimName[2]", line: 101, reference: "wait_2HS_MFighter", selectionPath: "base-class-direct-getter", status: "missing", matchingExportedClips: [] }])));
    expect(selectSkillAnimation(servedPowerStrikeToken, weaponType("WT_2HS"), unboundWait)).toMatchObject({ status: "selected",
      postWait: { status: "gap", reason: "skill-anim-clip-unresolved:WaitAnimName[2]:missing" } });
  });

  it("names the absent WT_HAND family value instead of playing a clip", () => {
    expect(selectSkillAnimation(servedPowerStrikeToken, weaponType("WT_HAND"), families)).toEqual({
      status: "gap", reason: "skill-anim-family-value-none:SpAtk01AnimName[0]" });
  });

  it("resolves the lowercase family value spatk01_2HS_MFighter to its exported clip through the served clip resolution", () => {
    expect(selectSkillAnimation(servedPowerStrikeToken, weaponType("WT_2HS"), families)).toMatchObject({ status: "selected",
      slices: [{ status: "bound", clip: "SpAtk01_2HS_MFighter" }] });
  });

  it("names a token other than S and f as undecoded", () => {
    expect(selectSkillAnimation("D", weaponType("WT_1HS"), families)).toEqual({ status: "gap", reason: "skill-anim-token-undecoded:D" });
  });

  it("selects [CastMid, CastEnd, MagicThrow][CurWeaponType] with flexible slice 1 for the f token from the served MMagic and MFighter families", () => {
    expect(selectSkillAnimation(servedIceBoltToken, weaponType("WT_HAND"), mmagicFamilies)).toEqual({ status: "selected", weaponTypeName: "WT_HAND",
      slices: [{ key: "CastMidAnimName[0]", status: "bound", clip: "CastMid_MMagic" }, { key: "CastEndAnimName[0]", status: "bound", clip: "CastEnd_MMagic" },
        { key: "MagicThrowAnimName[0]", status: "bound", clip: "MagicThrow_MMagic" }], flexibleSlice: 1,
      postWait: { status: "selected", clip: "Wait_Hand_MMagic", key: "WaitAnimName[0]", gaps: expect.any(Array) as unknown } });
    for (const weaponTypeName of ["WT_HAND", "WT_1HS"] as const) {
      expect(selectSkillAnimation(servedIceBoltToken, weaponType(weaponTypeName), mfighterCastFamilies)).toMatchObject({ status: "selected",
        slices: [{ clip: "CastMid_MFighter" }, { clip: "CastEnd_MFighter" }, { clip: "MagicThrow_MFighter" }], flexibleSlice: 1 });
    }
  });

  it("zeroes only the f slices whose family value a trimmed families document lacks and names the served WT_THROW, whose every slice is absent", () => {
    expect(selectSkillAnimation(servedIceBoltToken, weaponType("WT_1HS"), mfighterCastFamiliesTrimmedOfWeaponTypeOneCastSlices)).toMatchObject({ status: "selected", slices: [
      { key: "CastMidAnimName[1]", status: "zeroed", reason: "skill-anim-family-value-none:CastMidAnimName[1]" },
      { key: "CastEndAnimName[1]", status: "zeroed", reason: "skill-anim-family-value-none:CastEndAnimName[1]" },
      { key: "MagicThrowAnimName[1]", status: "bound", clip: "MagicThrow_MFighter" }] });
    expect(selectSkillAnimation(servedIceBoltToken, weaponType("WT_THROW"), mmagicFamilies)).toEqual({ status: "gap",
      reason: "skill-anim-family-value-none:CastMidAnimName[6]" });
  });

  it("passes an unresolved weapon type through and names a weapon type outside the served enum", () => {
    expect(selectSkillAnimation(servedPowerStrikeToken, { status: "unresolved", reason: "skill-anim-hand-slot-undecoded:8" }, families))
      .toEqual({ status: "gap", reason: "skill-anim-hand-slot-undecoded:8" });
    expect(selectSkillAnimation(servedPowerStrikeToken, { status: "resolved", weaponType: 8 }, families))
      .toEqual({ status: "gap", reason: "skill-anim-weapon-type-unknown:8" });
  });
});

describe("skill animation +0x694&4 last slice override", () => {
  const overrideKey = "skill-anim-last-slice-override:+0x694&4";
  const fSlices: readonly SkillAnimationSlice[] = [{ key: "CastMidAnimName[0]", status: "bound", clip: "CastMid_MMagic" },
    { key: "CastEndAnimName[0]", status: "zeroed", reason: "missing" }, { key: "MagicThrowAnimName[0]", status: "bound", clip: "MagicThrow_MMagic" }];

  it("replaces Anis[count - 1] with the lookup clip and keeps the earlier slices and the count", () => {
    expect(overrideLastSkillAnimationSlice(fSlices, { flag: "set", lookupClip: "NpcClip" }))
      .toEqual([fSlices[0], fSlices[1], { key: overrideKey, status: "bound", clip: "NpcClip" }]);
  });

  it("fills Anis[0] with count 1 when no slice was selected", () => {
    expect(overrideLastSkillAnimationSlice([], { flag: "set", lookupClip: "NpcClip" })).toEqual([{ key: overrideKey, status: "bound", clip: "NpcClip" }]);
  });

  it("changes nothing while the flag is clear or the lookup misses", () => {
    expect(overrideLastSkillAnimationSlice(fSlices, { flag: "clear" })).toBe(fSlices);
    expect(overrideLastSkillAnimationSlice(fSlices, { flag: "set", lookupClip: null })).toBe(fSlices);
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
