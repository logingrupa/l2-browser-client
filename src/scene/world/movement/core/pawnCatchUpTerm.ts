import { confirmedInterludeConstantRow } from "../../../../shared/referenceConstant";
import type { Vector3 } from "../../../../shared/math/vector3";
import type { PawnSpeedEnvironment } from "./pawnVelocity";

export interface PawnCatchUpTerm {
  readonly remainingSeconds: number;
  readonly speed: number;
}

export interface PawnMediumSpeedOverride {
  readonly environment: PawnSpeedEnvironment;
  readonly speed: number;
}

export interface PawnCatchUpState {
  readonly term: PawnCatchUpTerm;
  readonly rebuiltSpeed: number;
  readonly mediumSpeedOverride: PawnMediumSpeedOverride | null;
}

export interface PawnSpeedAtPacket {
  readonly baseSpeed: number;
  readonly moveMultiplier: number;
}

export interface AddMoveToQuery extends PawnSpeedAtPacket {
  readonly server: Vector3;
  readonly target: Vector3;
  readonly location: Vector3;
}

export interface ValidateLocationMediumSpeedQuery extends PawnSpeedAtPacket {
  readonly destination: Vector3;
  readonly location: Vector3;
  readonly server: Vector3;
}

export const catchUpTermDelivery = "rea-deliveries/20261231-wait-movement-rw13 (manifest af1319ef) RW13-7 q7.json 683efb84 and "
  + "rea-deliveries/20261231-wait-movement-rw16 (manifest 1f836275) RW16-5 q5.json 6e313e5d, RW16-6 q6.json b89c6884, Engine.dll 4dd2f63c";

const validateLocationTraceDropDecode = "rea-deliveries/20261231-wait-movement-rw13 (manifest af1319ef) RW13-8 q8.json b4864ea8";

export const pawnCatchUpTermSource =`${catchUpTermDelivery}: AController::AddMoveTo 0x1056c2a0, called from OnMoveToLocation 0x104942f6 after `
  + "the remote AdjustPawnLocation, stores s = GetCurSpeed(-1) without the multiplier and sets T = V = 0 when s <= 0; L = dist2D(target, server) and "
  + "p = dist2D(target, Location) through 0x1048e290 are stored f32, L <= 0 or m (+0x6b4) <= 0 sets T = V = 0, else T (+0x6d0) = f32(L / s * m) "
  + "and V (+0x6d4) = f32(f32(p - L) / T) (0x1056c304). The pawn tick 0x105d404f to 0x105d40bb runs once per actor tick, not per physics step: "
  + "with GIsL2NetLogin, a controller and T != 0 it stores T - DeltaSeconds and clears T and V together at T <= 0, then rebuilds +0x1550, +0x1554 "
  + "and +0x1558 as GetCurSpeed(0, 1, 2) * m + V, also after arrival, and the next tick's physics reads them, so a new term first moves the pawn "
  + "on the second tick (live rows 6712 and 6713: velocity -40.04 with T 4.4968, then -48.94). CalcVelocity 0x10639950 sets Velocity = "
  + "Normal(Acceleration) * speed with no sign test, so a negative speed walks away from the target, and replaces it by d / dt only when "
  + "|Velocity| * dt > |d| (RW16-5: 62.5 units away in 4.375 s at m 0.5, server 150 behind). OnValidateLocation 0x1048f050 writes T = 3.0 "
  + "(f32 0x108822fc) and, for a pawn in a MoveTo, one medium speed f32((dist2D(Destination, Location) - dist2D(Destination, server)) / T + "
  + "m * s) that the next rebuild replaces (live 133.3861 for one tick, rows 8599 and 8600).";

export const PAWN_CATCH_UP_CONSTANTS = {
  validateLocationMoveSeconds: confirmedInterludeConstantRow("validate-location.move-seconds", 3,
    `${catchUpTermDelivery} at 0x1048f143 and 0x1048f23b: fld dword ptr [0x108822fc] (the float 3.0), fstp T +0x6d0, then fdiv dword ptr T for the medium speed`),
  validateLocationIdleDistance: confirmedInterludeConstantRow("validate-location.idle-distance", 2,
    `${catchUpTermDelivery} at 0x1048f2b2: e = f32(dist2D(Location, server)), fcom qword ptr [0x1085b788] (the double 2.0), test ah 0x41, nothing happens when e <= 2`),
  validateLocationTraceDistance: confirmedInterludeConstantRow("validate-location.trace-distance", 200,
    `${catchUpTermDelivery} at 0x1048f2b2 and 0x1048f3bd: fld qword ptr [0x1089de88] (the double 200.0) against e, the ground trace runs when e >= 200`),
  validateLocationTraceDrop: confirmedInterludeConstantRow("validate-location.trace-drop", 10,
    `${catchUpTermDelivery} at 0x1048f3f6: the inline trace bottom is fsub qword ptr [0x1089de78] from server z, not AdjustPawnLocation's 30; `
    + `${validateLocationTraceDropDecode} decodes 0x1089de78 as bytes 0000000000002440, the double 10.0`),
} as const;

export const ZERO_CATCH_UP_TERM: PawnCatchUpTerm = { remainingSeconds: 0, speed: 0 };
export const INITIAL_PAWN_CATCH_UP: PawnCatchUpState = { term: ZERO_CATCH_UP_TERM, rebuiltSpeed: 0, mediumSpeedOverride: null };

export const float32Distance2D = (left: Vector3, right: Vector3) => Math.fround(Math.hypot(right.x - left.x, right.y - left.y));

export function addMoveToCatchUpTerm(query: AddMoveToQuery): PawnCatchUpTerm {
  const { baseSpeed, moveMultiplier } = query;
  if (baseSpeed <= 0) return ZERO_CATCH_UP_TERM;
  const serverDistance = float32Distance2D(query.target, query.server);
  const ownDistance = float32Distance2D(query.target, query.location);
  if (serverDistance <= 0 || moveMultiplier <= 0) return ZERO_CATCH_UP_TERM;
  const remainingSeconds = Math.fround(serverDistance / baseSpeed * moveMultiplier);
  return { remainingSeconds, speed: Math.fround(Math.fround(ownDistance - serverDistance) / remainingSeconds) };
}

export function validateLocationMediumSpeed(query: ValidateLocationMediumSpeedQuery): number {
  const distanceDifference = Math.fround(float32Distance2D(query.destination, query.location) - float32Distance2D(query.destination, query.server));
  return Math.fround(distanceDifference / PAWN_CATCH_UP_CONSTANTS.validateLocationMoveSeconds.value + query.moveMultiplier * query.baseSpeed);
}

function countDownCatchUpTerm(term: PawnCatchUpTerm, frameSeconds: number): PawnCatchUpTerm {
  if (term.remainingSeconds === 0) return term;
  const remainingSeconds = Math.fround(term.remainingSeconds - frameSeconds);
  return remainingSeconds <= 0 ? ZERO_CATCH_UP_TERM : { ...term, remainingSeconds };
}

export function catchUpAfterPawnTick(state: PawnCatchUpState, frameSeconds: number): PawnCatchUpState {
  const term = countDownCatchUpTerm(state.term, frameSeconds);
  return { term, rebuiltSpeed: term.speed, mediumSpeedOverride: null };
}
