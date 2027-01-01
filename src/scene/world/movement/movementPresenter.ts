import { float32Vector, type Vector3 } from "../../../shared/math/vector3";
import { worldPositionToSource, worldYawToSourceHeading, type SourcePosition } from "../../../world/sourceFrame";
import type { SourceCollisionCylinder, WorldCommand, WorldEvent } from "../../../world/worldTypes";
import type { CollisionPrimitive } from "./core/collisionTrace";
import {
  terrainWindowCellNotRequiredPrefix, terrainWindowNeighbourDetachedPrefix, terrainWindowNeighbourPendingPrefix, terrainWindowNeighbourUnavailablePrefix,
  type CollisionHoldReadiness, type CollisionPointBounds, type CollisionReadiness, type CollisionWorld,
} from "./core/collisionWorld";
import { restsOnLevelBottom } from "../collisionLevelBounds";
import type { MovementNativeRules } from "./core/movementRules";
import { singleLineCheck } from "./core/lineCheck";
import { pawnExtent, ZERO_VELOCITY, type PawnBody, type PawnPhysicsContext, type PawnPhysicsMode } from "./core/pawnBody";
import {
  ADJUST_PAWN_LOCATION_CONSTANTS, adjustPawnLocationToServerPoint, groundLocationUnderServerPoint, groundTraceAdjustment, placedKeepingMotion,
  type GroundTraceServerPoint, type ServerPointAdjustment,
} from "./core/adjustPawnLocationToServerPoint";
import { advancePawnSimulation, speedEnvironmentByMode, type PawnSimulation, type PawnSkillCastTurn, type PawnTraits } from "./core/pawnPhysics";
import { addMoveToCatchUpTerm, INITIAL_PAWN_CATCH_UP, PAWN_CATCH_UP_CONSTANTS, ZERO_CATCH_UP_TERM, type PawnCatchUpTerm } from "./core/pawnCatchUpTerm";
import { validateLocationOfRemotePawn, type PawnKeptMoveSpeeds, type PawnValidateLocationGate } from "./core/pawnValidateLocation";
import { headingTowards } from "./pawnHeadingTowards";
import { placeSpawnedPawn } from "./core/pawnSpawnPlacement";
import { movementAnimationBranchOfBody, type PawnMovementAnimationBranch } from "./core/pawnMovementAnimationBranch";
import { currentPawnBaseSpeed, type PawnSpeedGap } from "./core/pawnVelocity";
import { advancePositionReports, INITIAL_POSITION_REPORT_STATE, type PositionReportState } from "./core/positionReports";
import {
  MovementPresenterError, readPawnSpeeds, requireHeading, requireMoveEvent, requirePosition, requireSpawnEvent, type MoveEvent, type SpawnEvent,
} from "./movementRecordValidation";

export type MovementIntent = Extract<WorldCommand, { readonly type: "report-position" | "cannot-move" }>;

export type MovementHeldReason = "collision-not-ready" | "collision-cell-absent" | PawnSpeedGap
  | `${typeof terrainWindowNeighbourPendingPrefix}${string}` | `${typeof terrainWindowCellNotRequiredPrefix}${string}`;

export interface MovementFloorMiss {
  readonly location: Vector3;
  readonly terrainWindowOrigin: { readonly x: number; readonly y: number } | null;
}

export interface MovementPresenterOptions {
  readonly collisionWorld: CollisionWorld;
  readonly rules: MovementNativeRules;
  readonly reportIntent: (intent: MovementIntent) => void;
  readonly pawnTraits: (entityId: string) => PawnTraits;
  readonly validateLocationGateOf: (entityId: string) => PawnValidateLocationGate;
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

export interface MovementPresenter {
  applyEvent(event: WorldEvent): void;
  advance(frameSeconds: number): void;
  stopMove(entityId: string): void;
  startSkillCastTurn(entityId: string, targetEntityId: string | null): void;
  endSkillCastTurn(entityId: string): void;
  pawnSourceCylinder(entityId: string): MovementSourceCylinder | null;
  inspection(): MovementPresenterInspection;
  walkTrace(entityId: string, levelBounds: CollisionPointBounds | null): MovementWalkTrace | null;
}

export interface MovementSourceCylinder {
  readonly location: SourcePosition;
  readonly collisionRadiusUnits: number;
  readonly yawUnits: number;
}

interface PresentedPawn {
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

function heldReasonOfReadiness(readiness: CollisionReadiness): MovementHeldReason | null {
  if (readiness === "ready" || fallsWhereNeighbourTerrainIsAbsent(readiness)) return null;
  if (readiness === "cell-not-resident") return "collision-not-ready";
  if (readiness === "no-collision-cell") return "collision-cell-absent";
  return readiness;
}

const distanceBetween = (left: Vector3, right: Vector3) => Math.hypot(left.x - right.x, left.y - right.y, left.z - right.z);

const holdPawn = (pawn: PresentedPawn, heldReason: MovementHeldReason): PresentedPawn => ({
  ...pawn, reports: { ...pawn.reports, progressAnchor: null }, heldReason, lastMoveResult: { kind: "held", heldReason },
});

function advancedMoveResult(previous: PresentedPawn, advanced: PresentedPawn): MovementMoveResult | null {
  const hasGoal = previous.simulation.goal !== null;
  const movedSourceUnits = distanceBetween(previous.simulation.body.location, advanced.simulation.body.location);
  return hasGoal || movedSourceUnits > 0 ? { kind: "advanced", hasGoal, movedSourceUnits } : previous.lastMoveResult;
}

const floorHitOf = (floor: CollisionPrimitive | null): MovementFloorHit | null =>
  floor === null ? null : { primitiveKind: floor.kind, cellId: "cellId" in floor ? floor.cellId : null };

export function createMovementPresenter(options: MovementPresenterOptions): MovementPresenter {
  const { collisionWorld, rules, reportIntent, pawnTraits, validateLocationGateOf } = options;
  const context: PawnPhysicsContext = { world: collisionWorld, rules, surroundings: {} };
  const pawnsByEntityId = new Map<string, PresentedPawn>();
  const skillCastTurnTargetByEntityId = new Map<string, string | null>();
  const deadEntityIds = new Set<string>();
  let nowSeconds = 0;

  const feetHeight = (collisionHeight: number) => rules.pawn.serverPositionIsFeet ? collisionHeight : 0;
  const centreOf = (position: SourcePosition, collisionHeight: number): Vector3 =>
    float32Vector({ x: position.x, y: position.y, z: position.z + feetHeight(collisionHeight) });
  const feetOf = (simulation: PawnSimulation): SourcePosition => {
    const { location, collisionHeight } = simulation.body;
    return { x: location.x, y: location.y, z: Math.fround(location.z - feetHeight(collisionHeight)) };
  };

  const movementIntentOf = (type: MovementIntent["type"], simulation: PawnSimulation): MovementIntent =>
    ({ type, position: feetOf(simulation), heading: simulation.yaw });
  const requirePawn = (entityId: string): PresentedPawn => {
    const pawn = pawnsByEntityId.get(entityId);
    if (pawn === undefined) throw new MovementPresenterError(`unknown entity ${entityId}.`);
    return pawn;
  };
  const replaceSimulation = (entityId: string, pawn: PresentedPawn, simulation: PawnSimulation) => {
    pawnsByEntityId.set(entityId, { ...pawn, simulation });
  };
  const replacePlacedSimulation = (entityId: string, pawn: PresentedPawn, simulation: PawnSimulation) => {
    pawnsByEntityId.set(entityId, { ...pawn, simulation, unplacedSpawnPosition: null, pendingServerPoint: null });
  };
  const placedAt = (simulation: PawnSimulation, location: Vector3): PawnSimulation => ({
    ...simulation, body: { ...simulation.body, location, velocity: ZERO_VELOCITY, floor: null, restsInFloorBand: false },
  });
  const standingBody = (location: Vector3, collision: SourceCollisionCylinder): PawnBody => ({
    location, velocity: ZERO_VELOCITY, collisionRadius: collision.radius, collisionHeight: collision.height, mode: "walking", floor: null, restsInFloorBand: false,
  });
  const presentedPawn = (simulation: PawnSimulation, unplacedSpawnPosition: SourcePosition | null, keptMoveSpeeds: PawnKeptMoveSpeeds | null): PresentedPawn => ({
    simulation, reports: INITIAL_POSITION_REPORT_STATE, heldReason: null, lastMoveResult: null, fallStartPosition: null, unplacedSpawnPosition,
    pendingServerPoint: null, readiness: null, lastFloorMiss: null, keptMoveSpeeds,
  });
  const presentedAfterAdjustment = (pawn: PresentedPawn, simulation: PawnSimulation, adjustment: ServerPointAdjustment, serverPoint: GroundTraceServerPoint): PresentedPawn => {
    if (adjustment.kind === "kept") return { ...pawn, simulation };
    const pendingServerPoint = adjustment.kind === "awaits-ground-collision" ? serverPoint : null;
    return { ...pawn, simulation: adjustment.simulation, unplacedSpawnPosition: null, pendingServerPoint };
  };
  const groundCollisionIsResident = (point: Vector3) => heldReasonOfReadiness(collisionWorld.collisionReadiness(point)) === null;

  function adjustedToServerPoint(entityId: string, pawn: PresentedPawn, simulation: PawnSimulation, serverPoint: Vector3): PresentedPawn {
    const subject = { isLocalPlayer: pawnTraits(entityId).isLocalPlayer, isDead: deadEntityIds.has(entityId) };
    const adjustment = adjustPawnLocationToServerPoint(context, simulation, serverPoint, subject, groundCollisionIsResident);
    return presentedAfterAdjustment(pawn, simulation, adjustment, { point: serverPoint, traceDrop: ADJUST_PAWN_LOCATION_CONSTANTS.traceDrop.value });
  }

  function applySpawn(event: SpawnEvent): void {
    requireSpawnEvent(event);
    const { id, position, orientationRadians } = event.entity;
    deadEntityIds.delete(id);
    if (event.collision === null) { pawnsByEntityId.delete(id); return; }
    const incomingPosition = float32Vector(worldPositionToSource(position));
    const simulation: PawnSimulation = {
      body: standingBody(centreOf(incomingPosition, event.collision.height), event.collision), yaw: worldYawToSourceHeading(orientationRadians), skillCastTurn: null,
      goal: null, moveTimerSeconds: 0, speedGap: null, catchUp: INITIAL_PAWN_CATCH_UP,
    };
    pawnsByEntityId.set(id, presentedPawn(simulation, incomingPosition, null));
  }

  function applyMove(event: MoveEvent): void {
    requireMoveEvent(event);
    const { entityId } = event;
    if (deadEntityIds.has(entityId)) return;
    const speeds = readPawnSpeeds(event);
    const collisionHeight = event.collision.height;
    const origin = centreOf(event.origin, collisionHeight);
    const runs = event.moveType === rules.pawn.runMoveType;
    const goal = { destination: centreOf(event.destination, collisionHeight), offset: event.offset ?? 0, runs, speeds };
    const existing = pawnsByEntityId.get(entityId);
    const placed = existing === undefined
      ? presentedPawn({ body: standingBody(origin, event.collision), yaw: 0, skillCastTurn: null, goal, moveTimerSeconds: 0, speedGap: null,
        catchUp: INITIAL_PAWN_CATCH_UP }, null, null)
      : placedForMove(entityId, existing, { ...existing.simulation, goal,
        body: { ...existing.simulation.body, collisionRadius: event.collision.radius, collisionHeight } }, origin, float32Vector(event.origin));
    const { simulation } = placed;
    const baseSpeed = currentPawnBaseSpeed({ speeds, environment: speedEnvironmentByMode[simulation.body.mode], runs,
      moveTimerSeconds: simulation.moveTimerSeconds, runStart: pawnTraits(entityId).runStart });
    const term = typeof baseSpeed === "string" || speeds.nonAttackSpeedRate === null ? ZERO_CATCH_UP_TERM : addMoveToCatchUpTerm({
      server: float32Vector(event.origin), target: float32Vector(event.destination), location: simulation.body.location, baseSpeed,
      moveMultiplier: speeds.nonAttackSpeedRate });
    pawnsByEntityId.set(entityId, { ...placed, simulation: { ...simulation, catchUp: { ...simulation.catchUp, term } }, keptMoveSpeeds: { speeds, runs } });
  }

  function placedForMove(entityId: string, existing: PresentedPawn, resized: PawnSimulation, origin: Vector3, serverPoint: Vector3): PresentedPawn {
    if (existing.unplacedSpawnPosition !== null) return { ...existing, simulation: placedAt(resized, origin), unplacedSpawnPosition: null, pendingServerPoint: null };
    return adjustedToServerPoint(entityId, existing, resized, serverPoint);
  }

  function applyWaitTypeLocation(entityId: string, position: SourcePosition): void {
    requirePosition(position, `entity ${entityId} wait type position`);
    const pawn = pawnsByEntityId.get(entityId);
    if (pawn !== undefined) pawnsByEntityId.set(entityId, adjustedToServerPoint(entityId, pawn, pawn.simulation, float32Vector(position)));
  }

  function applyStop(entityId: string, position: SourcePosition, heading: number): void {
    const pawn = requirePawn(entityId);
    requirePosition(position, `entity ${entityId} stop position`);
    const yaw = requireHeading(heading, entityId);
    const stopLocation = centreOf(position, pawn.simulation.body.collisionHeight);
    const snaps = !pawnTraits(entityId).isLocalPlayer && distanceBetween(pawn.simulation.body.location, stopLocation) > rules.pawn.snapDistance;
    if (snaps) replacePlacedSimulation(entityId, pawn, { ...placedAt(pawn.simulation, stopLocation), yaw, goal: null, moveTimerSeconds: 0 });
    else replaceSimulation(entityId, pawn, { ...pawn.simulation, yaw, goal: null, moveTimerSeconds: 0 });
  }

  function applyValidateLocation(entityId: string, position: SourcePosition, heading: number): void {
    const pawn = requirePawn(entityId);
    requirePosition(position, `entity ${entityId} correct position`);
    const yaw = requireHeading(heading, entityId);
    const gate = validateLocationGateOf(entityId);
    if (deadEntityIds.has(entityId) || gate.waitTypeIsStanding !== true) return;
    const serverCentre = centreOf(position, pawn.simulation.body.collisionHeight);
    const traits = pawnTraits(entityId);
    if (traits.isLocalPlayer) { replacePlacedSimulation(entityId, pawn, { ...placedAt(pawn.simulation, serverCentre), yaw }); return; }
    const serverPoint = float32Vector(position);
    const adjusted = adjustedToServerPoint(entityId, pawn, pawn.simulation, serverPoint);
    const outcome = validateLocationOfRemotePawn({ simulation: adjusted.simulation, serverPoint, serverCentre, keptMoveSpeeds: adjusted.keptMoveSpeeds,
      holdsNativeAction: gate.holdsNativeAction, runStart: traits.runStart });
    if (outcome.kind === "catches-up" || outcome.kind === "walks-to-server") { pawnsByEntityId.set(entityId, { ...adjusted, simulation: outcome.simulation }); return; }
    if (outcome.kind !== "traces-ground") { pawnsByEntityId.set(entityId, adjusted); return; }
    const groundTrace = { point: serverPoint, traceDrop: PAWN_CATCH_UP_CONSTANTS.validateLocationTraceDrop.value };
    const adjustment = groundTraceAdjustment(context, adjusted.simulation, groundTrace, groundCollisionIsResident);
    pawnsByEntityId.set(entityId, presentedAfterAdjustment(adjusted, adjusted.simulation, adjustment, groundTrace));
  }

  function applyTeleport(entityId: string, position: SourcePosition): void {
    const pawn = requirePawn(entityId);
    requirePosition(position, `entity ${entityId} teleport position`);
    const { collisionHeight } = pawn.simulation.body;
    const raised = float32Vector({ x: position.x, y: position.y, z: (collisionHeight + rules.pawn.teleportRaise) + position.z });
    const placed = placedAt(pawn.simulation, raised);
    replacePlacedSimulation(entityId, pawn, { ...placed, body: { ...placed.body, mode: "falling" }, goal: null, moveTimerSeconds: 0 });
  }

  function withSpawnPlaced(pawn: PresentedPawn): PresentedPawn {
    if (pawn.unplacedSpawnPosition === null) return pawn;
    const { body } = pawn.simulation;
    const location = placeSpawnedPawn(context, body, pawn.unplacedSpawnPosition);
    return { ...pawn, simulation: { ...pawn.simulation, body: { ...body, location } }, unplacedSpawnPosition: null };
  }

  function withServerPointPlaced(pawn: PresentedPawn): PresentedPawn {
    if (pawn.pendingServerPoint === null) return pawn;
    const location = groundLocationUnderServerPoint(context, pawn.simulation.body, pawn.pendingServerPoint);
    return { ...pawn, simulation: placedKeepingMotion(pawn.simulation, location), pendingServerPoint: null };
  }

  function emitReports(entityId: string, pawn: PresentedPawn): PresentedPawn {
    const sample = { nowSeconds, location: pawn.simulation.body.location, isMoving: pawn.simulation.goal !== null };
    const outcome = advancePositionReports(pawn.reports, sample, rules);
    const isStuck = outcome.reports.includes("cannot-move");
    const simulation = isStuck ? { ...pawn.simulation, goal: null, moveTimerSeconds: 0 } : pawn.simulation;
    for (const report of outcome.reports) reportIntent(movementIntentOf(report, simulation));
    return { ...pawn, simulation, reports: outcome.state };
  }

  function blockingHitAhead(simulation: PawnSimulation): MovementBlockingHit | null {
    const { body, goal } = simulation;
    if (goal === null) return null;
    const towardGoal = { x: goal.destination.x - body.location.x, y: goal.destination.y - body.location.y };
    const remainingDistance = Math.hypot(towardGoal.x, towardGoal.y);
    if (remainingDistance === 0) return null;
    const end = { x: body.location.x + towardGoal.x, y: body.location.y + towardGoal.y, z: body.location.z };
    const hit = singleLineCheck(collisionWorld, { start: body.location, end, extent: pawnExtent(body) }, rules);
    return hit === null ? null : { ...floorHitOf(hit.primitive)!, distanceSourceUnits: Math.fround(remainingDistance * hit.time) };
  }

  function withFallStart(previous: PresentedPawn, advanced: PresentedPawn): PresentedPawn {
    const startsFalling = advanced.simulation.body.mode === "falling" && previous.simulation.body.mode !== "falling";
    if (!startsFalling) return advanced;
    const lastFloorMiss = previous.simulation.body.mode === "walking"
      ? { location: advanced.simulation.body.location, terrainWindowOrigin: collisionWorld.terrainWindowPlacement()?.origin ?? null } : advanced.lastFloorMiss;
    return { ...advanced, fallStartPosition: feetOf(previous.simulation), lastFloorMiss };
  }

  function skillCastTurnOf(entityId: string, simulation: PawnSimulation): PawnSkillCastTurn | null {
    const targetEntityId = skillCastTurnTargetByEntityId.get(entityId);
    if (targetEntityId === undefined) return null;
    const target = targetEntityId === null ? undefined : pawnsByEntityId.get(targetEntityId);
    return { desiredYaw: target === undefined ? null : headingTowards(simulation.body.location, target.simulation.body.location) };
  }

  function advancePawn(entityId: string, presented: PresentedPawn, frameSeconds: number): PresentedPawn {
    const { location } = presented.simulation.body;
    const readiness = collisionWorld.collisionReadiness({ x: location.x, y: location.y });
    const heldReason = heldReasonOfReadiness(readiness);
    if (heldReason !== null) return holdPawn({ ...presented, readiness }, heldReason);
    const pawn = withServerPointPlaced(withSpawnPlaced({ ...presented, readiness }));
    const traits = pawnTraits(entityId);
    const turning = { ...pawn.simulation, skillCastTurn: skillCastTurnOf(entityId, pawn.simulation) };
    const simulation = advancePawnSimulation(context, turning, traits, frameSeconds);
    if (simulation.speedGap !== null) return holdPawn({ ...pawn, simulation }, simulation.speedGap);
    const endReadiness = collisionWorld.collisionReadiness({ x: simulation.body.location.x, y: simulation.body.location.y });
    const endHeldReason = heldReasonOfReadiness(endReadiness);
    if (endHeldReason !== null) return holdPawn({ ...pawn, readiness: endReadiness }, endHeldReason);
    const advanced = withFallStart(pawn, { ...pawn, simulation, heldReason: null });
    if (!traits.isLocalPlayer) return { ...advanced, lastMoveResult: advancedMoveResult(pawn, advanced) };
    const reported = emitReports(entityId, advanced);
    const reportedCannotMove = advanced.simulation.goal !== null && reported.simulation.goal === null;
    const lastMoveResult: MovementMoveResult | null = reportedCannotMove
      ? { kind: "cannot-move", blockingHit: blockingHitAhead(advanced.simulation) } : advancedMoveResult(pawn, reported);
    return { ...reported, lastMoveResult };
  }

  return {
    applyEvent(event) {
      switch (event.type) {
        case "spawn": return applySpawn(event);
        case "move": return applyMove(event);
        case "stop": return applyStop(event.entityId, event.position, event.heading);
        case "correct": return applyValidateLocation(event.entityId, event.position, event.heading);
        case "teleport": return applyTeleport(event.entityId, event.position);
        case "change-wait-type": return applyWaitTypeLocation(event.entityId, event.position);
        case "die": deadEntityIds.add(event.entityId); return;
        case "revive": deadEntityIds.delete(event.entityId); return;
        case "despawn":
          pawnsByEntityId.delete(event.entityId); skillCastTurnTargetByEntityId.delete(event.entityId); deadEntityIds.delete(event.entityId); return;
        default: return;
      }
    },
    advance(frameSeconds) {
      if (!Number.isFinite(frameSeconds) || frameSeconds < 0) throw new MovementPresenterError(`frame seconds ${frameSeconds} must be finite and non-negative.`);
      nowSeconds += frameSeconds;
      for (const [entityId, pawn] of [...pawnsByEntityId]) pawnsByEntityId.set(entityId, advancePawn(entityId, pawn, frameSeconds));
    },
    stopMove(entityId) {
      const pawn = pawnsByEntityId.get(entityId);
      if (pawn === undefined) return;
      const simulation: PawnSimulation = { ...pawn.simulation, goal: null, moveTimerSeconds: 0 };
      if (!pawnTraits(entityId).isLocalPlayer) { replaceSimulation(entityId, pawn, simulation); return; }
      reportIntent(movementIntentOf("report-position", simulation));
      pawnsByEntityId.set(entityId, { ...pawn, simulation, reports: INITIAL_POSITION_REPORT_STATE });
    },
    startSkillCastTurn(entityId, targetEntityId) {
      if (pawnsByEntityId.has(entityId)) skillCastTurnTargetByEntityId.set(entityId, targetEntityId);
    },
    endSkillCastTurn(entityId) {
      skillCastTurnTargetByEntityId.delete(entityId);
    },
    pawnSourceCylinder(entityId) {
      const pawn = pawnsByEntityId.get(entityId);
      if (pawn === undefined) return null;
      const { body, yaw } = pawn.simulation;
      return { location: { x: body.location.x, y: body.location.y, z: body.location.z }, collisionRadiusUnits: body.collisionRadius, yawUnits: yaw };
    },
    inspection() {
      return {
        pawns: [...pawnsByEntityId].map(([entityId, pawn]) => ({
          entityId, location: pawn.simulation.body.location, feetPosition: feetOf(pawn.simulation), collisionRadius: pawn.simulation.body.collisionRadius,
          heading: pawn.simulation.yaw,
          mode: pawn.simulation.body.mode, floor: pawn.simulation.body.floor, hasMoveGoal: pawn.simulation.goal !== null, catchUpTerm: pawn.simulation.catchUp.term,
          movementAnimationBranch: movementAnimationBranchOfBody(pawn.simulation.body), heldReason: pawn.heldReason,
          readiness: pawn.readiness, lastFloorMiss: pawn.lastFloorMiss,
        })),
      };
    },
    walkTrace(entityId, levelBounds) {
      const pawn = pawnsByEntityId.get(entityId);
      if (pawn === undefined) return null;
      const { body } = pawn.simulation;
      const endPosition = feetOf(pawn.simulation);
      return { physicsMode: body.mode, floorHit: floorHitOf(body.floor), lastMoveResult: pawn.lastMoveResult, fallStartPosition: pawn.fallStartPosition, endPosition,
        restsOnLevelBottom: levelBounds !== null && restsOnLevelBottom(endPosition, body.floor, levelBounds, rules),
        residentCellIds: collisionWorld.residentCells().map(cell => cell.cellId) };
    },
  };
}
