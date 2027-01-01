import { float32Vector, type Vector3 } from "../../../shared/math/vector3";
import { worldPositionToSource, worldYawToSourceHeading, type SourcePosition } from "../../../world/sourceFrame";
import type { SourceCollisionCylinder, WorldCommand, WorldEvent } from "../../../world/worldTypes";
import type { CollisionPrimitive } from "./core/collisionTrace";
import type { CollisionPointBounds, CollisionWorld } from "./core/collisionWorld";
import { restsOnLevelBottom } from "../collisionLevelBounds";
import type { MovementNativeRules } from "./core/movementRules";
import { singleLineCheck } from "./core/lineCheck";
import { pawnExtent, ZERO_VELOCITY, type PawnBody, type PawnPhysicsContext } from "./core/pawnBody";
import {
  ADJUST_PAWN_LOCATION_CONSTANTS, adjustPawnLocationToServerPoint, groundLocationUnderServerPoint, groundTraceAdjustment, placedKeepingMotion,
  type GroundTraceServerPoint, type ServerPointAdjustment,
} from "./core/adjustPawnLocationToServerPoint";
import { headingTowards } from "./core/pawnRotation";
import { advancePawnSimulation, pawnMoveGoalFrom, type PawnSimulation, type PawnSkillCastTurn, type PawnTraits } from "./core/pawnPhysics";
import { addMoveToCatchUpTerm, INITIAL_PAWN_CATCH_UP, PAWN_CATCH_UP_CONSTANTS, ZERO_CATCH_UP_TERM, type PawnCatchUpTerm } from "./core/pawnCatchUpTerm";
import { pawnSpeedAtPacket, validateLocationOfRemotePawn, type PawnValidateLocationGate } from "./core/pawnValidateLocation";
import { placeSpawnedPawn } from "./core/pawnSpawnPlacement";
import { advancePositionReports, INITIAL_POSITION_REPORT_STATE } from "./core/positionReports";
import {
  MovementPresenterError, readPawnSpeeds, requireHeading, requireMoveEvent, requirePosition, requireSpawnEvent, type MoveEvent, type SpawnEvent,
} from "./movementRecordValidation";
import {
  advancedMoveResult, floorHitOf, heldReasonOfReadiness, holdPawn, pawnInspectionOf, presentedPawn, sourceCylinderOf,
  type MovementBlockingHit, type MovementMoveResult, type MovementPresenterInspection, type MovementSourceCylinder, type MovementWalkTrace, type PresentedPawn,
} from "./presentedPawn";

export type MovementIntent = Extract<WorldCommand, { readonly type: "report-position" | "cannot-move" }>;

export interface MovementPresenterOptions {
  readonly collisionWorld: CollisionWorld;
  readonly rules: MovementNativeRules;
  readonly reportIntent: (intent: MovementIntent) => void;
  readonly pawnTraits: (entityId: string) => PawnTraits;
  readonly validateLocationGateOf: (entityId: string) => PawnValidateLocationGate;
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
  const withMoveStopped = (simulation: PawnSimulation): PawnSimulation => ({ ...simulation, desiredYaw: null, goal: null, moveTimerSeconds: 0 });
  const placedAt = (simulation: PawnSimulation, location: Vector3): PawnSimulation => ({
    ...simulation, body: { ...simulation.body, location, velocity: ZERO_VELOCITY, floor: null, restsInFloorBand: false },
  });
  const standingBody = (location: Vector3, collision: SourceCollisionCylinder): PawnBody => ({
    location, velocity: ZERO_VELOCITY, collisionRadius: collision.radius, collisionHeight: collision.height, mode: "walking", floor: null, restsInFloorBand: false,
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
      body: standingBody(centreOf(incomingPosition, event.collision.height), event.collision), yaw: worldYawToSourceHeading(orientationRadians), desiredYaw: null, skillCastTurn: null,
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
    const existing = pawnsByEntityId.get(entityId);
    const placed = existing === undefined
      ? presentedPawn({ body: standingBody(origin, event.collision), yaw: 0, desiredYaw: null, skillCastTurn: null, goal: null, moveTimerSeconds: 0,
        speedGap: null, catchUp: INITIAL_PAWN_CATCH_UP }, null, null)
      : placedForMove(entityId, existing, { ...existing.simulation,
        body: { ...existing.simulation.body, collisionRadius: event.collision.radius, collisionHeight } }, origin, float32Vector(event.origin));
    const goal = pawnMoveGoalFrom(placed.simulation.body.location, { destination: centreOf(event.destination, collisionHeight), offset: event.offset ?? 0, runs, speeds });
    const simulation: PawnSimulation = { ...placed.simulation, goal };
    const keptMoveSpeeds = { speeds, runs };
    const packetSpeed = pawnSpeedAtPacket(simulation, keptMoveSpeeds, pawnTraits(entityId).runStart);
    const term = packetSpeed === null ? ZERO_CATCH_UP_TERM : addMoveToCatchUpTerm({
      server: float32Vector(event.origin), target: float32Vector(event.destination), location: simulation.body.location, ...packetSpeed });
    pawnsByEntityId.set(entityId, { ...placed, simulation: { ...simulation, catchUp: { ...simulation.catchUp, term } }, keptMoveSpeeds });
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
    if (deadEntityIds.has(entityId)) return;
    if (pawnTraits(entityId).isLocalPlayer) { replaceSimulation(entityId, pawn, { ...withMoveStopped(pawn.simulation), yaw }); return; }
    const adjusted = adjustedToServerPoint(entityId, pawn, pawn.simulation, float32Vector(position));
    pawnsByEntityId.set(entityId, { ...adjusted, simulation: withMoveStopped(adjusted.simulation) });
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
    replacePlacedSimulation(entityId, pawn, { ...withMoveStopped(placed), body: { ...placed.body, mode: "falling" } });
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
    const simulation = isStuck ? withMoveStopped(pawn.simulation) : pawn.simulation;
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
      const simulation = withMoveStopped(pawn.simulation);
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
      return pawn === undefined ? null : sourceCylinderOf(pawn);
    },
    inspection: () => ({ pawns: [...pawnsByEntityId].map(([entityId, pawn]) => pawnInspectionOf(entityId, pawn, feetOf(pawn.simulation))) }),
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
