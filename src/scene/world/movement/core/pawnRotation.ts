import { bearingRotation } from "../../../../shared/math/vectorRotation";
import { float32Difference, float32Sum, type Vector3 } from "../../../../shared/math/vector3";
import type { MovementNativeRules } from "./movementRules";

const headingUnitsPerTurn = 65536;
const headingUnitsPerHalfTurn = 32768;
const headingMask = headingUnitsPerTurn - 1;
export const skillCastYawRate = 327680;

export const moveFacingRw24Source = "rea-deliveries/20270101-movement-followups-rw24 (manifest 176fdfc5) RW24-2 q2.json 39c564a9, Engine.dll 4dd2f63c: "
  + "APlayerController::Tick 0x105d52b1 calls APawn::rotateToward 0x10621700 each tick of a latent move, which sets DesiredRotation.Yaw to "
  + "FVector::Rotation(FocalPoint - Location) & 0xffff; MoveTo put FocalPoint at twice the way to the target (x 10036 for location 10436 and "
  + "target 10236); the physics turn 0x106345c0 moves Rotation.Yaw the short way by int(RotationRate.Yaw * dt); neither reads the velocity, "
  + "so a pawn walked away by a negative catch-up speed keeps facing its target (slow-walk-facing.json db4a7812: yaw 0 to 32767 in 86 ticks, 0.51 s)";

export function headingTowards(from: Vector3, to: Vector3): number {
  return bearingRotation(from, to).yaw & headingMask;
}

export function moveFocalPoint(location: Vector3, destination: Vector3): Vector3 {
  return float32Sum(destination, float32Difference(destination, location));
}

export function normalYawRate(isLocalPlayer: boolean, rules: MovementNativeRules): number {
  return isLocalPlayer ? rules.pawn.localPlayerYawRate : rules.pawn.otherPawnYawRate;
}

export function yawStepForTick(tickSeconds: number, isLocalPlayer: boolean, yawRate: number): number {
  return isLocalPlayer ? Math.round(yawRate * tickSeconds) : Math.trunc(yawRate * tickSeconds);
}

export function turnYawTowards(yaw: number, targetHeading: number, maximumStep: number): number {
  const shorterTurn = ((targetHeading - yaw + headingUnitsPerHalfTurn) & headingMask) - headingUnitsPerHalfTurn;
  const step = Math.sign(shorterTurn) * Math.min(Math.abs(shorterTurn), maximumStep);
  return (yaw + step) & headingMask;
}
