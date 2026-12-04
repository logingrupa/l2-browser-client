import { describe, expect, it, vi } from "vitest";
import { createPawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { readNativeAnimationFamilyClips } from "../../src/assets/native/nativeAnimationFamilyClips";
import {
  refuseUnlistedLocomotionClip, selectableRunClips, selectRunAnimation, selectStandingWaitAnimation,
} from "../../src/assets/native/pawnLocomotionAnimationSelection";
import type { WeaponHandnessOfItem } from "../../src/assets/native/weapongrpHandness";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import { createEquippedWeaponAnimTypeFollower } from "../../src/runtime/equippedWeaponAnimTypeFollower";
import { animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterRunAndWaitReferences, servedMFighterWeaponTypes } from "./support/nativeAnimationFamiliesFixture";

const servedFamiliesPackage = packageWithAnimationFamilies(animationFamiliesDocument(servedMFighterRunAndWaitReferences));
const families = readNativeAnimationFamilyClips(servedFamiliesPackage);
const servedFMagicPackageWithoutFamilies = { manifest: { id: "interlude:assembly:character-9" } as AssetPackage["manifest"], files: new Map() } as AssetPackage;
const weaponType = (name: keyof typeof servedMFighterWeaponTypes) => ({ status: "resolved" as const, weaponType: servedMFighterWeaponTypes[name] });
const servedHandnessOneItemId = 7826, servedHeadArmorItemId = 26;
const handnessOneWeapon: WeaponHandnessOfItem = itemId => Promise.resolve(itemId === servedHandnessOneItemId
  ? { status: "listed", record: { tag: 0, handness: 1 } } : { status: "unlisted" });
const everyClipLoaded = () => true;
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe("run and standing wait selection by CurWeaponType", () => {
  it("plays Run_Hand_MFighter and Wait_Hand_MFighter bare-handed, Run_1HS_MFighter and Wait_1HS_MFighter for WT_1HS", () => {
    expect(selectRunAnimation(weaponType("WT_HAND"), families, "Wait_Hand_MFighter")).toEqual({ status: "play", key: "RunAnimName[0]", clip: "Run_Hand_MFighter" });
    expect(selectStandingWaitAnimation(weaponType("WT_HAND"), families)).toEqual({ status: "play", key: "WaitAnimName[0]", clip: "Wait_Hand_MFighter" });
    expect(selectRunAnimation(weaponType("WT_1HS"), families, "Wait_1HS_MFighter")).toEqual({ status: "play", key: "RunAnimName[1]", clip: "Run_1HS_MFighter" });
    expect(selectStandingWaitAnimation(weaponType("WT_1HS"), families)).toEqual({ status: "play", key: "WaitAnimName[1]", clip: "Wait_1HS_MFighter" });
  });

  it("keeps the channel 0 sequence when it already is Run[w], and switches it when CurWeaponType changes mid-run", () => {
    expect(selectRunAnimation(weaponType("WT_HAND"), families, "Run_Hand_MFighter"))
      .toEqual({ status: "keep-current", key: "RunAnimName[0]", cause: "run-sequence-already-playing" });
    expect(selectRunAnimation(weaponType("WT_1HS"), families, "Run_Hand_MFighter")).toEqual({ status: "play", key: "RunAnimName[1]", clip: "Run_1HS_MFighter" });
  });

  it("keeps the current sequence for the None names of WT_THROW, index 6", () => {
    expect(selectRunAnimation(weaponType("WT_THROW"), families, "Run_1HS_MFighter")).toEqual({ status: "keep-current", key: "RunAnimName[6]", cause: "none-name" });
    expect(selectStandingWaitAnimation(weaponType("WT_THROW"), families)).toEqual({ status: "keep-current", key: "WaitAnimName[6]", cause: "none-name" });
  });

  it("names an unread, unresolved or unknown weapon type, unavailable families and an unlisted clip", () => {
    expect(selectRunAnimation(null, families, null)).toEqual({ status: "gap", reason: "run-anim-weapon-type-unread" });
    expect(selectStandingWaitAnimation(null, families)).toEqual({ status: "gap", reason: "wait-anim-weapon-type-unread" });
    expect(selectRunAnimation({ status: "unresolved", reason: "skill-anim-hand-slot-undecoded:8" }, families, null))
      .toEqual({ status: "gap", reason: "skill-anim-hand-slot-undecoded:8" });
    expect(selectRunAnimation({ status: "resolved", weaponType: 8 }, families, null)).toEqual({ status: "gap", reason: "run-anim-weapon-type-unknown:8" });
    expect(selectStandingWaitAnimation(weaponType("WT_2HS"), "wait-anim-families-unavailable:no file"))
      .toEqual({ status: "gap", reason: "wait-anim-families-unavailable:no file" });
    expect(refuseUnlistedLocomotionClip(selectRunAnimation(weaponType("WT_2HS"), families, null), clip => clip !== "Run_2HS_MFighter", "run-anim"))
      .toEqual({ status: "gap", reason: "run-anim-clip-unlisted:Run_2HS_MFighter" });
  });

  it("lists the profile run clip first and every bound Run[w] clip once for the footstep definitions", () => {
    expect(selectableRunClips("Run_Hand_MFighter", families)).toEqual(["Run_Hand_MFighter", "Run_1HS_MFighter", "Run_2HS_MFighter"]);
    expect(selectableRunClips("Run_Hand_FMagic", "run-anim-families-unavailable:no file")).toEqual(["Run_Hand_FMagic"]);
  });
});

describe("local player locomotion animation owner", () => {
  it("follows the equipped hand slots: bare-handed, then 7826, then a head armor beside it, telling its listeners each time", async () => {
    const changes = vi.fn();
    let locomotion: ReturnType<typeof createPawnLocomotionAnimation> | null = null;
    const follower = createEquippedWeaponAnimTypeFollower(handnessOneWeapon, "fixture-failed", () => locomotion?.weaponTypeChanged());
    locomotion = createPawnLocomotionAnimation({ pawnPackage: servedFamiliesPackage, weaponType: () => follower.current() });
    const stopListening = locomotion.onWeaponTypeChange(changes);
    expect(locomotion.selectRun(null, everyClipLoaded)).toEqual({ status: "gap", reason: "run-anim-weapon-type-unread" });
    follower.follow(undefined); await settle();
    expect(locomotion.selectStandingWait(everyClipLoaded)).toMatchObject({ clip: "Wait_Hand_MFighter" });
    expect(locomotion.selectRun("Wait_Hand_MFighter", everyClipLoaded)).toMatchObject({ clip: "Run_Hand_MFighter" });
    follower.follow({ "body-part:7": servedHandnessOneItemId }); await settle();
    expect(locomotion.selectRun("Run_Hand_MFighter", everyClipLoaded)).toMatchObject({ status: "play", clip: "Run_1HS_MFighter" });
    expect(locomotion.selectStandingWait(everyClipLoaded)).toMatchObject({ clip: "Wait_1HS_MFighter" });
    expect(follower.follow({ "body-part:6": servedHeadArmorItemId, "body-part:7": servedHandnessOneItemId })).toBe(false);
    expect(follower.current()).toEqual({ status: "resolved", weaponType: 1 });
    expect(changes).toHaveBeenCalledTimes(2);
    expect(locomotion.inspection()).toMatchObject({ run: { clip: "Run_1HS_MFighter" }, standingWait: { clip: "Wait_1HS_MFighter" } });
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).toEqual(["pawn-wait-pose-stance-untraced", "pawn-run-rate-unported",
      "pawn-wait-rate-tween-unported", "pawn-wait-replay-trigger-untraced", "pawn-walk-turn-consumers-untraced",
      "pawn-locomotion-handness-above-one-undecoded", "pawn-locomotion-spawned-pawns-unported", "pawn-locomotion-live-capture-pending"]);
    stopListening();
    locomotion.weaponTypeChanged();
    expect(changes).toHaveBeenCalledTimes(2);
  });

  it("names the FMagic package that serves no animation families", () => {
    const locomotion = createPawnLocomotionAnimation({ pawnPackage: servedFMagicPackageWithoutFamilies, weaponType: () => weaponType("WT_HAND") });
    expect(locomotion.selectRun(null, everyClipLoaded)).toEqual({ status: "gap",
      reason: "run-anim-families-unavailable:Native package interlude:assembly:character-9 has no animation-families.json." });
    expect(locomotion.selectStandingWait(everyClipLoaded)).toMatchObject({ status: "gap", reason: expect.stringMatching(/^wait-anim-families-unavailable:/) });
    expect(locomotion.selectableRunClips("Run_Hand_FMagic")).toEqual(["Run_Hand_FMagic"]);
  });
});
