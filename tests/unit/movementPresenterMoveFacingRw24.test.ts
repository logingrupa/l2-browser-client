import { describe, expect, it } from "vitest";
import { sourcePositionToWorld, type SourcePosition } from "../../src/world/sourceFrame";
import type { WorldEvent } from "../../src/world/worldTypes";
import { pawnCatchUpNamedGaps } from "../../src/animation/pawnCatchUpNamedGaps";
import { moveFacingRw24Source, normalYawRate, yawStepForTick } from "../../src/scene/world/movement/core/pawnRotation";
import { boxVolumeWorld, floorSlab, pawnRules, syntheticPawnHalfHeight } from "../fixtures/movement/pawnWorldFixtures";
import { feetZ, pawnOf, presenterOn, spawnEvent } from "./support/movementPresenterFixture";
import { pinnedMovementFollowupsRw24FixtureText } from "./support/movementFollowupsRw24Fixture";

type SourceTriple = readonly [number, number, number];

interface SlowWalkFacingTick {
  readonly tick: number;
  readonly time: number;
  readonly dt: number;
  readonly location: SourceTriple;
  readonly rotationYaw: number;
  readonly desiredYaw: number;
  readonly rotationRate: SourceTriple;
  readonly velocity: SourceTriple;
  readonly catchUpTime6d0: number;
  readonly focalPoint: SourceTriple;
  readonly destination: SourceTriple;
}

const slowWalkFacingTicks = (JSON.parse(pinnedMovementFollowupsRw24FixtureText("slow-walk-facing.json")) as { ticks: readonly SlowWalkFacingTick[] }).ticks;
const [tickBeforeMove, ...moveTicks] = slowWalkFacingTicks as [SlowWalkFacingTick, ...SlowWalkFacingTick[]];
const firstMoveTick = moveTicks[0]!;
const remotePlayerId = "remote-player";
const walkLength = 200;
const serverBehind = 150;
const walkMultiplier = 0.5;
const targetYaw = 32767;
const quarterTurnYaw = 16383;
const shortWalkLength = 4;
const partialTurnFrames = 6;
const castTargetId = "cast-target";
const pawnCollision = { radius: 9, height: syntheticPawnHalfHeight };
const turnTickCount = 86;
const turnSeconds = 0.51;
const catchUpEndSeconds = 4.38;
const secondsDigits = 2;

const atX = (x: number): SourcePosition => ({ x, y: 0, z: feetZ });
const slowWalkOf = (origin: SourcePosition, destination: SourcePosition): WorldEvent => ({
  type: "move", entityId: remotePlayerId, origin, destination, moveType: pawnRules.pawn.walkMoveType,
  speeds: { walk: 40, run: 120, nonAttackSpeedRate: walkMultiplier }, collision: pawnCollision,
});

function standingRemotePlayer() {
  const level = presenterOn(boxVolumeWorld([floorSlab(0)]));
  level.presenter.applyEvent(slowWalkOf(atX(0), atX(0)));
  level.advanceFrames(30);
  return level;
}

const turnDoneIndex = moveTicks.findIndex(row => row.rotationYaw === row.desiredYaw);
const catchUpEndIndex = moveTicks.findIndex(row => row.catchUpTime6d0 === 0);

describe(`movementPresenter turns a moving pawn toward its FocalPoint, not its velocity (${moveFacingRw24Source})`, () => {
  it("RW24-2 the pinned slow walk: 200 units toward -x at multiplier 0.5, server 150 behind, FocalPoint at twice the way, RotationRate 65000", () => {
    const startX = tickBeforeMove.location[0];
    expect(firstMoveTick.destination[0]).toBe(startX - walkLength);
    expect(firstMoveTick.focalPoint[0]).toBe(startX - 2 * walkLength);
    expect(tickBeforeMove).toMatchObject({ rotationYaw: 0, desiredYaw: 0 });
    for (const row of moveTicks) {
      expect(row.desiredYaw).toBe(targetYaw);
      expect(row.rotationRate).toEqual([0, pawnRules.pawn.otherPawnYawRate, 0]);
      expect(row.focalPoint).toEqual(firstMoveTick.focalPoint);
    }
    expect(turnDoneIndex + 1).toBe(turnTickCount);
    expect(moveTicks[turnDoneIndex]!.time).toBeCloseTo(turnSeconds, secondsDigits);
    expect(moveTicks[catchUpEndIndex]!.time).toBeCloseTo(catchUpEndSeconds, secondsDigits);
    expect(firstMoveTick.velocity[0]).toBeLessThan(0);
    expect(moveTicks.slice(1, catchUpEndIndex + 1).every(row => row.velocity[0] > 0)).toBe(true);
    expect(moveTicks.slice(catchUpEndIndex + 1).every(row => row.velocity[0] < 0)).toBe(true);
  });

  it("RW24-2 replays every tick: the yaw climbs by int(65000 dt) to 32767 while the pawn slides away, and stays when only the velocity flips", () => {
    const { presenter } = standingRemotePlayer();
    const startX = pawnOf(presenter, remotePlayerId).feetPosition.x;
    expect(pawnOf(presenter, remotePlayerId).heading).toBe(tickBeforeMove.rotationYaw);
    presenter.applyEvent(slowWalkOf(atX(startX + serverBehind), atX(startX - walkLength)));
    let previousYaw = tickBeforeMove.rotationYaw, previousX = startX;
    moveTicks.forEach((row, tickIndex) => {
      presenter.advance(row.dt);
      const pawn = pawnOf(presenter, remotePlayerId);
      expect(pawn.heading).toBe(row.rotationYaw);
      if (tickIndex < turnDoneIndex) expect(pawn.heading - previousYaw).toBe(yawStepForTick(row.dt, false, normalYawRate(false, pawnRules)));
      if (tickIndex > 0 && tickIndex < catchUpEndIndex) expect(pawn.feetPosition.x).toBeGreaterThan(previousX);
      expect(pawn.hasMoveGoal).toBe(true);
      previousYaw = pawn.heading;
      previousX = pawn.feetPosition.x;
    });
    expect(pawnOf(presenter, remotePlayerId).heading).toBe(targetYaw);
  });

  it("move-facing-controller-scope-unverified: a goal that ends mid-turn keeps DesiredRotation, so the pawn finishes the turn after arriving", () => {
    const { presenter, advanceFrames } = standingRemotePlayer();
    const { feetPosition } = pawnOf(presenter, remotePlayerId);
    presenter.applyEvent(slowWalkOf(feetPosition, { ...feetPosition, x: feetPosition.x - shortWalkLength }));
    let framesToArrival = 0;
    while (pawnOf(presenter, remotePlayerId).hasMoveGoal) { advanceFrames(1); framesToArrival += 1; }
    const yawAtArrival = pawnOf(presenter, remotePlayerId).heading;
    expect(framesToArrival).toBeLessThan(turnTickCount);
    expect(yawAtArrival).toBeGreaterThan(0);
    expect(yawAtArrival).toBeLessThan(targetYaw);
    advanceFrames(turnTickCount);
    expect(pawnOf(presenter, remotePlayerId).heading).toBe(targetYaw);
  });

  it("move-facing-controller-scope-unverified: a goal whose FocalPoint is the pawn's location keeps the desired yaw instead of turning to 0", () => {
    expect(pawnCatchUpNamedGaps.map(gap => gap.name)).toContain("move-facing-controller-scope-unverified");
    const { presenter, advanceFrames } = standingRemotePlayer();
    const { feetPosition } = pawnOf(presenter, remotePlayerId);
    presenter.applyEvent(slowWalkOf(feetPosition, { ...feetPosition, y: feetPosition.y + walkLength }));
    advanceFrames(partialTurnFrames);
    const turning = pawnOf(presenter, remotePlayerId);
    expect(turning.heading).toBeGreaterThan(0);
    expect(turning.heading).toBeLessThan(quarterTurnYaw);
    presenter.applyEvent(slowWalkOf(turning.feetPosition, turning.feetPosition));
    advanceFrames(turnTickCount);
    expect(pawnOf(presenter, remotePlayerId).heading).toBe(quarterTurnYaw);
  });

  it("move-facing-controller-scope-unverified: a skill cast turn writes the same desired yaw, so the pawn holds the cast yaw after the cast ends", () => {
    const { presenter, advanceFrames } = standingRemotePlayer();
    const { feetPosition } = pawnOf(presenter, remotePlayerId);
    presenter.applyEvent(slowWalkOf(feetPosition, { ...feetPosition, x: feetPosition.x - shortWalkLength }));
    while (pawnOf(presenter, remotePlayerId).hasMoveGoal) advanceFrames(1);
    const arrived = pawnOf(presenter, remotePlayerId);
    expect(arrived.heading).toBeLessThan(quarterTurnYaw);
    presenter.applyEvent(spawnEvent(castTargetId, sourcePositionToWorld({ ...arrived.feetPosition, y: arrived.feetPosition.y + walkLength }), pawnCollision));
    presenter.startSkillCastTurn(remotePlayerId, castTargetId);
    advanceFrames(partialTurnFrames);
    expect(pawnOf(presenter, remotePlayerId).heading).toBe(quarterTurnYaw);
    presenter.endSkillCastTurn(remotePlayerId);
    advanceFrames(turnTickCount);
    expect(pawnOf(presenter, remotePlayerId).heading).toBe(quarterTurnYaw);
  });
});
