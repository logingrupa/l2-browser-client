import { describe, expect, it } from "vitest";
import type { SourcePosition } from "../../src/world/sourceFrame";
import type { WorldEvent } from "../../src/world/worldTypes";
import { createPawnLocomotionAnimation, type PawnChannelRequest, type PawnMovementTick } from "../../src/animation/pawnLocomotionAnimation";
import { ordinaryGroundWaitTweenSeconds } from "../../src/animation/pawnMovementAnimationRates";
import { npcStopMoveControllerTurnUnverifiedGap, onStopMoveRw24Source } from "../../src/animation/pawnWaitTypeNamedGaps";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { ADJUST_PAWN_LOCATION_CONSTANTS } from "../../src/scene/world/movement/core/adjustPawnLocationToServerPoint";
import { headingTowards } from "../../src/scene/world/movement/core/pawnRotation";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import type { MovementPresenter } from "../../src/scene/world/movement/movementPresenter";
import { boxVolumeWorld, flatTerrainWorld, floorSlab, pawnRules, syntheticPawnHalfHeight, terrainQuadCentre } from "../fixtures/movement/pawnWorldFixtures";
import { animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterRunAndWaitReferences, servedMFighterWeaponTypes } from "./support/nativeAnimationFamiliesFixture";
import { feetZ, localPlayerId, pawnOf, presenterOn } from "./support/movementPresenterFixture";
import { pinnedMovementFollowupsRw24FixtureText } from "./support/movementFollowupsRw24Fixture";

type SourceTriple = readonly [number, number, number];

interface StopRemotePlayerTick {
  readonly dt: number;
  readonly location: SourceTriple;
  readonly rotation: SourceTriple;
  readonly desiredRotation: SourceTriple;
  readonly velocity: SourceTriple;
  readonly acceleration: SourceTriple;
  readonly clip: string;
  readonly frame: number;
}

interface StopRemotePlayerCall {
  readonly call: string;
  readonly args: SourceTriple | null;
  readonly location: SourceTriple;
  readonly velocity: SourceTriple;
  readonly acceleration: SourceTriple;
  readonly rotation: SourceTriple;
  readonly desiredRotation: SourceTriple;
}

interface StopRemotePlayerCase {
  readonly case: string;
  readonly controllerClass: string;
  readonly packet: { readonly location: SourceTriple; readonly heading: number };
  readonly pawnBefore: SourceTriple;
  readonly yawBefore: number;
  readonly distanceFeetToPacket: number;
  readonly farMoveActorCalled: boolean;
  readonly calls: readonly StopRemotePlayerCall[];
  readonly ticksBefore: readonly StopRemotePlayerTick[];
  readonly ticksAfter: readonly StopRemotePlayerTick[];
}

const stopRemotePlayerCases = (JSON.parse(pinnedMovementFollowupsRw24FixtureText("stop-remote-player.json")) as { cases: readonly StopRemotePlayerCase[] }).cases;
const remotePlayerId = "remote-player";
const npcId = "npc-monster";
const frameSeconds = 1 / 60;
const runUpFrames = 60;
const turnUpFrames = 12;
const runUpDistance = 600;
const goalDistance = 1500;
const tweenDigits = 2;
const locationTolerance = 0.005;
const headingUnitsPerRadian = 32768 / Math.PI;
const mFighterRunFamilies = memoizedAnimationFamilyClipsOrFailure(packageWithAnimationFamilies(animationFamiliesDocument(servedMFighterRunAndWaitReferences)));

const yawOf = (rotation: SourceTriple) => rotation[1];
const headingAlong = (direction: SourcePosition) => headingTowards({ x: 0, y: 0, z: 0 }, direction);
const isZero = (vector: SourceTriple) => vector.every(component => component === 0);
const differenceOf = (left: SourceTriple, right: SourceTriple): SourceTriple => [left[0] - right[0], left[1] - right[1], left[2] - right[2]];
const tripleOf = (position: SourcePosition): SourceTriple => [position.x, position.y, position.z];
const callNamed = (stopCase: StopRemotePlayerCase, call: string) => stopCase.calls.find(row => row.call === call)!;
const largestShiftGap = (portShift: SourceTriple, nativeShift: SourceTriple, axisCount: number) =>
  Math.max(...differenceOf(portShift, nativeShift).slice(0, axisCount).map(Math.abs));

const runMoveOf = (origin: SourcePosition, destination: SourcePosition, entityId = remotePlayerId): WorldEvent => ({
  type: "move", entityId, origin, destination, moveType: pawnRules.pawn.runMoveType,
  speeds: { walk: 40, run: 120, nonAttackSpeedRate: 1 }, collision: { radius: 9, height: syntheticPawnHalfHeight },
});

function nativeRunDirectionOf(stopCase: StopRemotePlayerCase) {
  const [velocityX, velocityY] = callNamed(stopCase, "enter OnStopMove").velocity;
  const speed = Math.hypot(velocityX, velocityY);
  return { x: velocityX / speed, y: velocityY / speed, z: 0 };
}

function nativeTurnsBeforeStop(stopCase: StopRemotePlayerCase): boolean {
  const enterStopMove = callNamed(stopCase, "enter OnStopMove");
  return yawOf(enterStopMove.rotation) !== yawOf(enterStopMove.desiredRotation);
}

function runningRemotePlayer(stopCase: StopRemotePlayerCase) {
  const level = presenterOn(flatTerrainWorld(0));
  const direction = nativeRunDirectionOf(stopCase);
  const turnsBeforeStop = nativeTurnsBeforeStop(stopCase);
  const firstRun = turnsBeforeStop ? { x: 0, y: 1 } : direction;
  level.presenter.applyEvent(runMoveOf({ x: terrainQuadCentre.x - firstRun.x * runUpDistance, y: terrainQuadCentre.y - firstRun.y * runUpDistance, z: feetZ },
    { x: terrainQuadCentre.x + firstRun.x * goalDistance, y: terrainQuadCentre.y + firstRun.y * goalDistance, z: feetZ }));
  level.advanceFrames(runUpFrames);
  if (turnsBeforeStop) {
    const { feetPosition } = pawnOf(level.presenter, remotePlayerId);
    level.presenter.applyEvent(runMoveOf(feetPosition, { x: feetPosition.x + direction.x * goalDistance, y: feetPosition.y + direction.y * goalDistance, z: feetPosition.z }));
    level.advanceFrames(turnUpFrames);
  }
  return level;
}

function waitLocomotion() {
  return createPawnLocomotionAnimation({ animationRates: undefined, families: mFighterRunFamilies, runStart: () => npcRunsFromFirstTick,
    weaponType: () => ({ status: "resolved", weaponType: servedMFighterWeaponTypes.WT_1HS }) });
}

const channelTick = (deltaSeconds: number, heading: number, clip: string | null): PawnMovementTick =>
  ({ deltaSeconds, yawRadians: heading / headingUnitsPerRadian, channel: { clip, rate: 1, completed: false, isLoadedClip: () => true } });

const clipAfter = (request: PawnChannelRequest, clip: string | null) => request.kind === "play" ? request.clip : clip;

function nativeWaitTweenSeconds(stopCase: StopRemotePlayerCase): number {
  const first = stopCase.ticksAfter[0]!, second = stopCase.ticksAfter[1]!;
  return -first.frame / ((second.frame - first.frame) / second.dt);
}

function stopPointOf(presenter: MovementPresenter, stopCase: StopRemotePlayerCase): SourcePosition {
  const nativeFeet: SourceTriple = [stopCase.pawnBefore[0], stopCase.pawnBefore[1], stopCase.pawnBefore[2] - syntheticPawnHalfHeight];
  const [x, y, z] = differenceOf(stopCase.packet.location, nativeFeet);
  const { feetPosition } = pawnOf(presenter, remotePlayerId);
  return { x: feetPosition.x + x, y: feetPosition.y + y, z: feetPosition.z + z };
}

describe(`movementPresenter runs StopMove 0x47 for a remote player as OnStopMove does (${onStopMoveRw24Source})`, () => {
  it("RW24-1 the pinned replay holds the five remote player cases with a 200 unit FarMoveActor test and a pawn height of 23", () => {
    expect(stopRemotePlayerCases.map(stopCase => stopCase.case)).toEqual(["40 behind", "40 behind, logged in", "250 behind", "40 behind, diagonal run",
      "in the middle of a turn"]);
    for (const stopCase of stopRemotePlayerCases) {
      expect(stopCase.controllerClass).toBe("Class Engine.PlayerController");
      const [x, y, z] = differenceOf(stopCase.pawnBefore, stopCase.packet.location);
      expect(Math.hypot(x, y, z - syntheticPawnHalfHeight)).toBeCloseTo(stopCase.distanceFeetToPacket, 3);
      expect(stopCase.farMoveActorCalled).toBe(stopCase.distanceFeetToPacket > ADJUST_PAWN_LOCATION_CONSTANTS.snapDistance.value);
      expect(stopCase.calls.map(row => row.call).filter(call => !call.includes("FarMoveActor"))).toEqual(["enter OnStopMove", "enter AdjustPawnLocation",
        "leave AdjustPawnLocation", "enter AController::StopMove", "leave AController::StopMove", "leave OnStopMove"]);
    }
  });

  for (const stopCase of stopRemotePlayerCases) {
    it(`RW24-1 ${stopCase.case}: AdjustPawnLocation first, then Acceleration 0 with the velocity kept, the heading ignored, and the wait at tween 0.2 on the next tick`, () => {
      const { presenter } = runningRemotePlayer(stopCase);
      const locomotion = waitLocomotion();
      let clip: string | null = null;
      for (const nativeTick of stopCase.ticksBefore) {
        presenter.advance(nativeTick.dt);
        expect(isZero(nativeTick.velocity)).toBe(false);
        clip = clipAfter(locomotion.tickMoving({ ...channelTick(nativeTick.dt, pawnOf(presenter, remotePlayerId).heading, clip), gait: "run" }), clip);
      }
      expect(clip).toBe(stopCase.ticksBefore.at(-1)!.clip);
      const beforeStop = pawnOf(presenter, remotePlayerId);
      expect(beforeStop).toMatchObject({ hasMoveGoal: true, movementAnimationBranch: "moving" });
      expect(beforeStop.heading).not.toBe(stopCase.packet.heading);
      expect(beforeStop.heading === headingAlong(nativeRunDirectionOf(stopCase))).toBe(!nativeTurnsBeforeStop(stopCase));

      const stopPoint = stopPointOf(presenter, stopCase);
      presenter.applyEvent({ type: "stop", entityId: remotePlayerId, position: stopPoint, heading: stopCase.packet.heading });

      const leaveStopMove = callNamed(stopCase, "leave OnStopMove");
      expect(isZero(leaveStopMove.acceleration)).toBe(true);
      expect(leaveStopMove.velocity).toEqual(callNamed(stopCase, "enter OnStopMove").velocity);
      expect(yawOf(leaveStopMove.rotation)).toBe(stopCase.yawBefore);
      expect(yawOf(leaveStopMove.desiredRotation)).toBe(stopCase.yawBefore);
      const atStop = pawnOf(presenter, remotePlayerId);
      expect(atStop).toMatchObject({ hasMoveGoal: false, movementAnimationBranch: "moving", heading: beforeStop.heading });
      const nativeStopShift = differenceOf(leaveStopMove.location, stopCase.pawnBefore);
      const portStopShift = differenceOf(tripleOf(atStop.location), tripleOf(beforeStop.location));
      if (stopCase.farMoveActorCalled) expect(tripleOf(atStop.feetPosition).slice(0, 2)).toEqual(tripleOf(stopPoint).slice(0, 2).map(Math.fround));
      else expect(atStop.location).toEqual(beforeStop.location);
      expect(largestShiftGap(portStopShift, nativeStopShift, 2)).toBeLessThan(locationTolerance);

      expect(nativeWaitTweenSeconds(stopCase)).toBeCloseTo(ordinaryGroundWaitTweenSeconds, tweenDigits);
      stopCase.ticksAfter.forEach((nativeTick, tickIndex) => {
        presenter.advance(nativeTick.dt);
        const afterTick = pawnOf(presenter, remotePlayerId);
        expect(isZero(nativeTick.velocity) && isZero(nativeTick.acceleration)).toBe(true);
        expect(afterTick).toMatchObject({ hasMoveGoal: false, movementAnimationBranch: "standing", heading: beforeStop.heading });
        expect(yawOf(nativeTick.rotation)).toBe(stopCase.yawBefore);
        const nativeShift = differenceOf(nativeTick.location, leaveStopMove.location);
        expect(largestShiftGap(differenceOf(tripleOf(afterTick.location), tripleOf(atStop.location)), nativeShift, 3)).toBeLessThan(locationTolerance);
        const request = locomotion.tickStationary(channelTick(nativeTick.dt, afterTick.heading, clip));
        if (tickIndex === 0) expect(request).toMatchObject({ kind: "play", clip: nativeTick.clip, pacing: { tweenSeconds: ordinaryGroundWaitTweenSeconds } });
        else expect(request.kind).not.toBe("play");
        clip = clipAfter(request, clip);
        expect(clip).toBe(nativeTick.clip);
      });
    });
  }

  it("RW24-1 a dead pawn's StopMove changes nothing: no snap, no goal cleared and no turn (OnStopMove 0x10491c9e, read in code only, q1.json unresolved[0])", () => {
    const stopCase = stopRemotePlayerCases.find(row => row.farMoveActorCalled)!;
    const { presenter } = runningRemotePlayer(stopCase);
    presenter.applyEvent({ type: "die", entityId: remotePlayerId });
    const beforeStop = pawnOf(presenter, remotePlayerId);
    presenter.applyEvent({ type: "stop", entityId: remotePlayerId, position: stopPointOf(presenter, stopCase), heading: stopCase.packet.heading });
    expect(pawnOf(presenter, remotePlayerId)).toEqual(beforeStop);
  });

  it(`an NPC stopped in the middle of a turn holds the yaw the stop finds, because AController::StopMove leaves no turn target (${npcStopMoveControllerTurnUnverifiedGap.name})`, () => {
    const stopCase = stopRemotePlayerCases.find(row => nativeTurnsBeforeStop(row))!;
    const { presenter, advanceFrames } = presenterOn(flatTerrainWorld(0));
    presenter.applyEvent(runMoveOf({ x: terrainQuadCentre.x, y: terrainQuadCentre.y - runUpDistance, z: feetZ },
      { x: terrainQuadCentre.x, y: terrainQuadCentre.y + goalDistance, z: feetZ }, npcId));
    advanceFrames(runUpFrames);
    const direction = nativeRunDirectionOf(stopCase);
    const { feetPosition } = pawnOf(presenter, npcId);
    presenter.applyEvent(runMoveOf(feetPosition, { x: feetPosition.x + direction.x * goalDistance, y: feetPosition.y + direction.y * goalDistance, z: feetPosition.z }, npcId));
    advanceFrames(turnUpFrames);
    const beforeStop = pawnOf(presenter, npcId);
    expect(beforeStop.heading).not.toBe(headingAlong(direction));
    presenter.applyEvent({ type: "stop", entityId: npcId, position: beforeStop.feetPosition, heading: stopCase.packet.heading });
    advanceFrames(runUpFrames);
    expect(pawnOf(presenter, npcId)).toMatchObject({ hasMoveGoal: false, movementAnimationBranch: "standing", heading: beforeStop.heading });
  });
});

describe("movementPresenter keeps the local player stop named by local-player-stop-move-extras-unported", () => {
  it("a stop record of the local player keeps its feet, as AdjustPawnLocation returns for the own pawn, and still takes the record heading the sandbox sends", () => {
    const { presenter, advanceFrames } = presenterOn(boxVolumeWorld([floorSlab(0)]));
    presenter.applyEvent(runMoveOf({ x: 0, y: 0, z: feetZ }, { x: 0, y: goalDistance, z: feetZ }, localPlayerId));
    advanceFrames(runUpFrames);
    const running = pawnOf(presenter, localPlayerId);
    presenter.applyEvent({ type: "stop", entityId: localPlayerId, position: { x: 0, y: running.feetPosition.y - 250, z: feetZ }, heading: 49152 });
    expect(pawnOf(presenter, localPlayerId)).toMatchObject({ location: running.location, hasMoveGoal: false, heading: 49152 });
  });
});
