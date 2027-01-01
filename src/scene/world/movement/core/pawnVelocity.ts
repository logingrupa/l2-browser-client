import { float32Vector, type Vector3 } from "../../../../shared/math/vector3";
import { ZERO_VELOCITY } from "./pawnBody";
import type { MovementNativeRules } from "./movementRules";
import { chargrpWalkAnimFrameUnservedGapName, pawnRunPhaseAt, type ChargrpWalkAnimFrameUnservedGapName, type PawnRunStart } from "./pawnRunStart";

export interface PawnSpeeds {
  readonly walk: number;
  readonly run: number;
  readonly swimWalk: number | null;
  readonly swimRun: number | null;
  readonly flyWalk: number | null;
  readonly flyRun: number | null;
  readonly nonAttackSpeedRate: number | null;
}

export type PawnSpeedEnvironment = "ground" | "water" | "air";
export const moveMultiplierUnservedGapName = "move-multiplier-unserved";
export type PawnSpeedGap = "speed-unresolved" | typeof moveMultiplierUnservedGapName | ChargrpWalkAnimFrameUnservedGapName;

export interface PawnSpeedQuery {
  readonly speeds: PawnSpeeds;
  readonly environment: PawnSpeedEnvironment;
  readonly runs: boolean;
  readonly moveTimerSeconds: number;
  readonly runStart: PawnRunStart;
}

export interface PawnMediumSpeedQuery extends PawnSpeedQuery {
  readonly catchUpSpeed: number;
}

export interface PawnVelocityQuery {
  readonly location: Vector3;
  readonly destination: Vector3;
  readonly offset: number;
  readonly speed: number;
  readonly tickSeconds: number;
  readonly measuresVertical: boolean;
}

export interface PawnArrivalQuery {
  readonly location: Vector3;
  readonly destination: Vector3;
  readonly offset: number;
  readonly measuresVertical: boolean;
}

function walkAndRunSpeeds(speeds: PawnSpeeds, environment: PawnSpeedEnvironment): readonly [number | null, number | null] {
  if (environment === "water") return [speeds.swimWalk, speeds.swimRun];
  if (environment === "air") return [speeds.flyWalk, speeds.flyRun];
  return [speeds.walk, speeds.run];
}

function speedPhase(query: PawnSpeedQuery): "walk" | "run" | ChargrpWalkAnimFrameUnservedGapName {
  if (!query.runs) return "walk";
  if (query.environment !== "ground") return "run";
  const runPhase = pawnRunPhaseAt(query.runStart, query.moveTimerSeconds);
  if (runPhase === "unserved") return chargrpWalkAnimFrameUnservedGapName;
  return runPhase === "running" ? "run" : "walk";
}

function speedOfPhase(query: PawnSpeedQuery): number | null | ChargrpWalkAnimFrameUnservedGapName {
  const phase = speedPhase(query);
  if (phase !== "walk" && phase !== "run") return phase;
  const [walkSpeed, runSpeed] = walkAndRunSpeeds(query.speeds, query.environment);
  return phase === "run" ? runSpeed : walkSpeed;
}

export function currentPawnBaseSpeed(query: PawnSpeedQuery): number | PawnSpeedGap {
  const speed = speedOfPhase(query);
  return speed === null ? "speed-unresolved" : speed;
}

export function currentPawnSpeed(query: PawnMediumSpeedQuery): number | PawnSpeedGap {
  const speed = speedOfPhase(query);
  if (typeof speed === "string") return speed;
  const { nonAttackSpeedRate } = query.speeds;
  if (nonAttackSpeedRate === null) return moveMultiplierUnservedGapName;
  return speed === null ? "speed-unresolved" : Math.fround(speed * nonAttackSpeedRate + query.catchUpSpeed);
}

function offsetToDestination(location: Vector3, destination: Vector3, measuresVertical: boolean): Vector3 {
  return { x: destination.x - location.x, y: destination.y - location.y, z: measuresVertical ? destination.z - location.z : 0 };
}

const lengthOf = (vector: Vector3) => Math.hypot(vector.x, vector.y, vector.z);

export function calculatePawnVelocity(query: PawnVelocityQuery): Vector3 {
  const towardDestination = offsetToDestination(query.location, query.destination, query.measuresVertical);
  const distance = lengthOf(towardDestination);
  if (distance === 0) return ZERO_VELOCITY;
  const reach = Math.max(0, distance - query.offset);
  const magnitude = Math.abs(query.speed) * query.tickSeconds > reach ? reach / query.tickSeconds : query.speed;
  return float32Vector({
    x: towardDestination.x / distance * magnitude, y: towardDestination.y / distance * magnitude, z: towardDestination.z / distance * magnitude,
  });
}

export function hasPawnArrived(query: PawnArrivalQuery, rules: MovementNativeRules): boolean {
  return lengthOf(offsetToDestination(query.location, query.destination, query.measuresVertical)) <= query.offset + rules.pawn.arrivalSlack;
}
