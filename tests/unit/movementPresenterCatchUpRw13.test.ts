import { afterEach, describe, expect, it, vi } from "vitest";
import type { SourcePosition } from "../../src/world/sourceFrame";
import type { WorldEvent } from "../../src/world/worldTypes";
import { pawnCatchUpNamedGaps } from "../../src/animation/pawnCatchUpNamedGaps";
import { ADJUST_PAWN_LOCATION_CONSTANTS } from "../../src/scene/world/movement/core/adjustPawnLocationToServerPoint";
import { singleLineCheck, type LineCheckHit } from "../../src/scene/world/movement/core/lineCheck";
import { PAWN_CATCH_UP_CONSTANTS } from "../../src/scene/world/movement/core/pawnCatchUpTerm";
import { pawnRunStartOfWalkAnimFrame } from "../../src/scene/world/movement/core/pawnRunStart";
import type { PawnValidateLocationGate } from "../../src/scene/world/movement/core/pawnValidateLocation";
import type { MovementPresenter } from "../../src/scene/world/movement/movementPresenter";
import { boxVolumeWorld, floorSlab, pawnRules, syntheticPawnHalfHeight } from "../fixtures/movement/pawnWorldFixtures";
import { feetZ, localPlayerId, pawnOf, presenterOn, spawnEvent } from "./support/movementPresenterFixture";
import { pinnedWaitMovementRw16FixtureText } from "./support/waitMovementRw16Fixture";

vi.mock("../../src/scene/world/movement/core/lineCheck", async importOriginal => {
  const original = await importOriginal<typeof import("../../src/scene/world/movement/core/lineCheck")>();
  return { ...original, singleLineCheck: vi.fn(original.singleLineCheck) };
});

const lineCheckSpy = vi.mocked(singleLineCheck);
const lowerFloorZ = -20;
const rw13Citation = "rea-deliveries/20261231-wait-movement-rw13 (manifest af1319ef) RW13-7 q7.json 683efb84";
const rw16Citation = "rea-deliveries/20261231-wait-movement-rw16 (manifest 1f836275) RW16-5 q5.json 6e313e5d, RW16-6 q6.json b89c6884";
const servedMFighterWalkAnimFrameInMove = 12;
const speedDigits = 2;

type SourceTriple = readonly [number, number, number];
type Rw16TickRow = readonly [caseName: string, tick: number, ms: number, ...rest: unknown[]];

const rw16TickRows = pinnedWaitMovementRw16FixtureText("ticks.jsonl").split("\n").filter(line => line.length > 0).slice(1)
  .map(line => JSON.parse(line) as Rw16TickRow);
const rw16Events = JSON.parse(pinnedWaitMovementRw16FixtureText("events.json")) as Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>;
const rw16LocationOf = (row: Rw16TickRow) => (row[14] as SourceTriple)[0];
const rw16TermOf = (row: Rw16TickRow) => row[18] as number;

const walksUntilLimit = pawnRunStartOfWalkAnimFrame(servedMFighterWalkAnimFrameInMove, pawnRules);
const standing: PawnValidateLocationGate = { waitTypeIsStanding: true, holdsNativeAction: false };

const mFighterMove = (entityId: string, origin: SourcePosition, destination: SourcePosition, runs: boolean, nonAttackSpeedRate = 1): WorldEvent => ({
  type: "move", entityId, origin, destination, moveType: runs ? pawnRules.pawn.runMoveType : pawnRules.pawn.walkMoveType,
  speeds: { walk: 40, run: 120, nonAttackSpeedRate }, collision: { radius: 9, height: syntheticPawnHalfHeight },
});
const atX = (x: number, z = feetZ): SourcePosition => ({ x, y: 0, z });

function settledAtOrigin(entityIds: readonly string[], gate: (entityId: string) => PawnValidateLocationGate = () => standing) {
  const level = presenterOn(boxVolumeWorld([floorSlab(0)]), walksUntilLimit, gate);
  for (const entityId of entityIds) level.presenter.applyEvent(mFighterMove(entityId, atX(0), atX(0), true));
  level.advanceFrames(30);
  return level;
}

function advancedSpeed(presenter: MovementPresenter, entityId: string, frameSeconds: number): number {
  const before = pawnOf(presenter, entityId).location.x;
  presenter.advance(frameSeconds);
  return (pawnOf(presenter, entityId).location.x - before) / frameSeconds;
}

describe(`movementPresenter adds the AddMoveTo catch-up term to every medium speed (${rw13Citation})`, () => {
  it("RW13-7 rows 6712 and 6713: the first tick after the move runs at the old 40, the second at 40 + 8.8889, and T counts the frame seconds", () => {
    const { presenter } = settledAtOrigin([localPlayerId]);
    const startX = pawnOf(presenter, localPlayerId).location.x;
    presenter.applyEvent(mFighterMove(localPlayerId, atX(startX - 40), atX(startX - 220), true));
    expect(pawnOf(presenter, localPlayerId).catchUpTerm).toEqual({ remainingSeconds: 4.5, speed: Math.fround(40 / 4.5) });
    expect(advancedSpeed(presenter, localPlayerId, 0.0032)).toBeCloseTo(-40, speedDigits);
    expect(pawnOf(presenter, localPlayerId).catchUpTerm.remainingSeconds).toBeCloseTo(4.4968, 4);
    expect(advancedSpeed(presenter, localPlayerId, 0.0041)).toBeCloseTo(-48.8889, speedDigits);
  });

  it("RW13-7 rows 7195 and 7196: a walk 40 units ahead of the server starts at 40, then 62.8571", () => {
    const { presenter } = settledAtOrigin([localPlayerId]);
    const startX = pawnOf(presenter, localPlayerId).location.x;
    presenter.applyEvent(mFighterMove(localPlayerId, atX(startX - 40), atX(startX - 110), false));
    expect(advancedSpeed(presenter, localPlayerId, 0.0034)).toBeCloseTo(-40, speedDigits);
    expect(advancedSpeed(presenter, localPlayerId, 0.0048)).toBeCloseTo(-62.8571, speedDigits);
  });

  it("RW13-7 rows 8318 and 8319: a second move replaces T and V at once, and the next tick still runs on the old rebuilt speed", () => {
    const { presenter } = settledAtOrigin([localPlayerId]);
    const startX = pawnOf(presenter, localPlayerId).location.x;
    presenter.applyEvent(mFighterMove(localPlayerId, atX(startX - 40), atX(startX - 220), true));
    for (let frame = 0; frame < 84; frame += 1) presenter.advance(1 / 120);
    const locationX = pawnOf(presenter, localPlayerId).location.x;
    presenter.applyEvent(mFighterMove(localPlayerId, atX(locationX + 40), atX(locationX - 160), true));
    const { catchUpTerm } = pawnOf(presenter, localPlayerId);
    expect(catchUpTerm.remainingSeconds).toBeCloseTo(1.6667, 4);
    expect(catchUpTerm.speed).toBe(-24);
    expect(advancedSpeed(presenter, localPlayerId, 0.0084)).toBeCloseTo(-128.8889, speedDigits);
    expect(advancedSpeed(presenter, localPlayerId, 0.0094)).toBeCloseTo(-96, speedDigits);
  });

  it("RW13-7 terms row: T keeps counting after the pawn arrives and clears with V at 4.5 s (clearedAfterMs 4499, arrival 1554 ms)", () => {
    const { presenter } = settledAtOrigin([localPlayerId]);
    const startX = pawnOf(presenter, localPlayerId).location.x;
    presenter.applyEvent(mFighterMove(localPlayerId, atX(startX - 40), atX(startX - 220), true));
    let frameCount = 0;
    for (; pawnOf(presenter, localPlayerId).hasMoveGoal; frameCount += 1) presenter.advance(0.01);
    expect(frameCount).toBeLessThan(200);
    expect(pawnOf(presenter, localPlayerId).catchUpTerm).toMatchObject({ speed: Math.fround(40 / 4.5) });
    expect(pawnOf(presenter, localPlayerId).catchUpTerm.remainingSeconds).toBeGreaterThan(2.4);
    for (; frameCount < 448; frameCount += 1) presenter.advance(0.01);
    expect(pawnOf(presenter, localPlayerId).catchUpTerm.remainingSeconds).toBeGreaterThan(0);
    presenter.advance(0.02);
    expect(pawnOf(presenter, localPlayerId).catchUpTerm).toEqual({ remainingSeconds: 0, speed: 0 });
  });

  it(`RW16-5 'slow walk, server 150 behind': the pawn walks 62.3 units away from its target until T runs out, then walks back toward it (${rw16Citation})`, () => {
    const rows = rw16TickRows.filter(row => row[0] === "slow walk, server 150 behind");
    const { presenter } = settledAtOrigin([localPlayerId]);
    const startX = pawnOf(presenter, localPlayerId).location.x;
    presenter.applyEvent(mFighterMove(localPlayerId, atX(startX + 150), atX(startX - 200), false, 0.5));
    expect(pawnOf(presenter, localPlayerId).catchUpTerm).toEqual({ remainingSeconds: 4.375, speed: Math.fround(-150 / 4.375) });
    const lastTermRow = rows.find(row => row[1] === 1154)!;
    let previousTerm = 4.375;
    for (const row of rows.filter(candidate => candidate[1] <= 1154)) {
      const frameSeconds = previousTerm - rw16TermOf(row);
      const speed = advancedSpeed(presenter, localPlayerId, frameSeconds);
      if (row[1] === 113) expect(speed).toBeCloseTo(-20, speedDigits);
      if (row[1] === 114) expect(speed).toBeCloseTo(14.2857, speedDigits);
      previousTerm = rw16TermOf(row);
    }
    expect(pawnOf(presenter, localPlayerId).location.x - startX).toBeCloseTo(rw16LocationOf(lastTermRow) - 10436, 1);
    expect(pawnOf(presenter, localPlayerId).hasMoveGoal).toBe(true);
    expect(advancedSpeed(presenter, localPlayerId, 0.005)).toBeCloseTo(14.2857, speedDigits);
    expect(pawnOf(presenter, localPlayerId).catchUpTerm).toEqual({ remainingSeconds: 0, speed: 0 });
    expect(advancedSpeed(presenter, localPlayerId, 0.008)).toBeCloseTo(-20, speedDigits);
  });

  it("local-player-stuck-rule-under-catch-up: a local medium speed of 0 with a live goal still sends cannot-move after 0.6 s (named gap)", () => {
    const { presenter, intents } = settledAtOrigin([localPlayerId]);
    const startX = pawnOf(presenter, localPlayerId).location.x;
    presenter.applyEvent(mFighterMove(localPlayerId, atX(startX - 100), atX(startX + 300), false, 0.5));
    expect(pawnOf(presenter, localPlayerId).catchUpTerm).toEqual({ remainingSeconds: 5, speed: -20 });
    for (let frame = 0; frame < 60; frame += 1) presenter.advance(1 / 60);
    expect(pawnOf(presenter, localPlayerId).location.x).toBeCloseTo(startX + 20 / 60, 4);
    expect(intents.some(({ intent }) => intent.type === "cannot-move")).toBe(true);
    expect(pawnOf(presenter, localPlayerId).hasMoveGoal).toBe(false);
    expect(pawnCatchUpNamedGaps.map(gap => gap.name)).toContain("local-player-stuck-rule-under-catch-up");
  });
});

describe(`movementPresenter OnValidateLocation 0x1048f050 for the correct record (${rw13Citation}; ${rw16Citation})`, () => {
  afterEach(() => { lineCheckSpy.mockClear(); });

  it("RW13-7 rows 8599 and 8600: a moving remote pawn gets T = 3, keeps V and runs one tick at (diff / T + s * m), keeping its heading", () => {
    const { presenter } = settledAtOrigin([]);
    presenter.applyEvent(mFighterMove("remote", atX(0), atX(-400), true));
    for (let frame = 0; frame < 30; frame += 1) presenter.advance(1 / 60);
    const moving = pawnOf(presenter, "remote");
    presenter.applyEvent({ type: "correct", entityId: "remote", position: atX(moving.feetPosition.x - 40, moving.feetPosition.z), heading: 100 });
    expect(pawnOf(presenter, "remote")).toMatchObject({ location: moving.location, heading: moving.heading,
      catchUpTerm: { remainingSeconds: 3, speed: moving.catchUpTerm.speed } });
    expect(advancedSpeed(presenter, "remote", 0.0035)).toBeCloseTo(-(40 / 3 + 120), speedDigits);
    expect(pawnOf(presenter, "remote").catchUpTerm.remainingSeconds).toBeCloseTo(2.9965, 4);
    expect(advancedSpeed(presenter, "remote", 0.0039)).toBeCloseTo(-120, speedDigits);
  });

  it("RW16-6 an idle remote pawn measures the server distance in 2D: 25 across and 20 up walks there at s * m, 1.5 across does nothing", () => {
    const { presenter } = settledAtOrigin(["remote"]);
    const idle = pawnOf(presenter, "remote");
    const offsetOf = (caseName: string) => {
      const row = rw16Events[caseName]!.find(candidate => Array.isArray(candidate.onValidateLocation16))!;
      const [serverX, , serverZ] = row.onValidateLocation16 as SourceTriple, [locationX, , locationZ] = row.location as SourceTriple;
      return { x: serverX - locationX, z: serverZ - locationZ };
    };
    for (const caseName of ["server point 1.5 across, 20 up", "server point 1.5 across, 0 up"]) {
      const offset = offsetOf(caseName);
      presenter.applyEvent({ type: "correct", entityId: "remote", position: atX(idle.feetPosition.x + offset.x, idle.feetPosition.z + offset.z), heading: 0 });
      expect(pawnOf(presenter, "remote"), caseName).toMatchObject({ location: idle.location, hasMoveGoal: false });
    }
    const across = offsetOf("server point 25 across, 20 up");
    presenter.applyEvent({ type: "correct", entityId: "remote", position: atX(idle.feetPosition.x + across.x, idle.feetPosition.z + across.z), heading: 0 });
    expect(pawnOf(presenter, "remote")).toMatchObject({ location: idle.location, hasMoveGoal: true, catchUpTerm: { remainingSeconds: 0, speed: 0 } });
    const firstTick = rw16TickRows.find(row => row[0] === "server point 25 across, 20 up" && row[1] === 1)!;
    expect(advancedSpeed(presenter, "remote", 0.0047)).toBeCloseTo(firstTick[17] as number, speedDigits);
  });

  it("validate-location-idle-speed-unserved: an idle pawn that never received a move keeps its place", () => {
    const { presenter, advanceFrames } = settledAtOrigin([]);
    presenter.applyEvent(spawnEvent("npc-1", { x: 0, y: 0, z: 0 }, { radius: 9, height: syntheticPawnHalfHeight }));
    advanceFrames(10);
    const idle = pawnOf(presenter, "npc-1");
    presenter.applyEvent({ type: "correct", entityId: "npc-1", position: atX(idle.feetPosition.x + 25, idle.feetPosition.z), heading: 0 });
    expect(pawnOf(presenter, "npc-1")).toMatchObject({ location: idle.location, hasMoveGoal: false });
  });

  it("an idle remote pawn exactly 200 units away in 2D at the same feet height keeps its place in AdjustPawnLocation, then the inline trace drops 10 below the point onto the lower floor", () => {
    const level = presenterOn(boxVolumeWorld([floorSlab(0, -2048, 100), floorSlab(lowerFloorZ, 100, 2048)]), walksUntilLimit, () => standing);
    level.presenter.applyEvent(mFighterMove("remote", atX(0), atX(0), true));
    level.advanceFrames(30);
    const idle = pawnOf(level.presenter, "remote");
    const serverFeet = { x: idle.feetPosition.x + 200, y: 0, z: idle.feetPosition.z };
    lineCheckSpy.mockClear();
    level.presenter.applyEvent({ type: "correct", entityId: "remote", position: serverFeet, heading: 0 });
    expect(lineCheckSpy.mock.calls.map(([, query]) => ({ start: query.start, end: query.end }))).toEqual([{
      start: { x: serverFeet.x, y: 0, z: Math.fround(serverFeet.z + (syntheticPawnHalfHeight + ADJUST_PAWN_LOCATION_CONSTANTS.traceRaise.value)) },
      end: { x: serverFeet.x, y: 0, z: Math.fround(serverFeet.z - PAWN_CATCH_UP_CONSTANTS.validateLocationTraceDrop.value) } }]);
    const floorHit = lineCheckSpy.mock.results[0]!.value as LineCheckHit;
    expect(Math.fround(floorHit.time * pawnRules.pawn.floorProbe)).toBeGreaterThanOrEqual(pawnRules.pawn.floorBand.minimum);
    const traced = pawnOf(level.presenter, "remote");
    expect(traced.location).toEqual(floorHit.location);
    expect(traced.feetPosition.z).toBeLessThan(serverFeet.z + lowerFloorZ / 2);
    expect(traced.hasMoveGoal).toBe(false);
  });

  it("is ignored when dead, when WaitType is not 1, when the wait pose is unknown, and idle with a native action; the own pawn takes point and heading", () => {
    const gates = new Map<string, PawnValidateLocationGate>();
    const { presenter } = settledAtOrigin(["remote", localPlayerId], entityId => gates.get(entityId) ?? standing);
    const idle = pawnOf(presenter, "remote");
    const correctRemote = () => presenter.applyEvent({ type: "correct", entityId: "remote", position: atX(idle.feetPosition.x + 25, idle.feetPosition.z), heading: 0 });
    for (const gate of [{ waitTypeIsStanding: false, holdsNativeAction: false }, { waitTypeIsStanding: null, holdsNativeAction: false },
      { waitTypeIsStanding: true, holdsNativeAction: true }]) {
      gates.set("remote", gate);
      correctRemote();
      expect(pawnOf(presenter, "remote"), JSON.stringify(gate)).toMatchObject({ location: idle.location, hasMoveGoal: false });
    }
    gates.delete("remote");
    presenter.applyEvent({ type: "die", entityId: "remote" });
    correctRemote();
    expect(pawnOf(presenter, "remote")).toMatchObject({ location: idle.location, hasMoveGoal: false });
    presenter.applyEvent({ type: "correct", entityId: localPlayerId, position: { x: 64, y: 32, z: feetZ }, heading: 100 });
    expect(pawnOf(presenter, localPlayerId)).toMatchObject({ feetPosition: { x: 64, y: 32, z: feetZ }, heading: 100 });
    presenter.applyEvent({ type: "die", entityId: localPlayerId });
    presenter.applyEvent({ type: "correct", entityId: localPlayerId, position: { x: 0, y: 0, z: feetZ }, heading: 0 });
    expect(pawnOf(presenter, localPlayerId)).toMatchObject({ feetPosition: { x: 64, y: 32, z: feetZ }, heading: 100 });
  });
});
