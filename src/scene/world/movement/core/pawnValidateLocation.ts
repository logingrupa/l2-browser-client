import type { Vector3 } from "../../../../shared/math/vector3";
import { float32Distance2D, PAWN_CATCH_UP_CONSTANTS, validateLocationMediumSpeed, ZERO_CATCH_UP_TERM, type PawnSpeedAtPacket } from "./pawnCatchUpTerm";
import { pawnMoveGoalFrom, speedEnvironmentByMode, type PawnSimulation } from "./pawnPhysics";
import type { PawnRunStart } from "./pawnRunStart";
import { currentPawnBaseSpeed, type PawnSpeeds } from "./pawnVelocity";

export interface PawnValidateLocationGate {
  readonly waitTypeIsStanding: boolean | null;
  readonly holdsNativeAction: boolean;
}

export interface PawnKeptMoveSpeeds {
  readonly speeds: PawnSpeeds;
  readonly runs: boolean;
}

export interface RemoteValidateLocationQuery {
  readonly simulation: PawnSimulation;
  readonly serverPoint: Vector3;
  readonly serverCentre: Vector3;
  readonly keptMoveSpeeds: PawnKeptMoveSpeeds | null;
  readonly holdsNativeAction: boolean;
  readonly runStart: PawnRunStart;
}

export type RemoteValidateLocationOutcome =
  | { readonly kind: "catches-up" | "walks-to-server"; readonly simulation: PawnSimulation }
  | { readonly kind: "kept" | "holds-native-action" | "idle-speed-unserved" | "traces-ground" };

export function pawnSpeedAtPacket(simulation: PawnSimulation, moveSpeeds: PawnKeptMoveSpeeds, runStart: PawnRunStart): PawnSpeedAtPacket | null {
  const baseSpeed = currentPawnBaseSpeed({ speeds: moveSpeeds.speeds, environment: speedEnvironmentByMode[simulation.body.mode], runs: moveSpeeds.runs,
    moveTimerSeconds: simulation.moveTimerSeconds, runStart });
  const moveMultiplier = moveSpeeds.speeds.nonAttackSpeedRate;
  return typeof baseSpeed === "string" || moveMultiplier === null ? null : { baseSpeed, moveMultiplier };
}

function movingPawnCatchUp(query: RemoteValidateLocationQuery): PawnSimulation {
  const { simulation, serverPoint, runStart } = query;
  const { goal, catchUp, body } = simulation;
  if (goal === null) throw new Error("A moving pawn's ValidateLocation needs its move goal.");
  const term = { ...catchUp.term, remainingSeconds: PAWN_CATCH_UP_CONSTANTS.validateLocationMoveSeconds.value };
  const packetSpeed = pawnSpeedAtPacket(simulation, goal, runStart);
  if (packetSpeed === null) return { ...simulation, catchUp: { ...catchUp, term } };
  const speed = validateLocationMediumSpeed({ destination: goal.destination, location: body.location, server: serverPoint, ...packetSpeed });
  return { ...simulation, catchUp: { ...catchUp, term, mediumSpeedOverride: { environment: speedEnvironmentByMode[body.mode], speed } } };
}

function idlePawnWalkToServer(query: RemoteValidateLocationQuery, keptMoveSpeeds: PawnKeptMoveSpeeds): RemoteValidateLocationOutcome {
  const { simulation, serverCentre, runStart } = query;
  const packetSpeed = pawnSpeedAtPacket(simulation, keptMoveSpeeds, runStart);
  const goal = pawnMoveGoalFrom(simulation.body.location, { destination: serverCentre, offset: 0, runs: keptMoveSpeeds.runs, speeds: keptMoveSpeeds.speeds });
  if (packetSpeed === null) return { kind: "walks-to-server", simulation: { ...simulation, goal, catchUp: { ...simulation.catchUp, term: ZERO_CATCH_UP_TERM } } };
  const speed = Math.fround(packetSpeed.moveMultiplier * packetSpeed.baseSpeed);
  const catchUp = { ...simulation.catchUp, term: ZERO_CATCH_UP_TERM, mediumSpeedOverride: { environment: speedEnvironmentByMode[simulation.body.mode], speed } };
  return { kind: "walks-to-server", simulation: { ...simulation, goal: packetSpeed.baseSpeed <= 0 ? null : goal, catchUp } };
}

export function validateLocationOfRemotePawn(query: RemoteValidateLocationQuery): RemoteValidateLocationOutcome {
  const { simulation, serverPoint, keptMoveSpeeds } = query;
  if (simulation.goal !== null) return { kind: "catches-up", simulation: movingPawnCatchUp(query) };
  if (query.holdsNativeAction) return { kind: "holds-native-action" };
  const { validateLocationIdleDistance, validateLocationTraceDistance } = PAWN_CATCH_UP_CONSTANTS;
  const distance = float32Distance2D(simulation.body.location, serverPoint);
  if (distance <= validateLocationIdleDistance.value) return { kind: "kept" };
  if (distance >= validateLocationTraceDistance.value) return { kind: "traces-ground" };
  return keptMoveSpeeds === null ? { kind: "idle-speed-unserved" } : idlePawnWalkToServer(query, keptMoveSpeeds);
}
