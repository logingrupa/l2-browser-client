import type { Vector3 } from "../../../../shared/math/vector3";
import { isPawnInWater, ZERO_VELOCITY, type PawnBody, type PawnPhysicsContext, type PawnPhysicsMode, type PawnStepResult } from "./pawnBody";
import { fallPawn } from "./pawnFalling";
import { flyPawn } from "./pawnFlying";
import { headingTowards, moveFocalPoint, normalYawRate, skillCastYawRate, turnYawTowards, yawStepForTick } from "./pawnRotation";
import type { PawnRunStart } from "./pawnRunStart";
import { calculatePawnVelocity, currentPawnSpeed, hasPawnArrived, type PawnSpeedEnvironment, type PawnSpeedGap, type PawnSpeeds } from "./pawnVelocity";
import { catchUpAfterPawnTick, type PawnCatchUpState } from "./pawnCatchUpTerm";
import { swimPawn } from "./pawnSwimming";
import { walkPawn } from "./pawnWalking";

interface PawnMoveRequest {
  readonly destination: Vector3;
  readonly offset: number;
  readonly runs: boolean;
  readonly speeds: PawnSpeeds;
}

export interface PawnMoveGoal extends PawnMoveRequest {
  readonly focalPoint: Vector3;
}

export function pawnMoveGoalFrom(location: Vector3, request: PawnMoveRequest): PawnMoveGoal {
  return { ...request, focalPoint: moveFocalPoint(location, request.destination) };
}

export interface PawnTraits {
  readonly isLocalPlayer: boolean;
  readonly runStart: PawnRunStart;
  readonly flies: boolean;
}

export interface PawnSkillCastTurn {
  readonly desiredYaw: number | null;
}

export interface PawnSimulation {
  readonly body: PawnBody;
  readonly yaw: number;
  readonly desiredYaw: number | null;
  readonly skillCastTurn: PawnSkillCastTurn | null;
  readonly goal: PawnMoveGoal | null;
  readonly moveTimerSeconds: number;
  readonly speedGap: PawnSpeedGap | null;
  readonly catchUp: PawnCatchUpState;
}

export const speedEnvironmentByMode: Readonly<Record<PawnPhysicsMode, PawnSpeedEnvironment>> = {
  walking: "ground", falling: "ground", swimming: "water", flying: "air",
};

function resolvePawnMode(context: PawnPhysicsContext, body: PawnBody, traits: PawnTraits): PawnPhysicsMode {
  if (traits.flies) return "flying";
  if (body.mode === "flying") return "falling";
  if (body.mode !== "swimming" && isPawnInWater(context, body.location)) return "swimming";
  return body.mode;
}

function stepPawnMode(context: PawnPhysicsContext, body: PawnBody, desiredVelocity: Vector3, tickSeconds: number, traits: PawnTraits): PawnStepResult {
  switch (body.mode) {
    case "walking": return walkPawn(context, body, desiredVelocity, tickSeconds, traits.isLocalPlayer);
    case "falling": return fallPawn(context, body, tickSeconds);
    case "swimming": return swimPawn(context, body, desiredVelocity, tickSeconds);
    case "flying": return flyPawn(context, body, desiredVelocity, tickSeconds);
  }
}

function runPawnMode(context: PawnPhysicsContext, body: PawnBody, desiredVelocity: Vector3, tickSeconds: number, traits: PawnTraits, nestedCalls: number): PawnBody {
  const step = stepPawnMode(context, body, desiredVelocity, tickSeconds, traits);
  const { minimumTick, maximumNested } = context.rules.pawn.substeps;
  const continuesInNewMode = step.body.mode !== body.mode && step.unusedSeconds >= minimumTick && nestedCalls < maximumNested;
  return continuesInNewMode ? runPawnMode(context, step.body, desiredVelocity, step.unusedSeconds, traits, nestedCalls + 1) : step.body;
}

function facesFocalPoint(location: Vector3, focalPoint: Vector3): boolean {
  return location.x !== focalPoint.x || location.y !== focalPoint.y;
}

function desiredYawOfTick(simulation: PawnSimulation, location: Vector3): number | null {
  const { goal, skillCastTurn } = simulation;
  if (goal !== null && facesFocalPoint(location, goal.focalPoint)) return headingTowards(location, goal.focalPoint);
  return skillCastTurn?.desiredYaw ?? simulation.desiredYaw;
}

function mediumSpeedOfTick(simulation: PawnSimulation, goal: PawnMoveGoal, environment: PawnSpeedEnvironment, traits: PawnTraits,
  frameMoveTimerSeconds: number): number | PawnSpeedGap {
  const { mediumSpeedOverride, rebuiltSpeed } = simulation.catchUp;
  if (mediumSpeedOverride !== null && mediumSpeedOverride.environment === environment) return mediumSpeedOverride.speed;
  return currentPawnSpeed({
    speeds: goal.speeds, environment, runs: goal.runs, moveTimerSeconds: frameMoveTimerSeconds, runStart: traits.runStart, catchUpSpeed: rebuiltSpeed,
  });
}

function advanceOneTick(context: PawnPhysicsContext, simulation: PawnSimulation, traits: PawnTraits, tickSeconds: number,
  frameMoveTimerSeconds: number): PawnSimulation {
  const { goal } = simulation;
  const mode = resolvePawnMode(context, simulation.body, traits);
  const body: PawnBody = mode === simulation.body.mode ? simulation.body : { ...simulation.body, mode, floor: null, restsInFloorBand: false };
  const environment = speedEnvironmentByMode[body.mode];
  const measuresVertical = environment !== "ground";
  const moveTimerSeconds = goal === null ? 0 : Math.fround(simulation.moveTimerSeconds + tickSeconds);
  const speed = goal === null ? 0 : mediumSpeedOfTick(simulation, goal, environment, traits, frameMoveTimerSeconds);
  if (typeof speed === "string") return { ...simulation, speedGap: speed };
  const desiredVelocity = goal === null ? ZERO_VELOCITY : calculatePawnVelocity({
    location: body.location, destination: goal.destination, offset: goal.offset, speed, tickSeconds, measuresVertical,
  });
  const movedBody = runPawnMode(context, body, desiredVelocity, tickSeconds, traits, 0);
  const hasArrived = goal !== null && hasPawnArrived({ location: movedBody.location, destination: goal.destination, offset: goal.offset, measuresVertical }, context.rules);
  const { skillCastTurn } = simulation;
  const desiredYaw = desiredYawOfTick(simulation, body.location);
  const yawRate = skillCastTurn === null ? normalYawRate(traits.isLocalPlayer, context.rules) : skillCastYawRate;
  const yaw = desiredYaw === null ? simulation.yaw : turnYawTowards(simulation.yaw, desiredYaw, yawStepForTick(tickSeconds, traits.isLocalPlayer, yawRate));
  return { body: movedBody, yaw, desiredYaw, skillCastTurn, goal: hasArrived ? null : goal, moveTimerSeconds: hasArrived ? 0 : moveTimerSeconds, speedGap: null,
    catchUp: simulation.catchUp };
}

export function advancePawnSimulation(context: PawnPhysicsContext, simulation: PawnSimulation, traits: PawnTraits, frameSeconds: number): PawnSimulation {
  const { frameCap, maximumIterations, maximumTick } = context.rules.pawn.substeps;
  const pawnTickSeconds = Math.min(frameSeconds, frameCap);
  let remainingSeconds = pawnTickSeconds, current = simulation;
  for (let iteration = 0; remainingSeconds > 0 && iteration < maximumIterations; iteration += 1) {
    const tickSeconds = current.body.mode === "walking" || remainingSeconds <= maximumTick ? remainingSeconds : Math.min(maximumTick, remainingSeconds / 2);
    current = advanceOneTick(context, current, traits, tickSeconds, simulation.moveTimerSeconds);
    if (current.speedGap !== null) return current;
    remainingSeconds -= tickSeconds;
  }
  return { ...current, catchUp: catchUpAfterPawnTick(current.catchUp, pawnTickSeconds) };
}
