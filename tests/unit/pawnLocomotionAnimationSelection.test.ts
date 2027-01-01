import { describe, expect, it } from "vitest";
import { createPawnLocomotionAnimation, type PawnMovementTick } from "../../src/animation/pawnLocomotionAnimation";
import { memoizedAnimationFamilyClipsOrFailure, readNativeAnimationFamilyClips } from "../../src/assets/native/nativeAnimationFamilyClips";
import {
  findPawnWalkSequence, refuseUnlistedLocomotionClip, selectableRunClips, selectableWalkClips, selectCurrentWaitAnimation, selectRunAnimation, selectTurnAnimation, selectWalkAnimation,
  fakeDeathWaitType, sittingWaitType, standingWaitType, type PawnCurrentWaitInputs,
} from "../../src/assets/native/pawnLocomotionAnimationSelection";
import type { NativeAnimationRates } from "../../src/assets/native/nativeProfileAnimationRates";
import type { WeaponAnimTypeRead } from "../../src/assets/native/skillAnimationSelection";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterRunAndWaitReferences,
  servedMFighterHandWaitPoseReferences, servedMFighterWeaponTypes,
} from "./support/nativeAnimationFamiliesFixture";
import {
  npcRunsFromFirstTick, pawnRunStartOfWalkAnimFrame, unservedPawnRunStart, type PawnRunStart,
} from "../../src/scene/world/movement/core/pawnRunStart";
import { pawnRules } from "../fixtures/movement/pawnWorldFixtures";
import { liveCaptureCitation, liveCaptureManifestPrefix, liveCaptures } from "../fixtures/liveCaptures20261227Fixture";
import { throwEndTa1ManifestPrefix, throwEndTa1ReportCitation } from "../fixtures/throwEndTa1Fixture";
import { servedMFighterAnimationRates, syntheticSectionAnimationRates } from "../fixtures/servedAnimationRatesFixture";

const servedFamiliesPackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
  ...servedMFighterHandCombatWaitWalkAndTurnReferences]));
const families = readNativeAnimationFamilyClips(servedFamiliesPackage);
const servedFMagicPackageWithoutFamilies = { manifest: { id: "interlude:assembly:character-9" } as AssetPackage["manifest"], files: new Map() } as AssetPackage;
const weaponType = (name: keyof typeof servedMFighterWeaponTypes) => ({ status: "resolved" as const, weaponType: servedMFighterWeaponTypes[name] });
const everyClipLoaded = () => true;
const waitTweenSeconds = 0.20000000298023224, turnRunAndWalkTweenSeconds = 0.10000000149011612;
const headingUnitsPerRadian = 32768 / Math.PI;
const standingOutOfCombat: PawnCurrentWaitInputs = { combatStance: false, waitType: standingWaitType, dead: false };
const standingInCombat: PawnCurrentWaitInputs = { ...standingOutOfCombat, combatStance: true };
const stationaryTickSeconds = .1;

function locomotionWith(read: WeaponAnimTypeRead | null = weaponType("WT_HAND"), pawnPackage: AssetPackage = servedFamiliesPackage,
  runStart: PawnRunStart = npcRunsFromFirstTick, animationRates: NativeAnimationRates | undefined = undefined) {
  return createPawnLocomotionAnimation({ animationRates, families: memoizedAnimationFamilyClipsOrFailure(pawnPackage), weaponType: () => read, runStart: () => runStart });
}

function tick(clip: string | null, overrides: Partial<PawnMovementTick> = {}): PawnMovementTick {
  return { deltaSeconds: stationaryTickSeconds, yawRadians: 0, channel: { clip, rate: 1, completed: false, isLoadedClip: everyClipLoaded }, ...overrides };
}

describe("run, walk, turn and current wait selection by CurWeaponType", () => {
  it("plays Run_Hand, Walk_Hand and Wait_Hand bare-handed, Run_1HS and Wait_1HS for WT_1HS, and AtkWait_Hand in combat stance", () => {
    expect(selectRunAnimation(weaponType("WT_HAND"), families, "Wait_Hand_MFighter")).toEqual({ status: "play", key: "RunAnimName[0]", clip: "Run_Hand_MFighter" });
    expect(selectWalkAnimation(weaponType("WT_HAND"), families, "Wait_Hand_MFighter")).toEqual({ status: "play", key: "WalkAnimName[0]", clip: "Walk_Hand_MFighter" });
    expect(selectCurrentWaitAnimation(weaponType("WT_HAND"), families, standingOutOfCombat)).toEqual({ status: "play", key: "WaitAnimName[0]", clip: "Wait_Hand_MFighter" });
    expect(selectCurrentWaitAnimation(weaponType("WT_HAND"), families, standingInCombat)).toEqual({ status: "play", key: "AtkWaitAnimName[0]", clip: "AtkWait_Hand_MFighter" });
    expect(selectRunAnimation(weaponType("WT_1HS"), families, "Wait_1HS_MFighter")).toEqual({ status: "play", key: "RunAnimName[1]", clip: "Run_1HS_MFighter" });
    expect(selectCurrentWaitAnimation(weaponType("WT_1HS"), families, standingOutOfCombat)).toEqual({ status: "play", key: "WaitAnimName[1]", clip: "Wait_1HS_MFighter" });
    expect(selectTurnAnimation(weaponType("WT_HAND"), families, "Wait_Hand_MFighter")).toEqual({ status: "play", key: "TurnAnimName[0]", clip: "Walk_Hand_MFighter" });
  });

  it("keeps the channel 0 sequence when it already is the selected clip, and switches it when CurWeaponType changes mid-run", () => {
    expect(selectRunAnimation(weaponType("WT_HAND"), families, "Run_Hand_MFighter"))
      .toEqual({ status: "keep-current", key: "RunAnimName[0]", cause: "channel-sequence-already-playing" });
    expect(selectWalkAnimation(weaponType("WT_HAND"), families, "Walk_Hand_MFighter"))
      .toEqual({ status: "keep-current", key: "WalkAnimName[0]", cause: "channel-sequence-already-playing" });
    expect(selectRunAnimation(weaponType("WT_1HS"), families, "Run_Hand_MFighter")).toEqual({ status: "play", key: "RunAnimName[1]", clip: "Run_1HS_MFighter" });
  });

  it("keeps the current sequence for the None names of WT_THROW, index 6", () => {
    expect(selectRunAnimation(weaponType("WT_THROW"), families, "Run_1HS_MFighter")).toEqual({ status: "keep-current", key: "RunAnimName[6]", cause: "none-name" });
    expect(selectCurrentWaitAnimation(weaponType("WT_THROW"), families, standingOutOfCombat)).toEqual({ status: "keep-current", key: "WaitAnimName[6]", cause: "none-name" });
    expect(selectCurrentWaitAnimation(weaponType("WT_THROW"), families, standingInCombat)).toEqual({ status: "keep-current", key: "AtkWaitAnimName[6]", cause: "none-name" });
    expect(selectTurnAnimation(weaponType("WT_THROW"), families, null)).toEqual({ status: "keep-current", key: "TurnAnimName[6]", cause: "none-name" });
  });

  it("RW13-5 finds WalkAnimName[w] when bound, not-found when unreferenced or missing from the mesh, and unresolved for any other status or input", () => {
    const syntheticWalkReference = (index: number, status: string, clips: readonly { readonly name: string }[]) => ({ key: `WalkAnimName[${index}]`,
      line: 1000 + index, reference: `synthetic_walk_${index}`, selectionPath: "unverified", status, matchingExportedClips: clips });
    const walkFamilies = readNativeAnimationFamilyClips(packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
      ...servedMFighterHandCombatWaitWalkAndTurnReferences, syntheticWalkReference(3, "exact", [{ name: "synthetic_walk_3" }]),
      syntheticWalkReference(4, "missing", []), syntheticWalkReference(2, "ambiguous", [{ name: "a" }, { name: "b" }]),
      syntheticWalkReference(7, "unsupported-syntax", [])])));
    expect(findPawnWalkSequence(weaponType("WT_HAND"), walkFamilies)).toEqual({ kind: "found" });
    expect(findPawnWalkSequence(weaponType("WT_DUAL"), walkFamilies)).toEqual({ kind: "found" });
    expect(findPawnWalkSequence(weaponType("WT_1HS"), walkFamilies)).toEqual({ kind: "not-found", key: "WalkAnimName[1]", familyStatus: "unreferenced" });
    expect(findPawnWalkSequence(weaponType("WT_POLE"), walkFamilies)).toEqual({ kind: "not-found", key: "WalkAnimName[4]", familyStatus: "missing" });
    expect(findPawnWalkSequence(weaponType("WT_2HS"), walkFamilies))
      .toEqual({ kind: "unresolved", reason: "walk-anim-sequence-lookup-unresolved:WalkAnimName[2]:ambiguous" });
    expect(findPawnWalkSequence(weaponType("WT_DUALFIST"), walkFamilies))
      .toEqual({ kind: "unresolved", reason: "walk-anim-sequence-lookup-unresolved:WalkAnimName[7]:unsupported-syntax" });
    expect(findPawnWalkSequence(null, walkFamilies)).toEqual({ kind: "unresolved", reason: "walk-anim-weapon-type-unread" });
    expect(findPawnWalkSequence({ status: "unresolved", reason: "weapongrp-not-in-catalog" }, walkFamilies))
      .toEqual({ kind: "unresolved", reason: "weapongrp-not-in-catalog" });
    expect(findPawnWalkSequence({ status: "resolved", weaponType: 8 }, walkFamilies)).toEqual({ kind: "unresolved", reason: "walk-anim-weapon-type-unknown:8" });
    expect(findPawnWalkSequence(weaponType("WT_HAND"), "walk-anim-families-unavailable:no file"))
      .toEqual({ kind: "unresolved", reason: "walk-anim-families-unavailable:no file" });
  });

  it("names an unread, unresolved or unknown weapon type, unavailable families and an unlisted clip", () => {
    expect(selectRunAnimation(null, families, null)).toEqual({ status: "gap", reason: "run-anim-weapon-type-unread" });
    expect(selectCurrentWaitAnimation(null, families, standingOutOfCombat)).toEqual({ status: "gap", reason: "wait-anim-weapon-type-unread" });
    expect(selectWalkAnimation(null, families, null)).toEqual({ status: "gap", reason: "walk-anim-weapon-type-unread" });
    expect(selectRunAnimation({ status: "unresolved", reason: "weapongrp-not-in-catalog" }, families, null))
      .toEqual({ status: "gap", reason: "weapongrp-not-in-catalog" });
    expect(selectRunAnimation({ status: "resolved", weaponType: 8 }, families, null)).toEqual({ status: "gap", reason: "run-anim-weapon-type-unknown:8" });
    expect(selectCurrentWaitAnimation(weaponType("WT_2HS"), "wait-anim-families-unavailable:no file", standingOutOfCombat))
      .toEqual({ status: "gap", reason: "wait-anim-families-unavailable:no file" });
    expect(refuseUnlistedLocomotionClip(selectRunAnimation(weaponType("WT_2HS"), families, null), clip => clip !== "Run_2HS_MFighter", "run-anim"))
      .toEqual({ status: "gap", reason: "run-anim-clip-unlisted:Run_2HS_MFighter" });
  });

  it("waits on DeathWait[w] while bDead is set or at WaitType 2, on SitWait[w] at WaitType 0, and pins bDead over WaitType 0", () => {
    const poseFamilies = readNativeAnimationFamilyClips(packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
      ...servedMFighterHandCombatWaitWalkAndTurnReferences, ...servedMFighterHandWaitPoseReferences])));
    const deathWait = { status: "play", key: "DeathWaitAnimName[0]", clip: "DeathWait_MFighter" };
    expect(selectCurrentWaitAnimation(weaponType("WT_HAND"), poseFamilies, { ...standingInCombat, dead: true })).toEqual(deathWait);
    expect(selectCurrentWaitAnimation(weaponType("WT_HAND"), poseFamilies, { ...standingInCombat, waitType: fakeDeathWaitType })).toEqual(deathWait);
    expect(selectCurrentWaitAnimation(weaponType("WT_HAND"), poseFamilies, { ...standingInCombat, waitType: sittingWaitType }))
      .toEqual({ status: "play", key: "SitWaitAnimName[0]", clip: "SitWait_MFighter" });
    expect(selectCurrentWaitAnimation(weaponType("WT_HAND"), poseFamilies, { ...standingOutOfCombat, waitType: sittingWaitType, dead: true }))
      .toEqual(deathWait);
    expect(selectCurrentWaitAnimation(weaponType("WT_1HS"), poseFamilies, { ...standingOutOfCombat, waitType: sittingWaitType }))
      .toEqual({ status: "keep-current", key: "SitWaitAnimName[1]", cause: "none-name" });
  });

  it("lists the profile clip first and every bound Run[w] and Walk[w] clip once for the footstep definitions", () => {
    expect(selectableRunClips("Run_Hand_MFighter", families)).toEqual(["Run_Hand_MFighter", "Run_1HS_MFighter", "Run_2HS_MFighter"]);
    expect(selectableWalkClips("Walk_Hand_MFighter", families)).toEqual(["Walk_Hand_MFighter"]);
    expect(selectableRunClips("Run_Hand_FMagic", "run-anim-families-unavailable:no file")).toEqual(["Run_Hand_FMagic"]);
  });
});

describe("UpdateMovementAnimation ordinary ground ticks of the local pawn", () => {
  it("plays the plain standing wait with tween float 0.2 when channel 0 differs, then keeps it", () => {
    const locomotion = locomotionWith();
    expect(locomotion.tickStationary(tick("Run_Hand_MFighter")))
      .toEqual({ kind: "play", clip: "Wait_Hand_MFighter", pacing: { rate: 1, tweenSeconds: waitTweenSeconds } });
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter"))).toEqual({ kind: "keep" });
    expect(locomotion.inspection().standingWait).toEqual({ status: "play", key: "WaitAnimName[0]", clip: "Wait_Hand_MFighter" });
  });

  it("waits on AtkWait[w] in combat stance until the stance stops, then returns to Wait[w]", () => {
    const locomotion = locomotionWith();
    locomotion.setCombatStance(true);
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter"))).toMatchObject({ kind: "play", clip: "AtkWait_Hand_MFighter" });
    expect(locomotion.tickStationary(tick("AtkWait_Hand_MFighter"))).toEqual({ kind: "keep" });
    expect(locomotion.inspection().combatStance).toBe(true);
    locomotion.setCombatStance(false);
    expect(locomotion.tickStationary(tick("AtkWait_Hand_MFighter"))).toMatchObject({ kind: "play", clip: "Wait_Hand_MFighter" });
  });

  it("forces the wait request on the first stationary tick after movement even when channel 0 already names it", () => {
    const locomotion = locomotionWith();
    expect(locomotion.tickMoving({ ...tick("Wait_Hand_MFighter"), gait: "run" }))
      .toEqual({ kind: "play", clip: "Run_Hand_MFighter", pacing: { rate: 1, tweenSeconds: turnRunAndWalkTweenSeconds } });
    expect(locomotion.inspection().elapsedMoveSeconds).toBeCloseTo(stationaryTickSeconds);
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter"))).toMatchObject({ kind: "play", clip: "Wait_Hand_MFighter" });
    expect(locomotion.inspection().elapsedMoveSeconds).toBe(0);
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter"))).toEqual({ kind: "keep" });
  });

  it("only saves the yaw and resets or adds elapsed move time while an action clip holds channel 0", () => {
    const locomotion = locomotionWith();
    const yawOverOneUnitPerMillisecond = 2 * stationaryTickSeconds * 1000 / headingUnitsPerRadian;
    locomotion.tickMoving({ ...tick("Wait_Hand_MFighter"), gait: "run" });
    locomotion.tickKeepingActionClip({ deltaSeconds: stationaryTickSeconds, yawRadians: 0, moving: true, channel: tick("Atk01_Hand_MFighter").channel });
    expect(locomotion.inspection().elapsedMoveSeconds).toBeCloseTo(2 * stationaryTickSeconds);
    locomotion.tickKeepingActionClip({ deltaSeconds: stationaryTickSeconds, yawRadians: yawOverOneUnitPerMillisecond, moving: false,
      channel: tick("Atk01_Hand_MFighter").channel });
    expect(locomotion.inspection().elapsedMoveSeconds).toBe(0);
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter", { yawRadians: yawOverOneUnitPerMillisecond }))).toEqual({ kind: "keep" });
  });

  it("walks on Walk[w] when the gait is not the run move byte, only when channel 0 differs", () => {
    const locomotion = locomotionWith();
    expect(locomotion.tickMoving({ ...tick("Run_Hand_MFighter"), gait: "walk" }))
      .toEqual({ kind: "play", clip: "Walk_Hand_MFighter", pacing: { rate: 1, tweenSeconds: turnRunAndWalkTweenSeconds } });
    expect(locomotion.tickMoving({ ...tick("Walk_Hand_MFighter"), gait: "walk" })).toEqual({ kind: "keep" });
    expect(locomotion.inspection().walk).toEqual({ status: "keep-current", key: "WalkAnimName[0]", cause: "channel-sequence-already-playing" });
  });

  it("runs on Walk[w] while MoveTimer <= the served walkanimframe 12 / 30 and on Run[w] from the first tick above it", () => {
    const locomotion = locomotionWith(weaponType("WT_HAND"), servedFamiliesPackage, pawnRunStartOfWalkAnimFrame(12, pawnRules));
    const eighthSecondRunTick = (clip: string) => ({ ...tick(clip, { deltaSeconds: 0.125 }), gait: "run" as const });
    expect(locomotion.tickMoving(eighthSecondRunTick("Wait_Hand_MFighter"))).toMatchObject({ kind: "play", clip: "Walk_Hand_MFighter" });
    expect(locomotion.tickMoving(eighthSecondRunTick("Walk_Hand_MFighter"))).toEqual({ kind: "keep" });
    expect(locomotion.tickMoving(eighthSecondRunTick("Walk_Hand_MFighter"))).toEqual({ kind: "keep" });
    expect(locomotion.inspection()).toMatchObject({ elapsedMoveSeconds: 0.375, run: null, lastPlayed: { walk: { key: "WalkAnimName[0]" }, run: null },
      runStart: { kind: "walks-until-limit", walkAnimFrameInMove: 12, limitSeconds: 0.4 } });
    expect(locomotion.tickMoving(eighthSecondRunTick("Walk_Hand_MFighter"))).toMatchObject({ kind: "play", clip: "Run_Hand_MFighter" });
    expect(locomotion.inspection()).toMatchObject({ elapsedMoveSeconds: 0.5, lastPlayed: { run: { key: "RunAnimName[0]", clip: "Run_Hand_MFighter" } } });
    expect(locomotion.tickStationary(tick("Run_Hand_MFighter"))).toMatchObject({ kind: "play", clip: "Wait_Hand_MFighter" });
    expect(locomotion.tickMoving(eighthSecondRunTick("Wait_Hand_MFighter"))).toMatchObject({ kind: "play", clip: "Walk_Hand_MFighter" });
  });

  it("keeps the channel 0 clip on the run gait and names chargrp-walk-anim-frame-unserved when the pawn has no served walkanimframe", () => {
    const locomotion = locomotionWith(weaponType("WT_HAND"), servedFamiliesPackage, unservedPawnRunStart("chargrp-row-15-not-served"));
    expect(locomotion.tickMoving({ ...tick("Wait_Hand_MFighter", { deltaSeconds: 3 }), gait: "run" })).toEqual({ kind: "keep" });
    expect(locomotion.tickMoving({ ...tick("Wait_Hand_MFighter"), gait: "walk" })).toMatchObject({ kind: "play", clip: "Walk_Hand_MFighter" });
    const unservedGap = locomotion.inspection().namedGaps.find(gap => gap.name === "chargrp-walk-anim-frame-unserved");
    expect(unservedGap?.detail).toMatch(/^chargrp-row-15-not-served: /);
    expect(locomotionWith().inspection().namedGaps.map(gap => gap.name)).not.toContain("chargrp-walk-anim-frame-unserved");
  });

  it("turns on GetCurTurnAnimName with tween float 0.1 above 1 heading unit per millisecond, and waits at or below it", () => {
    const locomotion = locomotionWith();
    const yawOverOneUnitPerMillisecond = 2 * stationaryTickSeconds * 1000 / headingUnitsPerRadian;
    const yawUnderOneUnitPerMillisecond = yawOverOneUnitPerMillisecond / 4;
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter"))).toEqual({ kind: "keep" });
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter", { yawRadians: yawOverOneUnitPerMillisecond })))
      .toEqual({ kind: "play", clip: "Walk_Hand_MFighter", pacing: { rate: 1, tweenSeconds: turnRunAndWalkTweenSeconds } });
    expect(locomotion.tickStationary(tick("Walk_Hand_MFighter", { yawRadians: 0 }))).toEqual({ kind: "keep" });
    expect(locomotion.tickStationary(tick("Walk_Hand_MFighter", { yawRadians: yawUnderOneUnitPerMillisecond })))
      .toMatchObject({ kind: "play", clip: "Wait_Hand_MFighter" });
  });

  it("keeps channel 0 on a None turn or wait name", () => {
    const throwing = locomotionWith(weaponType("WT_THROW"));
    expect(throwing.tickStationary(tick("Run_Hand_MFighter"))).toEqual({ kind: "keep" });
    expect(throwing.tickStationary(tick("Run_Hand_MFighter", { yawRadians: 1 }))).toEqual({ kind: "keep" });
    expect(throwing.inspection().turn).toEqual({ status: "keep-current", key: "TurnAnimName[6]", cause: "none-name" });
  });

  it("reaches the rate check on a None name and on the turn channel 0 already plays, so a moveMultiplier change still sets the rate", () => {
    const yawOverOneUnitPerMillisecond = 2 * stationaryTickSeconds * 1000 / headingUnitsPerRadian;
    const servedRate = Math.fround(1.5);
    const throwing = locomotionWith(weaponType("WT_THROW"));
    throwing.setServedMoveMultiplier(1.5);
    expect(throwing.tickStationary(tick("Run_Hand_MFighter"))).toEqual({ kind: "set-rate", rate: servedRate });
    expect(throwing.tickStationary(tick("Run_Hand_MFighter", { yawRadians: yawOverOneUnitPerMillisecond }))).toEqual({ kind: "set-rate", rate: servedRate });
    expect(throwing.tickStationary(tick("Run_Hand_MFighter", { yawRadians: 0, channel: { clip: "Run_Hand_MFighter", rate: servedRate,
      completed: false, isLoadedClip: everyClipLoaded } }))).toEqual({ kind: "keep" });
    const turning = locomotionWith();
    expect(turning.tickStationary(tick("Wait_Hand_MFighter"))).toEqual({ kind: "keep" });
    expect(turning.tickStationary(tick("Wait_Hand_MFighter", { yawRadians: yawOverOneUnitPerMillisecond })))
      .toEqual({ kind: "play", clip: "Walk_Hand_MFighter", pacing: { rate: 1, tweenSeconds: turnRunAndWalkTweenSeconds } });
    turning.setServedMoveMultiplier(1.5);
    expect(turning.tickStationary(tick("Walk_Hand_MFighter", { yawRadians: 2 * yawOverOneUnitPerMillisecond })))
      .toEqual({ kind: "set-rate", rate: servedRate });
    expect(turning.inspection().turn).toEqual({ status: "keep-current", key: "TurnAnimName[0]", cause: "channel-sequence-already-playing" });
  });

  it("keeps the last played clip for the inspection after a tick that keeps the sequence channel 0 already plays", () => {
    const locomotion = locomotionWith();
    expect(locomotion.inspection().lastPlayed).toEqual({ run: null, walk: null, standingWait: null, turn: null, waitTypeTransition: null, playWaiting: null,
      magicCancelWait: null, fall: null });
    expect(locomotion.tickMoving({ ...tick("Wait_Hand_MFighter"), gait: "run" })).toMatchObject({ kind: "play", clip: "Run_Hand_MFighter" });
    expect(locomotion.tickMoving({ ...tick("Run_Hand_MFighter"), gait: "run" })).toEqual({ kind: "keep" });
    expect(locomotion.inspection().run).toEqual({ status: "keep-current", key: "RunAnimName[0]", cause: "channel-sequence-already-playing" });
    expect(locomotion.inspection().lastPlayed.run).toEqual({ key: "RunAnimName[0]", clip: "Run_Hand_MFighter" });
  });

  it("keeps the current clip and names pawn-weapon-type-unread before the first CurWeaponType read, then lets the families drive the clips", () => {
    let read: WeaponAnimTypeRead | null = null;
    const locomotion = createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(servedFamiliesPackage), weaponType: () => read, runStart: () => npcRunsFromFirstTick });
    expect(locomotion.tickStationary(tick("Construction_Clip"))).toEqual({ kind: "keep" });
    expect(locomotion.tickMoving({ ...tick("Construction_Clip"), gait: "run" })).toEqual({ kind: "keep" });
    expect(locomotion.tickMoving({ ...tick("Construction_Clip"), gait: "walk" })).toEqual({ kind: "keep" });
    expect(locomotion.inspection()).toMatchObject({ run: { status: "gap", reason: "run-anim-weapon-type-unread" },
      walk: { status: "gap", reason: "walk-anim-weapon-type-unread" }, standingWait: { status: "gap", reason: "wait-anim-weapon-type-unread" } });
    expect(locomotion.inspection().namedGaps.map(gap => gap.name).slice(0, 2))
      .toEqual(["pawn-weapon-type-unread", "pawn-construction-clip-untraced"]);
    read = weaponType("WT_HAND");
    expect(locomotion.tickMoving({ ...tick("Construction_Clip"), gait: "run" })).toMatchObject({ kind: "play", clip: "Run_Hand_MFighter" });
    expect(locomotion.tickStationary(tick("Run_Hand_MFighter"))).toMatchObject({ kind: "play", clip: "Wait_Hand_MFighter" });
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).not.toContain("pawn-weapon-type-unread");
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).not.toContain("pawn-construction-clip-untraced");
  });

  it("keeps the current clip on an unresolved weapon type without naming it unread", () => {
    const unresolved = locomotionWith({ status: "unresolved", reason: "weapongrp-not-in-catalog" });
    expect(unresolved.tickStationary(tick("Run_1HS_MFighter"))).toEqual({ kind: "keep" });
    expect(unresolved.tickMoving({ ...tick("Wait_1HS_MFighter"), gait: "run" })).toEqual({ kind: "keep" });
    expect(unresolved.inspection().run).toEqual({ status: "gap", reason: "weapongrp-not-in-catalog" });
    expect(unresolved.inspection().namedGaps.map(gap => gap.name)).not.toContain("pawn-weapon-type-unread");
  });

  it("drops the construction clip gap once a non-locomotion clip takes channel 0, and not for an action clip tick alone", () => {
    const locomotion = locomotionWith();
    locomotion.tickKeepingActionClip({ deltaSeconds: stationaryTickSeconds, yawRadians: 0, moving: false, channel: tick("Atk01_Hand_MFighter").channel });
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).toContain("pawn-construction-clip-untraced");
    locomotion.noteNonLocomotionClipTookChannelZero();
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).not.toContain("pawn-construction-clip-untraced");
  });

  it("drops the construction clip gap on the first stationary tick that selects the WaitAnimName[w] channel 0 already holds", () => {
    const locomotion = locomotionWith();
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter", { deltaSeconds: 0 }))).toEqual({ kind: "keep" });
    expect(locomotion.inspection().standingWait).toEqual({ status: "play", key: "WaitAnimName[0]", clip: "Wait_Hand_MFighter" });
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).not.toContain("pawn-construction-clip-untraced");
  });

  it("drops the construction clip gap on a moving tick whose Run[w] channel 0 already holds", () => {
    const locomotion = locomotionWith();
    expect(locomotion.tickMoving({ ...tick("Run_Hand_MFighter"), gait: "run" })).toEqual({ kind: "keep" });
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).not.toContain("pawn-construction-clip-untraced");
  });

  it("plays at the source rate and names move-multiplier-unserved until a server sends moveMultiplier, then waits at it and SetAnimRates only on change", () => {
    const locomotion = locomotionWith();
    expect(locomotion.inspection().source).toContain("the name channel 0 already plays skips PlayAnim but still reaches that rate check");
    expect(locomotion.inspection().rates).toEqual({
      run: { status: "unserved", missingInputs: ["pawn-run-anim-rate-unserved", "move-multiplier-unserved"] },
      walk: { status: "unserved", missingInputs: ["pawn-walk-anim-rate-unserved", "move-multiplier-unserved"] },
      wait: { status: "unserved", missingInputs: ["move-multiplier-unserved"] },
      turn: { status: "unserved", missingInputs: ["move-multiplier-unserved"] },
      poseTransition: { status: "unserved", missingInputs: ["move-multiplier-unserved"] } });
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).toContain("move-multiplier-unserved");
    locomotion.setServedMoveMultiplier(1.25);
    expect(locomotion.tickStationary(tick("Run_Hand_MFighter"))).toEqual({ kind: "play", clip: "Wait_Hand_MFighter", pacing: { rate: 1.25, tweenSeconds: waitTweenSeconds } });
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter", { channel: { clip: "Wait_Hand_MFighter", rate: 1.25, completed: false, isLoadedClip: everyClipLoaded } })))
      .toEqual({ kind: "keep" });
    locomotion.setServedMoveMultiplier(1.1);
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter", { channel: { clip: "Wait_Hand_MFighter", rate: 1.25, completed: false, isLoadedClip: everyClipLoaded } })))
      .toEqual({ kind: "set-rate", rate: Math.fround(1.1) });
    expect(locomotion.tickMoving({ ...tick("Wait_Hand_MFighter"), gait: "run" }))
      .toEqual({ kind: "play", clip: "Run_Hand_MFighter", pacing: { rate: 1, tweenSeconds: turnRunAndWalkTweenSeconds } });
    expect(locomotion.inspection()).toMatchObject({ moveMultiplier: Math.fround(1.1), rates: { wait: { status: "served", rate: Math.fround(1.1) },
      run: { status: "unserved", missingInputs: ["pawn-run-anim-rate-unserved"] } } });
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).not.toContain("move-multiplier-unserved");
    for (const invalid of [0, -1, Number.NaN, "1.2"]) expect(() => locomotion.setServedMoveMultiplier(invalid)).toThrow(RangeError);
    locomotion.setServedMoveMultiplier(undefined);
    expect(locomotion.inspection().moveMultiplier).toBeNull();
  });

  it("plays Run[w] and Walk[w] at the served RunAnimRate[w] and WalkAnimRate[w] times moveMultiplier with tween 0.1, a served 0 read as 1", () => {
    const servedZero = locomotionWith(weaponType("WT_HAND"), servedFamiliesPackage, npcRunsFromFirstTick, servedMFighterAnimationRates);
    servedZero.setServedMoveMultiplier(1.25);
    expect(servedMFighterAnimationRates.arrays.RunAnimRate.values[0]).toBe(0);
    expect(servedZero.tickMoving({ ...tick("Wait_Hand_MFighter"), gait: "run" }))
      .toEqual({ kind: "play", clip: "Run_Hand_MFighter", pacing: { rate: 1.25, tweenSeconds: turnRunAndWalkTweenSeconds } });
    expect(servedZero.tickMoving({ ...tick("Run_Hand_MFighter"), gait: "walk" }))
      .toEqual({ kind: "play", clip: "Walk_Hand_MFighter", pacing: { rate: 1.25, tweenSeconds: turnRunAndWalkTweenSeconds } });
    const gapNames = servedZero.inspection().namedGaps.map(gap => gap.name);
    expect(gapNames).not.toContain("pawn-run-anim-rate-unserved");
    expect(gapNames).not.toContain("pawn-walk-anim-rate-unserved");
    const authored = locomotionWith(weaponType("WT_HAND"), servedFamiliesPackage, npcRunsFromFirstTick, syntheticSectionAnimationRates);
    authored.setServedMoveMultiplier(1.25);
    expect(authored.inspection().rates).toMatchObject({ run: { status: "served", rate: 2 * Math.fround(1.25) }, walk: { status: "served", rate: Math.fround(1.25) } });
  });

  it("keeps the run and walk rate gaps while the weapon type is unread or the served slot is unparsed", () => {
    const unread = locomotionWith(null, servedFamiliesPackage, npcRunsFromFirstTick, servedMFighterAnimationRates);
    unread.setServedMoveMultiplier(1);
    expect(unread.inspection().rates).toMatchObject({ run: { status: "unserved", missingInputs: ["pawn-run-anim-rate-unserved"] },
      walk: { status: "unserved", missingInputs: ["pawn-walk-anim-rate-unserved"] } });
    expect(unread.inspection().namedGaps.map(gap => gap.name)).toEqual(expect.arrayContaining(["pawn-run-anim-rate-unserved", "pawn-walk-anim-rate-unserved"]));
    const unparsedSlot: NativeAnimationRates = { ...syntheticSectionAnimationRates, arrays: { ...syntheticSectionAnimationRates.arrays,
      WalkAnimRate: syntheticSectionAnimationRates.arrays.Atk03AnimRate } };
    const unparsed = locomotionWith(weaponType("WT_1HS"), servedFamiliesPackage, npcRunsFromFirstTick, unparsedSlot);
    unparsed.setServedMoveMultiplier(1);
    expect(unparsedSlot.arrays.WalkAnimRate.values[1]).toBeNull();
    expect(unparsed.inspection().rates.walk).toEqual({ status: "unserved", missingInputs: ["pawn-walk-anim-rate-unserved"] });
  });

  it("retires the traced gaps and keeps the input gaps by name", () => {
    expect(locomotionWith().inspection().namedGaps.map(gap => gap.name)).toEqual(["pawn-construction-clip-untraced",
      "move-multiplier-unserved", "pawn-run-anim-rate-unserved",
      "pawn-walk-anim-rate-unserved", "pawn-movement-action-clip-gate-untraced", "pawn-run-rate-environment-speed-ratio-unported",
      "pawn-throw-run-clip-untraced", "pawn-wait-override-unported", "pawn-rider-animations-unported",
      "pawn-wait-abnormal-states-unported", "pawn-wait-fishing-unported", "pawn-wait-pose-unported", "pawn-swim-and-physics-0x12-paths-unported",
      "pawn-weapon-type-own-player-mode-unported", "fall-anim-name-unserved", "pawn-sit-stand-anim-rate-unserved",
      "pawn-wait-pose-weapon-variants-uncaptured",
      "pawn-die-abnormal-appendix-and-wyvern-unported", "local-player-stop-move-extras-unported", "pawn-nactionstop-skill-cast-unported",
      "adjust-pawn-location-far-move-unported", "pawn-moving-without-move-record", "pawn-same-anim-exceptions-unported",
      "pawn-same-anim-linked-mesh-other-items-uncaptured", "pawn-teleport-own-pawn-seamless-unported",
      "pawn-teleport-selected-actor-clear-unported", "pawn-teleport-tick-physics-order", "pawn-fall-rate-water-volume-unmodelled", "pawn-spawn-wait-type-unserved",
      "pawn-private-store-reader-limits", "pawn-play-animation-social-anim-name-one-unserved",
      "pawn-play-animation-unresolved-cases", "pawn-same-anim-linked-skeletal-mesh-unread"]);
    const chairPose = locomotionWith().inspection().namedGaps.find(gap => gap.name === "pawn-wait-pose-unported")?.detail;
    expect(chairPose).toContain("WaitType 4 (the chair) selects ChairWaitAnimName[w]");
    expect(chairPose).not.toContain("SitWaitAnimName");
  });

  it("cites the live combat stance capture, Wait_1HS_MFighter to AtkWait_1HS_MFighter and back, and narrows the action gate to what stays untraced", () => {
    const { combatStanceWait } = liveCaptures;
    const inspection = locomotionWith().inspection();
    for (const pin of [liveCaptureCitation(combatStanceWait), liveCaptureManifestPrefix, combatStanceWait.standingWait, combatStanceWait.combatStanceWait]) {
      expect(inspection.source).toContain(pin);
    }
    const gate = inspection.namedGaps.find(gap => gap.name === "pawn-movement-action-clip-gate-untraced")?.detail;
    for (const pin of [throwEndTa1ManifestPrefix, throwEndTa1ReportCitation("q1"), "ThrowAttackProcess state 6 clears the action",
      "APawn::PlayAnim 0x106a7c40 sets +0x70c from its last argument", "the update type that attack, skill and preview plays pass is not traced",
      "(a None bow name or an unresolved weapon type) still holds the gate until the next requested state",
      "a played sword, bow or throw clip ends the gate on its last frame", "the three ticks that run states 1, 4 and 6, the first being the update after the attack event",
      "a None sword name holds it through the first update only"]) expect(gate).toContain(pin);
    for (const retired of ["tick 8153", "tick 8154", "records neither", "What sets +0x70c"]) expect(gate).not.toContain(retired);
    const ownPlayerModeGap = inspection.namedGaps.find(gap => gap.name === "pawn-weapon-type-own-player-mode-unported")?.detail;
    for (const pin of ["User +0x94 = 1, inventory ids", "rea-deliveries/20261230-npc-locomotion-rw4 (manifest 29b39aa9", "q3.json eeaaceef", "read in code only"]) {
      expect(ownPlayerModeGap).toContain(pin);
    }
  });

  it("keeps the current clip for the FMagic package that serves no animation families and names the families gaps", () => {
    const locomotion = locomotionWith(weaponType("WT_HAND"), servedFMagicPackageWithoutFamilies);
    expect(locomotion.tickMoving({ ...tick("Wait_Hand_FMagic"), gait: "run" })).toEqual({ kind: "keep" });
    expect(locomotion.inspection().run).toEqual({ status: "gap",
      reason: "run-anim-families-unavailable:Native package interlude:assembly:character-9 has no animation-families.json." });
    expect(locomotion.tickStationary(tick("Wait_Hand_FMagic"))).toEqual({ kind: "keep" });
    expect(locomotion.inspection().standingWait).toMatchObject({ status: "gap", reason: expect.stringMatching(/^wait-anim-families-unavailable:/) });
    const familiesGaps = locomotion.inspection().namedGaps.slice(0, 4);
    expect(familiesGaps.map(gap => gap.name)).toEqual(["run-anim-families-unavailable", "walk-anim-families-unavailable",
      "wait-anim-families-unavailable", "turn-anim-families-unavailable"]);
    expect(familiesGaps[0]!.detail).toContain("Native package interlude:assembly:character-9 has no animation-families.json. The pawn package serves no");
    expect(locomotion.selectableRunClips("Run_Hand_FMagic")).toEqual(["Run_Hand_FMagic"]);
  });
});
