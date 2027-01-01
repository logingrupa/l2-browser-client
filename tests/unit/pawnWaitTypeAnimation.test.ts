import { describe, expect, it } from "vitest";
import { idleMeleeAttackAction } from "../../src/animation/meleeAttackAction";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { createPawnLocomotionAnimation, playWaitingRate, type PawnLocomotionAnimation, type PawnMovementTick } from "../../src/animation/pawnLocomotionAnimation";
import type { PawnSameAnimChannel } from "../../src/animation/pawnSameAnimCheck";
import { ordinaryGroundWaitTweenSeconds, pawnStateChangeTweenSeconds, playWaitingTweenSeconds } from "../../src/animation/pawnMovementAnimationRates";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import { npcRunsFromFirstTick, pawnRunStartOfWalkAnimFrame, type PawnRunStart } from "../../src/scene/world/movement/core/pawnRunStart";
import type { PawnWaitType } from "../../src/world/worldTypes";
import { pawnRules } from "../fixtures/movement/pawnWorldFixtures";
import { waitPoseRw2, waitPoseRw2Citation, type WaitPoseRw2Play } from "../fixtures/waitPoseRw2Fixture";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterHandWaitPoseReferences,
  servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";

const locomotionReferences = [...servedMFighterRunAndWaitReferences, ...servedMFighterHandCombatWaitWalkAndTurnReferences];
const servedWaitPosePackage = packageWithAnimationFamilies(animationFamiliesDocument([...locomotionReferences, ...servedMFighterHandWaitPoseReferences]));
const packageWithoutWaitPoseFamily = (key: string) => packageWithAnimationFamilies(animationFamiliesDocument([...locomotionReferences,
  ...servedMFighterHandWaitPoseReferences.filter(reference => reference.key !== key)]));
const rangeGolemSitDeathReferences = [
  { key: "SitDeathAnimName[0]", line: 1, reference: "deathother", selectionPath: "base-class-direct-getter", status: "exact", matchingExportedClips: [{ name: "deathother" }] },
  { key: "SitDeathWaitAnimName[0]", line: 2, reference: "deathotherwait", selectionPath: "base-class-direct-getter", status: "exact",
    matchingExportedClips: [{ name: "deathotherwait" }] },
];
const servedSitDeathPackage = packageWithAnimationFamilies(animationFamiliesDocument([...locomotionReferences, ...servedMFighterHandWaitPoseReferences,
  ...rangeGolemSitDeathReferences]));
const rw3SitDeathCitation = "rea-deliveries/20261229-sit-death-rw3 q1.json f388d0c2 RW3-1 range_golem getter matrix";
const everyClipLoaded = () => true;
const sourceRate = 1;
const yawOverOneUnitPerMillisecond = 2 * .1 * 1000 * Math.PI / 32768;

function locomotionWith(pawnPackage: AssetPackage = servedWaitPosePackage, runStart: PawnRunStart = npcRunsFromFirstTick): PawnLocomotionAnimation {
  return createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(pawnPackage), weaponType: () => ({ status: "resolved", weaponType: 0 }),
    runStart: () => runStart });
}

function tick(clip: string, completed = false, overrides: Partial<PawnMovementTick> = {}): PawnMovementTick {
  return { deltaSeconds: .1, yawRadians: 0, channel: { clip, rate: 1, completed, isLoadedClip: everyClipLoaded }, ...overrides };
}

const deathWaitPastFrameZero: PawnSameAnimChannel = { clip: "DeathWait_MFighter", position: .08, channelRate: 15, frameCount: 2, animating: true };
const deathWaitTweenStartPositionRw16 = -.4919;

const transition = (play: WaitPoseRw2Play, rate = sourceRate) =>
  ({ kind: "play-once", clip: play.clip, pacing: { rate, tweenSeconds: pawnStateChangeTweenSeconds }, updateType: play.updateType });
const playWaiting = (play: WaitPoseRw2Play) => ({ kind: "play-waiting", clip: play.clip, pacing: { rate: play.rate, tweenSeconds: playWaitingTweenSeconds },
  rateOfMovementUpdate: null });
const gapNames = (locomotion: PawnLocomotionAnimation) => locomotion.inspection().namedGaps.map(gap => gap.name);

function settleAfterTransition(locomotion: PawnLocomotionAnimation, played: WaitPoseRw2Play, waited: WaitPoseRw2Play): void {
  expect(locomotion.tickStationary(tick(played.clip))).toEqual({ kind: "keep" });
  expect(locomotion.tickStationary(tick(played.clip, true))).toEqual(playWaiting(waited));
  expect(locomotion.inspection().waitPose.updateMovementAnimType).toBe(0);
  expect(locomotion.tickStationary(tick(waited.clip))).toEqual({ kind: "keep" });
}

describe(`OnChangeWaitType, OnDie and OnRevive transitions (${waitPoseRw2Citation})`, () => {
  it("sits from WaitType 1 on Sit[w] once with the gate set, then PlayWaiting loops SitWait[w] at AnimEnd", () => {
    const locomotion = locomotionWith();
    locomotion.changeWaitType("sit");
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter"))).toEqual(transition(waitPoseRw2.sit));
    expect(locomotion.inspection().waitPose).toMatchObject({ waitType: 0, dead: false, updateMovementAnimType: 1, lastTrigger: "sit" });
    settleAfterTransition(locomotion, waitPoseRw2.sit, waitPoseRw2.sitWait);
    expect(locomotion.inspection().lastPlayed).toMatchObject({ waitTypeTransition: { key: "SitAnimName[0]", clip: "Sit_MFighter" },
      playWaiting: { key: "SitWaitAnimName[0]", clip: "SitWait_MFighter" } });
    expect(gapNames(locomotion)).toContain("pawn-sit-stand-anim-rate-unserved");
  });

  it("stands from WaitType 0 on Stand[w], then waits on Wait[w]", () => {
    const locomotion = locomotionWith();
    locomotion.changeWaitType("sit");
    locomotion.tickStationary(tick("Wait_Hand_MFighter"));
    locomotion.changeWaitType("stand");
    expect(locomotion.tickStationary(tick("Sit_MFighter"))).toEqual(transition(waitPoseRw2.stand));
    expect(locomotion.inspection().waitPose.waitType).toBe(1);
    settleAfterTransition(locomotion, waitPoseRw2.stand, waitPoseRw2.standWait);
  });

  it("dies from any WaitType at rate 1.0 on every die, clears the combat stance, and settles on DeathWait[w]", () => {
    const locomotion = locomotionWith();
    locomotion.setServedMoveMultiplier(1.5);
    locomotion.setCombatStance(true);
    locomotion.die();
    expect(locomotion.inspection()).toMatchObject({ combatStance: false, waitPose: { dead: true, waitType: 1 } });
    expect(locomotion.isDead()).toBe(true);
    expect(locomotion.tickStationary(tick("AtkWait_Hand_MFighter"))).toEqual(transition(waitPoseRw2.die, waitPoseRw2.die.rate));
    expect(locomotion.tickStationary(tick("Death_MFighter", true))).toEqual({ ...playWaiting(waitPoseRw2.deathWait), rateOfMovementUpdate: Math.fround(1.5) });
    locomotion.die();
    expect(locomotion.tickStationary(tick("DeathWait_MFighter"))).toEqual(transition(waitPoseRw2.die, waitPoseRw2.die.rate));
    expect(locomotion.inspection().waitPose).toMatchObject({ dead: true, updateMovementAnimType: 1, lastTrigger: "die" });
  });

  it("revives from any WaitType on DeathStand[w] at +0x6b4, then waits on Wait[w] at WaitType 1", () => {
    const locomotion = locomotionWith();
    locomotion.die();
    locomotion.tickStationary(tick("Wait_Hand_MFighter"));
    locomotion.revive();
    expect(locomotion.isDead()).toBe(false);
    expect(locomotion.tickStationary(tick("Death_MFighter"))).toEqual(transition(waitPoseRw2.revive));
    settleAfterTransition(locomotion, waitPoseRw2.revive, waitPoseRw2.reviveWait);
    locomotion.setServedMoveMultiplier(1.5);
    locomotion.revive();
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter"))).toEqual(transition(waitPoseRw2.revive, Math.fround(1.5)));
  });

  it("fakes death from WaitType 1 on GetDeathAnimName at +0x6b4, then waits on DeathWait[w] at WaitType 2", () => {
    const locomotion = locomotionWith();
    locomotion.changeWaitType("fake-death");
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter"))).toEqual(transition(waitPoseRw2.fakeDeath));
    expect(locomotion.inspection().waitPose).toMatchObject({ waitType: 2, dead: false });
    settleAfterTransition(locomotion, waitPoseRw2.fakeDeath, waitPoseRw2.fakeDeathWait);
  });

  it("ends a fake death from WaitType 2 on DeathStand[w], then waits on Wait[w] at WaitType 1", () => {
    const locomotion = locomotionWith();
    locomotion.changeWaitType("fake-death");
    locomotion.tickStationary(tick("Wait_Hand_MFighter"));
    locomotion.changeWaitType("fake-death-end");
    expect(locomotion.tickStationary(tick("Death_MFighter"))).toEqual(transition(waitPoseRw2.fakeDeathEnd));
    expect(locomotion.inspection().waitPose.waitType).toBe(1);
    settleAfterTransition(locomotion, waitPoseRw2.fakeDeathEnd, waitPoseRw2.fakeDeathEndWait);
  });

  it("plays type 3 from WaitType 1 and from WaitType 0, since no WaitType guard covers it", () => {
    const standing = locomotionWith();
    standing.changeWaitType("fake-death-end");
    expect(standing.tickStationary(tick("Wait_Hand_MFighter"))).toEqual(transition(waitPoseRw2.fakeDeathEnd));
    const sitting = locomotionWith();
    sitting.changeWaitType("sit");
    sitting.tickStationary(tick("Wait_Hand_MFighter"));
    sitting.changeWaitType("fake-death-end");
    expect(sitting.tickStationary(tick("Sit_MFighter"))).toEqual(transition(waitPoseRw2.fakeDeathEnd));
    expect(sitting.inspection().waitPose.waitType).toBe(1);
  });

  it("ignores a type equal to WaitType and a stand at WaitType 2", () => {
    const locomotion = locomotionWith();
    locomotion.changeWaitType("stand");
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter"))).toEqual({ kind: "keep" });
    locomotion.changeWaitType("sit");
    locomotion.tickStationary(tick("Wait_Hand_MFighter"));
    locomotion.tickStationary(tick("Sit_MFighter", true));
    locomotion.changeWaitType("sit");
    expect(locomotion.tickStationary(tick("SitWait_MFighter"))).toEqual({ kind: "keep" });
    const faking = locomotionWith();
    faking.changeWaitType("fake-death");
    faking.tickStationary(tick("Wait_Hand_MFighter"));
    faking.tickStationary(tick("Death_MFighter", true));
    faking.changeWaitType("stand");
    faking.changeWaitType("fake-death");
    expect(faking.tickStationary(tick("DeathWait_MFighter"))).toEqual({ kind: "keep" });
    expect(faking.inspection().waitPose).toMatchObject({ waitType: 2, lastTrigger: "fake-death" });
  });

  it("sets WaitType 0 or 2 back to 1 on an accepted move with no Stand clip: Wait[w] at tween 0.2, then Walk[w] at 0.1", () => {
    for (const pose of ["sit", "fake-death"] as const) {
      const locomotion = locomotionWith(servedWaitPosePackage, pawnRunStartOfWalkAnimFrame(12, pawnRules));
      locomotion.changeWaitType(pose);
      locomotion.tickStationary(tick("Wait_Hand_MFighter"));
      const transitionClip = pose === "sit" ? waitPoseRw2.sit.clip : waitPoseRw2.fakeDeath.clip;
      const posedWait = locomotion.tickStationary(tick(transitionClip, true));
      if (posedWait.kind !== "play-waiting") throw new Error(`no PlayWaiting after ${pose}`);
      locomotion.acceptMove();
      expect(locomotion.inspection().waitPose.waitType).toBe(1);
      expect(locomotion.tickStationary(tick(posedWait.clip))).toEqual({ kind: "play", clip: waitPoseRw2.moveFromSittingWait.clip,
        pacing: { rate: sourceRate, tweenSeconds: ordinaryGroundWaitTweenSeconds } });
      expect(locomotion.tickMoving({ ...tick(waitPoseRw2.moveFromSittingWait.clip), gait: "run" })).toEqual({ kind: "play",
        clip: waitPoseRw2.moveFromSittingWalk.clip, pacing: { rate: sourceRate, tweenSeconds: pawnStateChangeTweenSeconds } });
    }
  });
});

describe("the bUpdateMovementAnim gate and the named wait pose gaps", () => {
  it("clears the gate when an attack takes channel 0 after a sit, so the attack's end waits on SitWait[w]", () => {
    const locomotion = locomotionWith();
    locomotion.changeWaitType("sit");
    locomotion.tickStationary(tick("Wait_Hand_MFighter"));
    locomotion.noteNonLocomotionClipTookChannelZero();
    expect(locomotion.inspection().waitPose.updateMovementAnimType).toBe(0);
    expect(locomotion.tickStationary(tick("Atk01_Hand_MFighter", true))).toEqual(playWaiting(waitPoseRw2.sitWait));
  });

  it("RW16-4 keeps the gate, its type and the Sit clip on a None death name, writes bDead and names the family, so DeathWait[w] waits for AnimEnd (APawn::PlayAnim jne 0x106a7d82)", () => {
    const locomotion = locomotionWith(packageWithoutWaitPoseFamily("DeathAnimName[0]"));
    locomotion.changeWaitType("sit");
    locomotion.tickStationary(tick("Wait_Hand_MFighter"));
    locomotion.die();
    expect(locomotion.tickStationary(tick("Sit_MFighter"))).toEqual({ kind: "keep" });
    expect(locomotion.inspection().waitPose).toMatchObject({ dead: true, waitType: 0, updateMovementAnimType: 1 });
    expect(locomotion.inspection().waitTypeTransition).toEqual({ status: "keep-current", key: "DeathAnimName[0]", cause: "none-name" });
    expect(locomotion.inspection().namedGaps.find(gap => gap.name === "wait-anim-clip-unresolved:DeathAnimName")?.detail)
      .toMatch(/^DeathAnimName\[0\] has no served clip\. It reads as a None name/);
    expect(locomotion.tickStationary(tick("Sit_MFighter", true))).toMatchObject({ kind: "play-waiting", clip: "DeathWait_MFighter" });
    expect(locomotion.inspection().waitPose.updateMovementAnimType).toBe(0);
  });

  it("clears the gate on a failed play of a clip the mesh does not list, so the same tick selects the current wait", () => {
    const locomotion = locomotionWith();
    locomotion.changeWaitType("sit");
    locomotion.tickStationary(tick("Wait_Hand_MFighter"));
    locomotion.die();
    const sitClipOnly = (clip: string) => clip !== "Death_MFighter";
    expect(locomotion.tickStationary({ ...tick("Sit_MFighter"), channel: { ...tick("Sit_MFighter").channel, isLoadedClip: sitClipOnly } }))
      .toMatchObject({ kind: "play", clip: "DeathWait_MFighter", pacing: { tweenSeconds: ordinaryGroundWaitTweenSeconds } });
    expect(locomotion.inspection().waitPose).toMatchObject({ dead: true, waitType: 0, updateMovementAnimType: 0 });
    expect(locomotion.inspection().namedGaps.find(gap => gap.name === "wait-anim-clip-unresolved:DeathAnimName")?.detail)
      .toMatch(/^wait-anim-clip-unlisted:Death_MFighter\. The DeathAnimName play failed/);
  });

  it("names an absent DeathStand family and an unlisted clip, keeps the revive, and retires the gap once the family plays", () => {
    const withoutRebirth = locomotionWith(packageWithoutWaitPoseFamily("DeathStandAnimName[0]"));
    withoutRebirth.die();
    withoutRebirth.tickStationary(tick("Wait_Hand_MFighter"));
    withoutRebirth.tickStationary(tick("Death_MFighter", true));
    withoutRebirth.revive();
    expect(withoutRebirth.tickStationary(tick("DeathWait_MFighter"))).toMatchObject({ kind: "play", clip: "Wait_Hand_MFighter" });
    expect(withoutRebirth.isDead()).toBe(false);
    expect(gapNames(withoutRebirth)).toContain("wait-anim-clip-unresolved:DeathStandAnimName");
    const unlisted = locomotionWith();
    unlisted.revive();
    expect(unlisted.tickStationary(tick("Wait_Hand_MFighter", false, { channel: { clip: "Wait_Hand_MFighter", rate: 1, completed: false,
      isLoadedClip: clip => clip !== "Rebirth_MFighter" } }))).toEqual({ kind: "keep" });
    const unlistedGap = unlisted.inspection().namedGaps.find(gap => gap.name === "wait-anim-clip-unresolved:DeathStandAnimName");
    expect(unlistedGap?.detail).toMatch(/^wait-anim-clip-unlisted:Rebirth_MFighter\. /);
    unlisted.revive();
    expect(unlisted.tickStationary(tick("Wait_Hand_MFighter"))).toEqual(transition(waitPoseRw2.revive));
    expect(gapNames(unlisted)).not.toContain("wait-anim-clip-unresolved:DeathStandAnimName");
  });

  it("tweens transitions by float 0x1089df54 and PlayWaiting by the LineagePawn.AnimateStanding literals, both with their sources", () => {
    const inspection = locomotionWith().inspection();
    expect(pawnStateChangeTweenSeconds).toBe(Math.fround(waitPoseRw2.sit.tweenSeconds));
    expect(playWaitingTweenSeconds).toBe(Math.fround(waitPoseRw2.sitWait.tweenSeconds));
    expect(playWaitingRate).toEqual({ status: "served", rate: waitPoseRw2.sitWait.rate });
    expect(inspection.source).toContain("tween float 0.1 at 0x1089df54 (fld 0x1049bc2a)");
    expect(inspection.source).toContain("LineagePawn.AnimateStanding: LoopIfNeeded(GetCurWaitAnimName(), 1.0, 0.2), literals in LineageWarrior.u with "
      + "the 0.2 at AnimateStanding payload offset 60");
    expect(gapNames(locomotionWith())).not.toContain("pawn-play-waiting-rate-scale-unresolved");
  });

  it("dies sitting on Death[w], waits on DeathWait[w] with WaitType 0 kept, and revives on Rebirth back to SitWait[w], as bDead is read first", () => {
    const locomotion = locomotionWith();
    locomotion.changeWaitType("sit");
    locomotion.tickStationary(tick("Wait_Hand_MFighter"));
    locomotion.die();
    expect(locomotion.tickStationary(tick("Sit_MFighter"))).toEqual(transition(waitPoseRw2.die, waitPoseRw2.die.rate));
    expect(locomotion.tickStationary(tick("Death_MFighter", true))).toEqual(playWaiting(waitPoseRw2.deathWait));
    expect(locomotion.inspection().waitPose).toMatchObject({ waitType: 0, dead: true });
    locomotion.revive();
    expect(locomotion.tickStationary(tick("DeathWait_MFighter"))).toEqual(transition(waitPoseRw2.revive));
    expect(locomotion.tickStationary(tick(waitPoseRw2.revive.clip, true))).toEqual(playWaiting(waitPoseRw2.sitWait));
    expect(locomotion.inspection().source).toContain("GetCurWaitAnimName 0x10617200 checks bDead first");
    expect(locomotion.inspection().source).toContain("only range_golem (LineageMonster.int) serves, and Death[w] and DeathWait[w] otherwise");
    expect(gapNames(locomotion)).not.toContain("pawn-sit-death-anim-npc-unported");
    expect(gapNames(locomotion)).not.toContain("pawn-death-while-sitting-untraced");
  });

  it(`dies sitting on SitDeathAnimName[w], then waits on SitDeathWaitAnimName[w] with WaitType 0, as range_golem does (${rw3SitDeathCitation})`, () => {
    const locomotion = locomotionWith(servedSitDeathPackage);
    locomotion.changeWaitType("sit");
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter"))).toEqual(transition(waitPoseRw2.sit));
    settleAfterTransition(locomotion, waitPoseRw2.sit, waitPoseRw2.sitWait);
    locomotion.die();
    expect(locomotion.tickStationary(tick("SitWait_MFighter"))).toEqual(transition({ ...waitPoseRw2.die, clip: "deathother" }, waitPoseRw2.die.rate));
    expect(locomotion.tickStationary(tick("deathother", true))).toEqual(playWaiting({ ...waitPoseRw2.deathWait, clip: "deathotherwait" }));
    expect(locomotion.inspection().waitPose).toMatchObject({ waitType: 0, dead: true });
    expect(locomotion.inspection().lastPlayed).toMatchObject({ waitTypeTransition: { key: "SitDeathAnimName[0]", clip: "deathother" },
      playWaiting: { key: "SitDeathWaitAnimName[0]", clip: "deathotherwait" } });
    locomotion.revive();
    expect(locomotion.tickStationary(tick("deathotherwait"))).toEqual(transition(waitPoseRw2.revive));
    expect(locomotion.tickStationary(tick(waitPoseRw2.revive.clip, true))).toEqual(playWaiting(waitPoseRw2.sitWait));
  });

  it(`dies standing on DeathAnimName[w] and DeathWaitAnimName[w] even when the pawn serves the sit death rows (${rw3SitDeathCitation})`, () => {
    const locomotion = locomotionWith(servedSitDeathPackage);
    locomotion.die();
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter"))).toEqual(transition(waitPoseRw2.die, waitPoseRw2.die.rate));
    expect(locomotion.tickStationary(tick("Death_MFighter", true))).toEqual(playWaiting(waitPoseRw2.deathWait));
    expect(locomotion.inspection().waitPose).toMatchObject({ waitType: 1, dead: true });
  });

  it("feigns death from sitting on SitDeathAnimName[w], read by GetDeathAnimName before OnChangeWaitType sets WaitType 2, then waits on DeathWait[w]", () => {
    const locomotion = locomotionWith(servedSitDeathPackage);
    locomotion.changeWaitType("sit");
    expect(locomotion.tickStationary(tick("Wait_Hand_MFighter"))).toEqual(transition(waitPoseRw2.sit));
    settleAfterTransition(locomotion, waitPoseRw2.sit, waitPoseRw2.sitWait);
    locomotion.changeWaitType("fake-death");
    expect(locomotion.tickStationary(tick("SitWait_MFighter"))).toEqual(transition({ ...waitPoseRw2.fakeDeath, clip: "deathother" }));
    expect(locomotion.tickStationary(tick("deathother", true))).toEqual(playWaiting(waitPoseRw2.fakeDeathWait));
    expect(locomotion.inspection().waitPose).toMatchObject({ waitType: 2, dead: false });
  });

  it("answers the same wait type check of OnChangeWaitType 0x1049bbc0, which runs before StopMove and NActionStop", () => {
    const locomotion = locomotionWith();
    const changes: readonly PawnWaitType[] = ["stand", "sit", "sit", "fake-death", "fake-death", "stand", "fake-death-end", "fake-death-end"];
    expect(changes.map(change => { const accepted = locomotion.acceptsWaitTypeChange(change); locomotion.changeWaitType(change); return accepted; }))
      .toEqual([false, true, false, true, false, true, true, true]);
    expect(locomotion.inspection().waitPose).toMatchObject({ waitType: 1, lastTrigger: "fake-death-end" });
    expect(gapNames(locomotion)).toEqual(expect.arrayContaining(["pawn-die-abnormal-appendix-and-wyvern-unported",
      "local-player-stop-move-extras-unported", "pawn-nactionstop-skill-cast-unported", "adjust-pawn-location-far-move-unported"]));
    expect(gapNames(locomotion)).not.toContain("wait-type-handler-side-calls-untraced");
    const nActionStopSkillCast = locomotion.inspection().namedGaps.find(gap => gap.name === "pawn-nactionstop-skill-cast-unported")?.detail;
    expect(nActionStopSkillCast).toContain("The port ends the local player's skill cast there (native-action-stop");
    expect(nActionStopSkillCast).toContain("jumps to MagicStop 0x10512160");
    expect(nActionStopSkillCast).toContain("the EffectActor list is destroyed, which cuts the voices it owns");
    expect(nActionStopSkillCast).not.toContain("RW-6.1 to RW-6.9");
    expect(nActionStopSkillCast).not.toContain("keeps its stages, sounds and effects");
    expect(nActionStopSkillCast).not.toContain("waiting equip change");
    const stopMoveExtras = locomotion.inspection().namedGaps.find(gap => gap.name === "local-player-stop-move-extras-unported")?.detail;
    expect(stopMoveExtras).toContain("for the local player, one report-position with no cadence report after it");
    expect(stopMoveExtras).toContain("sends it on the first advance with resident collision, so a StopMove while the cells load sends it late, and after a failed load never");
    expect(stopMoveExtras).toContain("sit, stand, die and teleport (callers 0x1049bc32, 0x10490be3 and 0x1049b84f, 78 NPC teleport rows in events.json)");
    expect(stopMoveExtras).not.toContain("online, sends packet 0x48");
    ["DeleteLandMark(0)", "FinishRotating 0x4b", "StopMove does not clear bTurning", "bIsWalking", "ftol 0x107a6660", "q9.json cb42b4bc",
      "runs StopMove before FarMoveActor"].forEach(fact => expect(stopMoveExtras).toContain(fact));
  });

  it("turns a sitting player on Turn[w], and a dead or fake dead player turns on the first check past frame 0 and holds from the second", () => {
    const sitting = locomotionWith();
    sitting.changeWaitType("sit");
    sitting.tickStationary(tick("Wait_Hand_MFighter"));
    sitting.tickStationary(tick("Sit_MFighter", true));
    expect(sitting.tickStationary(tick("SitWait_MFighter", false, { yawRadians: yawOverOneUnitPerMillisecond })))
      .toMatchObject({ kind: "play", clip: "Walk_Hand_MFighter" });
    expect(sitting.inspection().waitPose.waitType).toBe(0);
    for (const lyingDown of [(pawn: PawnLocomotionAnimation) => pawn.die(), (pawn: PawnLocomotionAnimation) => pawn.changeWaitType("fake-death")]) {
      const lyingDownOnDeathWait = () => {
        const lying = locomotionWith();
        lyingDown(lying);
        lying.tickStationary(tick("Wait_Hand_MFighter"));
        expect(lying.tickStationary(tick("Death_MFighter", true))).toEqual(playWaiting(waitPoseRw2.deathWait));
        expect(lying.checkSameAnim({ ...deathWaitPastFrameZero, position: deathWaitTweenStartPositionRw16 }, idleMeleeAttackAction)).toEqual({ kind: "none" });
        expect(lying.checkSameAnim(deathWaitPastFrameZero, idleMeleeAttackAction)).toEqual({ kind: "none" });
        expect(lying.inspection().sameAnim).toEqual({ samePoseStat: 1, sameAnim: false });
        return lying;
      };
      const turning = lyingDownOnDeathWait();
      expect(turning.tickStationary(tick("DeathWait_MFighter", false, { yawRadians: yawOverOneUnitPerMillisecond })))
        .toMatchObject({ kind: "play", clip: "Walk_Hand_MFighter" });
      const held = lyingDownOnDeathWait();
      expect(held.tickStationary(tick("DeathWait_MFighter"))).toEqual({ kind: "keep" });
      expect(held.checkSameAnim(deathWaitPastFrameZero, idleMeleeAttackAction)).toEqual({ kind: "freeze", position: 1 });
      expect(held.tickStationary(tick("DeathWait_MFighter", false, { yawRadians: yawOverOneUnitPerMillisecond }))).toEqual({ kind: "keep" });
      expect(held.tickMoving({ ...tick("DeathWait_MFighter"), gait: "run" })).toEqual({ kind: "keep" });
      expect(held.inspection()).toMatchObject({ lastPlayed: { turn: null, run: null }, elapsedMoveSeconds: 0, sameAnim: { samePoseStat: 2, sameAnim: true } });
    }
    const revived = locomotionWith();
    revived.die();
    revived.tickStationary(tick("Wait_Hand_MFighter"));
    revived.tickStationary(tick("Death_MFighter", true));
    revived.revive();
    expect(revived.checkSameAnim(deathWaitPastFrameZero, idleMeleeAttackAction)).toEqual({ kind: "none" });
    expect(revived.tickMoving({ ...tick("DeathWait_MFighter"), gait: "run" })).toEqual(transition(waitPoseRw2.revive));
    expect(gapNames(revived)).toEqual(expect.arrayContaining(["pawn-same-anim-exceptions-unported", "pawn-same-anim-linked-mesh-other-items-uncaptured",
      "pawn-teleport-own-pawn-seamless-unported", "pawn-teleport-selected-actor-clear-unported",
      "pawn-teleport-tick-physics-order", "pawn-fall-rate-water-volume-unmodelled", "pawn-moving-without-move-record", "pawn-spawn-wait-type-unserved"]));
    expect(gapNames(revived)).not.toContain("pawn-turn-while-sitting-or-dead-untraced");
    expect(gapNames(revived)).not.toContain("pawn-move-while-dead-untraced");
  });

  it("keeps the current clip and the gate clear while the weapon type is unread", () => {
    const unread = createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(servedWaitPosePackage), weaponType: () => null,
      runStart: () => npcRunsFromFirstTick });
    unread.changeWaitType("sit");
    expect(unread.tickStationary(tick("Wait_Hand_MFighter"))).toEqual({ kind: "keep" });
    expect(unread.inspection().waitPose).toMatchObject({ waitType: 0, updateMovementAnimType: 0 });
    expect(unread.inspection().namedGaps.find(gap => gap.name === "wait-anim-clip-unresolved:SitAnimName")?.detail)
      .toMatch(/^wait-anim-weapon-type-unread\. /);
  });
});
