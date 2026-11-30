import { vectorRotation } from "../../../../environment/model/lightmapRebuild/rotatorVector";
import type { Vector3 } from "../../../../shared/math/vector3";
import type { MovementNativeRules } from "./movementRules";

const headingUnitsPerTurn = 65536;
const headingUnitsPerHalfTurn = 32768;
const headingMask = headingUnitsPerTurn - 1;
export const skillCastYawRate = 327680;

export function headingOfDirection(direction: Vector3): number {
  return Math.round(Math.atan2(direction.y, direction.x) * headingUnitsPerHalfTurn / Math.PI) & headingMask;
}

export function normalYawRate(isLocalPlayer: boolean, rules: MovementNativeRules): number {
  return isLocalPlayer ? rules.pawn.localPlayerYawRate : rules.pawn.otherPawnYawRate;
}

export function yawStepForTick(tickSeconds: number, isLocalPlayer: boolean, yawRate: number): number {
  return isLocalPlayer ? Math.round(yawRate * tickSeconds) : Math.trunc(yawRate * tickSeconds);
}

export function headingTowards(from: Vector3, to: Vector3): number {
  return vectorRotation([Math.fround(to.x - from.x), Math.fround(to.y - from.y), Math.fround(to.z - from.z)]).yaw & headingMask;
}

export function turnYawTowards(yaw: number, targetHeading: number, maximumStep: number): number {
  const shorterTurn = ((targetHeading - yaw + headingUnitsPerHalfTurn) & headingMask) - headingUnitsPerHalfTurn;
  const step = Math.sign(shorterTurn) * Math.min(Math.abs(shorterTurn), maximumStep);
  return (yaw + step) & headingMask;
}
