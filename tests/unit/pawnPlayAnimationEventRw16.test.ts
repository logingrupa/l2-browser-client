import { describe, expect, it } from "vitest";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { createPawnLocomotionAnimation, type PawnChannelRequest, type PawnChannelZero, type PawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { exPlayAnimationTweenSeconds } from "../../src/animation/pawnPlayAnimationEvent";
import { pawnStateChangeTweenSeconds } from "../../src/animation/pawnMovementAnimationRates";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterRunAndWaitReferences,
  servedMFighterWeaponTypes,
} from "./support/nativeAnimationFamiliesFixture";
import { pinnedWaitMovementRw13FixtureText } from "./support/waitMovementRw13Fixture";
import { pinnedWaitMovementRw16FixtureText } from "./support/waitMovementRw16Fixture";

interface PawnStateRw16 { readonly clip: string; readonly gate70c: number; readonly type710: number; readonly waitType435: number; readonly action62c: number;
  readonly frame: number; readonly loop30: number }
interface EventRowRw16 { readonly before?: PawnStateRw16; readonly after?: PawnStateRw16; readonly onPlayAnimation16?: { readonly kind: number; readonly name: string } }
interface PlayAnimationCaseRw16 { readonly before: PawnStateRw16; readonly after: PawnStateRw16; readonly kind: number; readonly name: string }
interface TickRow { readonly [column: string]: unknown }

const servedFamiliesPackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
  ...servedMFighterHandCombatWaitWalkAndTurnReferences]));
const everyClipLoaded = () => true;
const rw16Events = JSON.parse(pinnedWaitMovementRw16FixtureText("events.json")) as Record<string, readonly EventRowRw16[]>;

function playAnimationCaseRw16(caseName: string): PlayAnimationCaseRw16 {
  const rows = rw16Events[caseName]!;
  const before = rows.find(row => row.before !== undefined)!.before!, after = rows.find(row => row.after !== undefined)!.after!;
  const call = rows.find(row => row.onPlayAnimation16 !== undefined)!.onPlayAnimation16!;
  return { before, after, kind: call.kind, name: call.name };
}

function tickRowsOf(text: string, columnsOfHeader: (header: unknown) => readonly string[], caseNames: readonly string[]): readonly TickRow[] {
  const [header, ...lines] = text.split("\n").filter(line => line.trim() !== "");
  const columns = columnsOfHeader(JSON.parse(header!));
  return lines.map(line => JSON.parse(line) as unknown[]).filter(values => caseNames.includes(values[0] as string))
    .map(values => Object.fromEntries(columns.map((column, index) => [column, values[index]])));
}

const rw16Ticks = (caseName: string) => tickRowsOf(pinnedWaitMovementRw16FixtureText("ticks.jsonl"), header => header as string[], [caseName]);

function locomotionBeforeModelLoad(weaponType: number): PawnLocomotionAnimation {
  return createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(servedFamiliesPackage),
    weaponType: () => ({ status: "resolved", weaponType }), runStart: () => npcRunsFromFirstTick });
}

function locomotionWithWeaponType(weaponType: number): PawnLocomotionAnimation {
  const locomotion = locomotionBeforeModelLoad(weaponType);
  locomotion.setModelLoaded(true);
  return locomotion;
}

function channelOf(clip: string, completed = false, isLoadedClip: (clip: string) => boolean = everyClipLoaded): PawnChannelZero {
  return { clip, rate: 1, completed, isLoadedClip };
}

const gateOf = (locomotion: PawnLocomotionAnimation) => locomotion.inspection().waitPose.updateMovementAnimType;

function exPlayAnimationRequest(locomotion: PawnLocomotionAnimation, clip: string) {
  const rate = locomotion.inspection().rates.poseTransition;
  return { kind: "play-once", clip, pacing: { rate: rate.status === "served" ? rate.rate : 1, tweenSeconds: exPlayAnimationTweenSeconds }, updateType: 2 };
}

describe("ExPlayAnimation on a standing pawn, replaying rea-deliveries/20261231-wait-movement-rw16 (manifest 1f836275) RW16-4 q4.json de0d3bf2", () => {
  it("RW16-4 kind 0 plays the named clip once at +0x6b4 with tween 0.3 and update type 2, keeps WaitType, and holds clip and gate for every kind 0 tick", () => {
    const kindZero = playAnimationCaseRw16("ExPlayAnimation kind 0");
    expect([kindZero.kind, kindZero.before.gate70c, kindZero.before.type710, kindZero.after.loop30]).toEqual([0, 0, 0, 0]);
    const locomotion = locomotionWithWeaponType(servedMFighterWeaponTypes.WT_1HS);
    expect(locomotion.tickStationary({ deltaSeconds: 0, yawRadians: 0, channel: channelOf(kindZero.before.clip) })).toEqual({ kind: "keep" });
    locomotion.playAnimation(kindZero.kind, kindZero.name);
    expect(exPlayAnimationTweenSeconds).toBe(Math.fround(0.30000001192092896));
    expect(locomotion.takePendingPlayAnimations(channelOf(kindZero.before.clip))).toEqual([exPlayAnimationRequest(locomotion, kindZero.after.clip)]);
    expect(locomotion.inspection().waitPose).toMatchObject({ updateMovementAnimType: kindZero.after.type710, waitType: kindZero.after.waitType435 });
    expect(locomotion.inspection().playAnimation.lastEvent).toEqual({ kind: 0, clip: kindZero.after.clip, outcome: "played" });
    const ticks = rw16Ticks("ExPlayAnimation kind 0");
    expect(ticks).toHaveLength(358);
    for (const row of ticks) {
      expect(locomotion.tickStationary({ deltaSeconds: .004, yawRadians: 0, channel: channelOf(row.clip as string) })).toEqual({ kind: "keep" });
      expect([row.clip, gateOf(locomotion), locomotion.inspection().waitPose.waitType]).toEqual([kindZero.after.clip, row.updateType710, row.waitType435]);
      expect(row.gate70c).toBe(1);
    }
  });

  it("RW16-4 kind 1 on MFighter keeps clip, gate and type while PcSocialAnimName[1] is not served, and names the store row gap; kind 2 does nothing", () => {
    const kindZero = playAnimationCaseRw16("ExPlayAnimation kind 0");
    const locomotion = locomotionWithWeaponType(servedMFighterWeaponTypes.WT_1HS);
    locomotion.playAnimation(kindZero.kind, kindZero.name);
    locomotion.takePendingPlayAnimations(channelOf(kindZero.before.clip));
    for (const [caseName, outcome] of [["ExPlayAnimation kind 1", "social-anim-name-one-unserved"], ["ExPlayAnimation kind 2", "kind-ignored"]] as const) {
      const played = playAnimationCaseRw16(caseName);
      expect(played.after).toEqual(played.before);
      locomotion.playAnimation(played.kind, played.name);
      expect(locomotion.takePendingPlayAnimations(channelOf(played.before.clip))).toEqual([]);
      expect(locomotion.inspection().playAnimation.lastEvent).toEqual({ kind: played.kind, clip: played.name, outcome });
      for (const row of rw16Ticks(caseName)) {
        expect(locomotion.tickStationary({ deltaSeconds: .004, yawRadians: 0, channel: channelOf(row.clip as string) })).toEqual({ kind: "keep" });
        expect([row.clip, gateOf(locomotion)]).toEqual([played.before.clip, row.updateType710]);
      }
    }
    const socialGap = locomotion.inspection().namedGaps.find(gap => gap.name === "pawn-play-animation-social-anim-name-one-unserved")?.detail;
    expect(socialGap).toContain("skill-cast/96-wait-movement-plan.md (c)");
    expect(socialGap).toContain("q4.json de0d3bf2");
  });

  it("RW16-4 keeps the gate and the clip on a kind 0 None name, as APawn::PlayAnim returns before any write (jne 0x106a7d82)", () => {
    const locomotion = locomotionWithWeaponType(servedMFighterWeaponTypes.WT_1HS);
    locomotion.playAnimation(0, "Social_bow_MFighter");
    locomotion.takePendingPlayAnimations(channelOf("Wait_1HS_MFighter"));
    locomotion.playAnimation(0, "");
    expect(locomotion.takePendingPlayAnimations(channelOf("Social_bow_MFighter"))).toEqual([]);
    expect(gateOf(locomotion)).toBe(2);
    expect(locomotion.inspection().playAnimation.lastEvent).toEqual({ kind: 0, clip: "", outcome: "none-name" });
  });

  it("clears the gate and keeps the channel on a clip the mesh does not carry, names it, and retires the name on the next played clip (0x106a7f58)", () => {
    const locomotion = locomotionWithWeaponType(servedMFighterWeaponTypes.WT_1HS);
    locomotion.playAnimation(0, "Social_bow_MFighter");
    locomotion.takePendingPlayAnimations(channelOf("Wait_1HS_MFighter"));
    locomotion.playAnimation(0, "fixture-clip-absent-from-mesh");
    const onlyBowLoaded = (clip: string) => clip === "Social_bow_MFighter";
    expect(locomotion.takePendingPlayAnimations(channelOf("Social_bow_MFighter", false, onlyBowLoaded))).toEqual([]);
    expect(gateOf(locomotion)).toBe(0);
    const absentGapName = "pawn-play-animation-clip-absent:fixture-clip-absent-from-mesh";
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).toContain(absentGapName);
    expect(locomotion.tickStationary({ deltaSeconds: .004, yawRadians: 0, channel: channelOf("Social_bow_MFighter") }))
      .toMatchObject({ kind: "play", clip: "Wait_1HS_MFighter" });
    locomotion.playAnimation(0, "Social_bow_MFighter");
    expect(locomotion.takePendingPlayAnimations(channelOf("Wait_1HS_MFighter", false, onlyBowLoaded))).toHaveLength(1);
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).not.toContain(absentGapName);
  });

  it("fails a kind 0 play on a pawn whose model has not loaded and clears the gate, as APawn::PlayAnim does when +0x104 is 0 (0x106a7d6b to 0x106a7d7b), so nothing plays once the model loads", () => {
    const locomotion = locomotionBeforeModelLoad(servedMFighterWeaponTypes.WT_1HS);
    locomotion.playAnimation(0, "Social_bow_MFighter");
    locomotion.playAnimation(0, "Social_nod_MFighter");
    expect([gateOf(locomotion), locomotion.inspection().playAnimation.lastEvent]).toEqual([0, { kind: 0, clip: "Social_nod_MFighter", outcome: "model-unloaded" }]);
    locomotion.setModelLoaded(true);
    expect(locomotion.takePendingPlayAnimations(channelOf("Wait_1HS_MFighter"))).toEqual([]);
    expect(gateOf(locomotion)).toBe(0);
  });

  it("drops the plays still queued when the model unloads and clears the gate, so a reloaded model starts with none", () => {
    const locomotion = locomotionWithWeaponType(servedMFighterWeaponTypes.WT_1HS);
    locomotion.playAnimation(0, "Social_bow_MFighter");
    locomotion.takePendingPlayAnimations(channelOf("Wait_1HS_MFighter"));
    locomotion.playAnimation(0, "Social_nod_MFighter");
    locomotion.setModelLoaded(false);
    expect([gateOf(locomotion), locomotion.inspection().playAnimation.lastEvent?.outcome]).toEqual([0, "model-unloaded"]);
    locomotion.setModelLoaded(true);
    expect(locomotion.takePendingPlayAnimations(channelOf("Social_bow_MFighter"))).toEqual([]);
  });

  it("plays every named clip of one frame in packet order and leaves the last one on the gate", () => {
    const locomotion = locomotionWithWeaponType(servedMFighterWeaponTypes.WT_1HS);
    locomotion.playAnimation(0, "Social_bow_MFighter");
    locomotion.playAnimation(2, "Social_nod_MFighter");
    locomotion.playAnimation(0, "Social_nod_MFighter");
    expect(locomotion.takePendingPlayAnimations(channelOf("Wait_1HS_MFighter")).map(request => request.clip)).toEqual(["Social_bow_MFighter", "Social_nod_MFighter"]);
    expect(locomotion.inspection().playAnimation).toMatchObject({ lastEvent: { kind: 0, clip: "Social_nod_MFighter", outcome: "played" },
      lastPlayedClip: "Social_nod_MFighter" });
  });
});

describe("the type 2 slide of a moving pawn, replaying rea-deliveries/20261231-wait-movement-rw13 (manifest af1319ef) RW13-2 q2.json 6b70b5ba ticks.jsonl", () => {
  const rw13Rows = tickRowsOf(pinnedWaitMovementRw13FixtureText("ticks.jsonl"), header => (header as { columns: string[] }).columns,
    ["type 2 clip", "type 2 clip, then a move"]);
  const nodClip = "Social_nod_MFighter";
  const isMoving = (row: TickRow) => (row.velocity as number[]).some(component => component !== 0);
  const channelClipAfter = (request: PawnChannelRequest, clip: string) => request.kind === "play" || request.kind === "play-once"
    || request.kind === "play-waiting" ? request.clip : clip;

  it("RW13-2 slides in the type 2 clip with MoveTimer 0 and no run clip, then plays Run_Hand in the AnimEnd tick with MoveTimer dt, and runs on (the offline viewer plays RunAnimName[w] for any MoveType)", () => {
    const locomotion = locomotionWithWeaponType(servedMFighterWeaponTypes.WT_HAND);
    locomotion.setServedMoveMultiplier(rw13Rows[0]!.multiplier6b4);
    locomotion.playAnimation(0, nodClip);
    expect(locomotion.takePendingPlayAnimations(channelOf("Wait_Hand_MFighter"))).toEqual([exPlayAnimationRequest(locomotion, nodClip)]);
    let channelClip = nodClip, previous: TickRow | null = null, movedOnTheGate = 0, animEndTick: number | null = null;
    for (const row of rw13Rows) {
      if (animEndTick !== null && row.tick !== (previous!.tick as number) + 1) break;
      const completed = channelClip === nodClip && row.clip !== nodClip;
      const tick = { deltaSeconds: row.dt as number, yawRadians: 0, channel: channelOf(channelClip, completed) };
      const request = isMoving(row) ? locomotion.tickMoving({ ...tick, gait: "run" }) : locomotion.tickStationary(tick);
      channelClip = channelClipAfter(request, channelClip);
      expect([channelClip, gateOf(locomotion)]).toEqual([row.clip, row.updateType710]);
      if (completed) {
        animEndTick = row.tick as number;
        expect(request).toMatchObject({ kind: "play", clip: "Run_Hand_MFighter", pacing: { tweenSeconds: pawnStateChangeTweenSeconds } });
        expect(locomotion.inspection().elapsedMoveSeconds).toBe(Math.fround(row.dt as number));
      }
      if (row.updateType710 === 2) {
        expect(locomotion.inspection().elapsedMoveSeconds).toBe(0);
        if (isMoving(row)) movedOnTheGate += 1;
      }
      expect(Math.abs(locomotion.inspection().elapsedMoveSeconds - (row.moveTimer6c0 as number))).toBeLessThan(.00025 * ((row.tick as number) - (animEndTick ?? (row.tick as number)) + 1));
      previous = row;
    }
    expect([animEndTick, movedOnTheGate > 0]).toEqual([866, true]);
  });
});
