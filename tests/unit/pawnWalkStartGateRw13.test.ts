import { describe, expect, it } from "vitest";
import { createPawnLocomotionAnimation, type PawnLocomotionAnimation, type PawnMovingTick } from "../../src/animation/pawnLocomotionAnimation";
import { pawnLocomotionStandingGaps } from "../../src/animation/pawnLocomotionNamedGaps";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import {
  npcRunsFromFirstTick, pawnRunPhaseAt, pawnRunStartAfterWalkSequence, pawnRunStartOfWalkAnimFrame, unservedPawnRunStart, type PawnRunStart,
  type PawnWalkSequenceLookup,
} from "../../src/scene/world/movement/core/pawnRunStart";
import { currentPawnSpeed, type PawnSpeeds } from "../../src/scene/world/movement/core/pawnVelocity";
import { pawnRules } from "../fixtures/movement/pawnWorldFixtures";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterOneHandWalkReference, servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";
import { pinnedWaitMovementRw13FixtureText, pinnedWalkNameBodies } from "./support/waitMovementRw13Fixture";

const rw13Citation = "rea-deliveries/20261231-wait-movement-rw13 (manifest af1319ef) RW13-5 q5.json 695939ac, ticks.jsonl fb1488ae, events.json 399213bf";
const servedMFighterWalkAnimFrameInMove = 12;
const oneHandWeaponType = 1;
const walkNameOfTheMesh = "walk name of the mesh", walkNameNone = "walk name None", walkNameNotInTheMesh = "walk name not in the mesh";
const walkNameNotInTheMeshOfQ5Replay = "nope_walk_MFighter";

type TickRow = readonly unknown[];

interface EventRow {
  readonly ms: number;
  readonly event: string;
  readonly clip?: string;
  readonly tween?: number;
  readonly caller?: string;
}

const tickLines = pinnedWaitMovementRw13FixtureText("ticks.jsonl").split("\n");
const tickColumns = JSON.parse(tickLines[0]!).columns as readonly string[];
const events = JSON.parse(pinnedWaitMovementRw13FixtureText("events.json")) as { readonly cases: Readonly<Record<string, readonly EventRow[]>> };
const walkNameBodies = pinnedWalkNameBodies();

interface TickRowValues {
  readonly caseName: string;
  readonly tick: number;
  readonly deltaSeconds: number;
  readonly clip: string;
  readonly moveTimerSeconds: number;
  readonly velocityX: number;
  readonly getCurSpeed: number;
}

function tickRowAtLine(lineNumber: number): TickRowValues {
  const row = JSON.parse(tickLines[lineNumber - 1]!) as TickRow;
  const column = (name: string) => row[tickColumns.indexOf(name)];
  return { caseName: column("case") as string, tick: column("tick") as number, deltaSeconds: column("dt") as number, clip: column("clip") as string,
    moveTimerSeconds: column("moveTimer6c0") as number, velocityX: (column("velocity") as readonly number[])[0]!, getCurSpeed: column("getCurSpeed") as number };
}

const meshTickOne = tickRowAtLine(6486), meshLastWalkTick = tickRowAtLine(6535), meshFirstRunTick = tickRowAtLine(6536), meshRunSpeedTick = tickRowAtLine(6541);
const noneTickOne = tickRowAtLine(6565), notInTheMeshTickOne = tickRowAtLine(6629);
const liveSpeeds: PawnSpeeds = { walk: meshTickOne.getCurSpeed, run: meshFirstRunTick.getCurSpeed, swimWalk: null, swimRun: null, flyWalk: null,
  flyRun: null, nonAttackSpeedRate: 1 };
const servedRunStart = pawnRunStartOfWalkAnimFrame(servedMFighterWalkAnimFrameInMove, pawnRules);
const unreferencedOneHandWalk: PawnWalkSequenceLookup = { kind: "not-found", key: "WalkAnimName[1]", familyStatus: "unreferenced" };
const missingOneHandWalk: PawnWalkSequenceLookup = { kind: "not-found", key: "WalkAnimName[1]", familyStatus: "missing" };
const foundWalk: PawnWalkSequenceLookup = { kind: "found" };
const missingOneHandWalkReference = { key: "WalkAnimName[1]", line: 48, reference: walkNameNotInTheMeshOfQ5Replay, selectionPath: "base-class-direct-getter",
  status: "missing", matchingExportedClips: [] };

function oneHandLocomotion(walkReferences: readonly unknown[], spawnRunStart: PawnRunStart = servedRunStart,
  runStartReads: { count: number } = { count: 0 }): PawnLocomotionAnimation {
  const locomotion: PawnLocomotionAnimation = createPawnLocomotionAnimation({ animationRates: undefined,
    families: memoizedAnimationFamilyClipsOrFailure(packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
      ...walkReferences]))),
    weaponType: () => ({ status: "resolved", weaponType: oneHandWeaponType }),
    runStart: () => {
      runStartReads.count += 1;
      return pawnRunStartAfterWalkSequence(spawnRunStart, () => locomotion.walkSequence());
    } });
  locomotion.setServedMoveMultiplier(1);
  return locomotion;
}

const runTick = (deltaSeconds: number, clip: string): PawnMovingTick => ({ deltaSeconds, yawRadians: 0, gait: "run",
  channel: { clip, rate: 1, completed: false, isLoadedClip: () => true } });

function playAnimOf(caseName: string, index: number): EventRow {
  const row = events.cases[caseName]![index]!;
  expect(row.event).toBe("PlayAnim");
  return row;
}

describe(`the FindSeq walk start gate of GetCurSpeed and UpdateMovementAnimation (${rw13Citation})`, () => {
  it("RW13-5 pins the live rows: a None or unknown WalkAnimName[1] runs at 120 from tick 1, a found one walks at 40 through MoveTimer 0.3981", () => {
    expect([meshTickOne.caseName, meshTickOne.tick, meshTickOne.clip, meshTickOne.getCurSpeed]).toEqual([walkNameOfTheMesh, 1, "Walk_1HS_MFighter", 40]);
    expect([meshLastWalkTick.tick, meshLastWalkTick.clip, meshLastWalkTick.moveTimerSeconds]).toEqual([122, "Walk_1HS_MFighter", .3981]);
    expect([meshFirstRunTick.tick, meshFirstRunTick.clip, meshFirstRunTick.moveTimerSeconds, meshFirstRunTick.getCurSpeed, meshFirstRunTick.velocityX])
      .toEqual([123, "Run_1HS_MFighter", .4012, 120, 39.92]);
    expect([meshRunSpeedTick.tick, meshRunSpeedTick.velocityX]).toEqual([131, 120.1237]);
    expect([noneTickOne.caseName, noneTickOne.tick, noneTickOne.clip, noneTickOne.getCurSpeed, noneTickOne.velocityX])
      .toEqual([walkNameNone, 1, "Run_1HS_MFighter", 120, 120.0323]);
    expect([notInTheMeshTickOne.caseName, notInTheMeshTickOne.tick, notInTheMeshTickOne.clip, notInTheMeshTickOne.getCurSpeed])
      .toEqual([walkNameNotInTheMesh, 1, "Run_1HS_MFighter", 120]);
  });

  it("RW13-5 a not-found walk sequence overrides the WalkAnimFrameInMove window and an unserved row, and leaves found, unresolved and NPC run starts", () => {
    expect(pawnRunPhaseAt(pawnRunStartAfterWalkSequence(servedRunStart, () => unreferencedOneHandWalk), noneTickOne.moveTimerSeconds)).toBe("running");
    expect(pawnRunPhaseAt(pawnRunStartAfterWalkSequence(servedRunStart, () => missingOneHandWalk), notInTheMeshTickOne.moveTimerSeconds)).toBe("running");
    expect(pawnRunPhaseAt(pawnRunStartAfterWalkSequence(servedRunStart, () => foundWalk), meshLastWalkTick.moveTimerSeconds)).toBe("walking");
    expect(pawnRunPhaseAt(pawnRunStartAfterWalkSequence(servedRunStart, () => foundWalk), meshFirstRunTick.moveTimerSeconds)).toBe("running");
    const unserved = unservedPawnRunStart("chargrp-row-15-not-served");
    expect(pawnRunPhaseAt(pawnRunStartAfterWalkSequence(unserved, () => unreferencedOneHandWalk), 0)).toBe("running");
    expect(pawnRunStartAfterWalkSequence(unserved, () => foundWalk)).toBe(unserved);
    expect(pawnRunStartAfterWalkSequence(servedRunStart, () => ({ kind: "unresolved", reason: "walk-anim-weapon-type-unread" }))).toBe(servedRunStart);
    expect(pawnRunStartAfterWalkSequence(npcRunsFromFirstTick, () => { throw new Error("an NPC never reaches FindSeq"); })).toBe(npcRunsFromFirstTick);
  });

  it("RW13-5 gives the run speed from the first tick without a walk sequence, keeps the walk speed in the found window and the one-tick speed lag", () => {
    const runningGround = { speeds: liveSpeeds, environment: "ground" as const, runs: true, catchUpSpeed: 0 };
    expect(currentPawnSpeed({ ...runningGround, moveTimerSeconds: 0, runStart: pawnRunStartAfterWalkSequence(servedRunStart, () => unreferencedOneHandWalk) }))
      .toBe(noneTickOne.getCurSpeed);
    expect(currentPawnSpeed({ ...runningGround, moveTimerSeconds: 0, runStart: pawnRunStartAfterWalkSequence(servedRunStart, () => missingOneHandWalk) }))
      .toBe(notInTheMeshTickOne.getCurSpeed);
    const foundRunStart = pawnRunStartAfterWalkSequence(servedRunStart, () => foundWalk);
    expect(currentPawnSpeed({ ...runningGround, moveTimerSeconds: meshLastWalkTick.moveTimerSeconds, runStart: foundRunStart })).toBe(meshLastWalkTick.getCurSpeed);
    expect(Math.round(meshFirstRunTick.velocityX)).toBe(currentPawnSpeed({ ...runningGround, moveTimerSeconds: meshLastWalkTick.moveTimerSeconds,
      runStart: foundRunStart }));
    expect(currentPawnSpeed({ ...runningGround, moveTimerSeconds: meshFirstRunTick.moveTimerSeconds, runStart: foundRunStart })).toBe(meshFirstRunTick.getCurSpeed);
    expect(currentPawnSpeed({ ...runningGround, runs: false, moveTimerSeconds: 0, runStart: pawnRunStartAfterWalkSequence(servedRunStart,
      () => unreferencedOneHandWalk) })).toBe(liveSpeeds.walk);
  });

  it.each([
    [walkNameNone, "an unreferenced WalkAnimName[1]", [], noneTickOne],
    [walkNameNotInTheMesh, "a WalkAnimName[1] missing from the mesh", [missingOneHandWalkReference], notInTheMeshTickOne],
  ])("RW13-5 %s: %s plays RunAnimName[1] with tween 0.1 on the first running tick", (caseName, _walkName, walkReferences, firstTick) => {
    const run = playAnimOf(caseName, 2);
    expect(run).toMatchObject({ ms: 1, clip: "Run_1HS_MFighter", tween: .1, caller: "Engine.dll!0x1062557d" });
    const locomotion = oneHandLocomotion(walkReferences);
    expect(locomotion.tickMoving(runTick(firstTick.deltaSeconds, "Wait_1HS_MFighter")))
      .toMatchObject({ kind: "play", clip: run.clip, pacing: { tweenSeconds: Math.fround(run.tween!) } });
    expect(locomotion.inspection()).toMatchObject({ runStart: { kind: "runs-without-walk-sequence", key: "WalkAnimName[1]" }, lastPlayed: { walk: null } });
  });

  it("RW13-5 walk name of the mesh: a found WalkAnimName[1] plays Walk_1HS on tick 1, keeps it at MoveTimer 0.3981 and plays Run_1HS at 0.4012", () => {
    const walk = playAnimOf(walkNameOfTheMesh, 2), run = playAnimOf(walkNameOfTheMesh, 3);
    expect(walk).toMatchObject({ ms: 1, clip: "Walk_1HS_MFighter", tween: .1, caller: "Engine.dll!0x10625649" });
    expect(run).toMatchObject({ ms: 399, clip: "Run_1HS_MFighter", tween: .1, caller: "Engine.dll!0x1062557d" });
    const locomotion = oneHandLocomotion([servedMFighterOneHandWalkReference]);
    expect(locomotion.tickMoving(runTick(meshTickOne.deltaSeconds, "Wait_1HS_MFighter")))
      .toMatchObject({ kind: "play", clip: walk.clip, pacing: { tweenSeconds: Math.fround(walk.tween!) } });
    expect(locomotion.tickMoving(runTick(meshLastWalkTick.moveTimerSeconds - meshTickOne.deltaSeconds, walk.clip!))).toEqual({ kind: "keep" });
    expect(locomotion.tickMoving(runTick(meshFirstRunTick.moveTimerSeconds - meshLastWalkTick.moveTimerSeconds, walk.clip!)))
      .toMatchObject({ kind: "play", clip: run.clip, pacing: { tweenSeconds: Math.fround(run.tween!) } });
    expect(locomotion.inspection().runStart).toEqual(servedRunStart);
  });

  it("RW13-5 the clip path of a walking move never reads the run start, so an unreferenced WalkAnimName[1] keeps channel 0 on the walk gait", () => {
    const runStartReads = { count: 0 };
    const locomotion = oneHandLocomotion([], servedRunStart, runStartReads);
    expect(locomotion.tickMoving({ ...runTick(noneTickOne.deltaSeconds, "Wait_1HS_MFighter"), gait: "walk" })).toEqual({ kind: "keep" });
    expect(runStartReads.count).toBe(0);
    expect(locomotion.inspection().walk).toEqual({ status: "keep-current", key: "WalkAnimName[1]", cause: "none-name" });
  });

  it("RW13-5 names pawn-walk-sequence-lookup-unresolved for every unresolved player lookup with the run start it keeps, and not for an NPC or a found lookup", () => {
    const ambiguousOneHandWalkReference = { ...missingOneHandWalkReference, reference: "synthetic_ambiguous_walk", status: "ambiguous",
      matchingExportedClips: [{ name: "synthetic_a" }, { name: "synthetic_b" }] };
    const lookupGapOf = (locomotion: PawnLocomotionAnimation) => locomotion.inspection().namedGaps.find(gap => gap.name === "pawn-walk-sequence-lookup-unresolved");
    const ambiguous = oneHandLocomotion([ambiguousOneHandWalkReference]);
    expect(ambiguous.walkSequence()).toEqual({ kind: "unresolved", reason: "walk-anim-sequence-lookup-unresolved:WalkAnimName[1]:ambiguous" });
    expect(ambiguous.inspection().runStart).toEqual(servedRunStart);
    expect(lookupGapOf(ambiguous)?.detail).toMatch(/^walk-anim-sequence-lookup-unresolved:WalkAnimName\[1\]:ambiguous: APawn::FindSeq 0x10616b30/);
    expect(lookupGapOf(ambiguous)?.detail).toContain("so the 0.4 s WalkAnimFrameInMove window is kept as if the walk sequence were found");
    const unserved = unservedPawnRunStart("chargrp-row-15-not-served");
    const heldAmbiguous = oneHandLocomotion([ambiguousOneHandWalkReference], unserved);
    expect(heldAmbiguous.inspection().runStart).toBe(unserved);
    expect(lookupGapOf(heldAmbiguous)?.detail).toContain("so the move stays held by chargrp-walk-anim-frame-unserved, although a null lookup would run it "
      + "from the first tick as if the walk sequence were found");
    expect(lookupGapOf(heldAmbiguous)?.detail).not.toContain("window is kept");
    expect(lookupGapOf(oneHandLocomotion([servedMFighterOneHandWalkReference]))).toBeUndefined();
    const families = memoizedAnimationFamilyClipsOrFailure(packageWithAnimationFamilies(animationFamiliesDocument([ambiguousOneHandWalkReference])));
    const npc = createPawnLocomotionAnimation({ animationRates: undefined, families, weaponType: () => ({ status: "resolved", weaponType: oneHandWeaponType }),
      runStart: () => npcRunsFromFirstTick });
    expect(lookupGapOf(npc)).toBeUndefined();
    const unread = createPawnLocomotionAnimation({ animationRates: undefined, families, weaponType: () => null, runStart: () => servedRunStart });
    expect(unread.inspection().namedGaps.map(gap => gap.name)).toEqual(expect.arrayContaining(["pawn-weapon-type-unread"]));
    expect(lookupGapOf(unread)?.detail).toMatch(/^walk-anim-weapon-type-unread: /);
    const familiesUnavailable = createPawnLocomotionAnimation({ animationRates: undefined, families: () => "no animation-families.json",
      weaponType: () => ({ status: "resolved", weaponType: oneHandWeaponType }), runStart: () => servedRunStart });
    expect(familiesUnavailable.inspection().namedGaps.map(gap => gap.name)).toEqual(expect.arrayContaining(["walk-anim-families-unavailable"]));
    expect(lookupGapOf(familiesUnavailable)?.detail).toMatch(/^walk-anim-families-unavailable:no animation-families\.json: .*window is kept/);
  });

  it("RW13-5 names the type 6 run clip as untraced: every body finds WalkAnimName 0-5 and 7, and WalkAnimName[6] None and RunAnimName[6] are not found", () => {
    expect(walkNameBodies).toHaveLength(14);
    for (const body of walkNameBodies) {
      expect([body.body, body.found]).toEqual([body.body, [true, true, true, true, true, true, false, true]]);
      expect([body.body, body.walkAnimName[6], body.runFound[6]]).toEqual([body.body, "None", false]);
    }
    const throwRunGap = pawnLocomotionStandingGaps.find(gap => gap.name === "pawn-throw-run-clip-untraced");
    expect(throwRunGap?.detail).toContain("walk-names.json aed2b266");
    expect(throwRunGap?.detail).toContain("q5.json 695939ac");
    expect(pawnLocomotionStandingGaps.map(gap => gap.name)).not.toContain("pawn-run-start-walk-sequence-check-unported");
  });
});
