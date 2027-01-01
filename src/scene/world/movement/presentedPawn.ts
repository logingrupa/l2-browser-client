import type { Vector3 } from "../../../shared/math/vector3";
import type { SourcePosition } from "../../../world/sourceFrame";
import type { CollisionPrimitive } from "./core/collisionTrace";
import {
  terrainWindowCellNotRequiredPrefix, terrainWindowNeighbourDetachedPrefix, terrainWindowNeighbourPendingPrefix, terrainWindowNeighbourUnavailablePrefix,
  type CollisionHoldReadiness, type CollisionReadiness,
} from "./core/collisionWorld";
import type { PawnPhysicsMode } from "./core/pawnBody";
import type { GroundTraceServerPoint } from "./core/adjustPawnLocationToServerPoint";
import type { PawnSimulation } from "./core/pawnPhysics";
import type { PawnCatchUpTerm } from "./core/pawnCatchUpTerm";
import type { PawnKeptMoveSpeeds } from "./core/pawnValidateLocation";
import { movementAnimationBranchOfBody, type PawnMovementAnimationBranch } from "./core/pawnMovementAnimationBranch";
import type { PawnSpeedGap } from "./core/pawnVelocity";
import { INITIAL_POSITION_REPORT_STATE, type PositionReportState } from "./core/positionReports";

export type MovementHeldReason = "collision-not-ready" | "collision-cell-absent" | PawnSpeedGap

  | `${typeof terrainWindowNeighbourPendingPrefix}${string}` | `${typeof terrainWindowCellNotRequiredPrefix}${string}`;



export interface MovementFloorMiss {

  readonly location: Vector3;

  readonly terrainWindowOrigin: { readonly x: number; readonly y: number } | null;

}



export interface MovementPawnInspection {

  readonly entityId: string;

  readonly location: Vector3;

  readonly feetPosition: SourcePosition;

  readonly collisionRadius: number;

  readonly heading: number;

  readonly mode: PawnPhysicsMode;

  readonly floor: CollisionPrimitive | null;

  readonly hasMoveGoal: boolean;

  readonly catchUpTerm: PawnCatchUpTerm;

  readonly movementAnimationBranch: PawnMovementAnimationBranch;

  readonly heldReason: MovementHeldReason | null;

  readonly readiness: CollisionReadiness | null;

  readonly lastFloorMiss: MovementFloorMiss | null;

}



export interface MovementPresenterInspection {

  readonly pawns: readonly MovementPawnInspection[];

}



export interface MovementFloorHit {

  readonly primitiveKind: CollisionPrimitive["kind"];

  readonly cellId: string | null;

}



export interface MovementBlockingHit extends MovementFloorHit {

  readonly distanceSourceUnits: number;

}



export type MovementMoveResult =

  | { readonly kind: "advanced"; readonly hasGoal: boolean; readonly movedSourceUnits: number }

  | { readonly kind: "held"; readonly heldReason: MovementHeldReason }

  | { readonly kind: "cannot-move"; readonly blockingHit: MovementBlockingHit | null };



export interface MovementWalkTrace {

  readonly physicsMode: PawnPhysicsMode;

  readonly floorHit: MovementFloorHit | null;

  readonly lastMoveResult: MovementMoveResult | null;

  readonly fallStartPosition: SourcePosition | null;

  readonly endPosition: SourcePosition;

  readonly restsOnLevelBottom: boolean;

  readonly residentCellIds: readonly string[];

}



export interface MovementSourceCylinder {

  readonly location: SourcePosition;

  readonly collisionRadiusUnits: number;

  readonly yawUnits: number;

}



export interface PresentedPawn {

  readonly simulation: PawnSimulation;

  readonly reports: PositionReportState;

  readonly heldReason: MovementHeldReason | null;

  readonly lastMoveResult: MovementMoveResult | null;

  readonly fallStartPosition: SourcePosition | null;

  readonly unplacedSpawnPosition: SourcePosition | null;

  readonly pendingServerPoint: GroundTraceServerPoint | null;

  readonly readiness: CollisionReadiness | null;

  readonly lastFloorMiss: MovementFloorMiss | null;

  readonly keptMoveSpeeds: PawnKeptMoveSpeeds | null;

}

const fallsWhereNeighbourTerrainIsAbsent = (readiness: Exclude<CollisionReadiness, "ready">): readiness is Exclude<CollisionReadiness, "ready" | CollisionHoldReadiness> =>

  readiness.startsWith(terrainWindowNeighbourDetachedPrefix) || readiness.startsWith(terrainWindowNeighbourUnavailablePrefix);



export function heldReasonOfReadiness(readiness: CollisionReadiness): MovementHeldReason | null {

  if (readiness === "ready" || fallsWhereNeighbourTerrainIsAbsent(readiness)) return null;

  if (readiness === "cell-not-resident") return "collision-not-ready";

  if (readiness === "no-collision-cell") return "collision-cell-absent";

  return readiness;

}



const distanceBetween = (left: Vector3, right: Vector3) => Math.hypot(left.x - right.x, left.y - right.y, left.z - right.z);



export const holdPawn = (pawn: PresentedPawn, heldReason: MovementHeldReason): PresentedPawn => ({

  ...pawn, reports: { ...pawn.reports, progressAnchor: null }, heldReason, lastMoveResult: { kind: "held", heldReason },

});



export function advancedMoveResult(previous: PresentedPawn, advanced: PresentedPawn): MovementMoveResult | null {

  const hasGoal = previous.simulation.goal !== null;

  const movedSourceUnits = distanceBetween(previous.simulation.body.location, advanced.simulation.body.location);

  return hasGoal || movedSourceUnits > 0 ? { kind: "advanced", hasGoal, movedSourceUnits } : previous.lastMoveResult;

}



export const floorHitOf = (floor: CollisionPrimitive | null): MovementFloorHit | null =>

  floor === null ? null : { primitiveKind: floor.kind, cellId: "cellId" in floor ? floor.cellId : null };

export const presentedPawn = (simulation: PawnSimulation, unplacedSpawnPosition: SourcePosition | null, keptMoveSpeeds: PawnKeptMoveSpeeds | null): PresentedPawn => ({
  simulation, reports: INITIAL_POSITION_REPORT_STATE, heldReason: null, lastMoveResult: null, fallStartPosition: null, unplacedSpawnPosition,
  pendingServerPoint: null, readiness: null, lastFloorMiss: null, keptMoveSpeeds,
});

export const pawnInspectionOf = (entityId: string, pawn: PresentedPawn, feetPosition: SourcePosition): MovementPawnInspection => ({
  entityId, location: pawn.simulation.body.location, feetPosition, collisionRadius: pawn.simulation.body.collisionRadius, heading: pawn.simulation.yaw,
  mode: pawn.simulation.body.mode, floor: pawn.simulation.body.floor, hasMoveGoal: pawn.simulation.goal !== null, catchUpTerm: pawn.simulation.catchUp.term,
  movementAnimationBranch: movementAnimationBranchOfBody(pawn.simulation.body), heldReason: pawn.heldReason, readiness: pawn.readiness, lastFloorMiss: pawn.lastFloorMiss,
});

export function sourceCylinderOf(pawn: PresentedPawn): MovementSourceCylinder {
  const { body, yaw } = pawn.simulation;
  return { location: { x: body.location.x, y: body.location.y, z: body.location.z }, collisionRadiusUnits: body.collisionRadius, yawUnits: yaw };
}
