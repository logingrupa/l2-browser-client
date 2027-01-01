import type { SourcePosition } from "../../../world/sourceFrame";
import type { SourceCollisionCylinder, WorldEvent } from "../../../world/worldTypes";
import type { PawnSpeeds } from "./core/pawnVelocity";

export type MoveEvent = Extract<WorldEvent, { readonly type: "move" }>;
export type SpawnEvent = Extract<WorldEvent, { readonly type: "spawn" }>;

export class MovementPresenterError extends Error {
  constructor(message: string) {
    super(`Movement presenter: ${message}`);
    this.name = "MovementPresenterError";
  }
}

const headingUnitsPerTurn = 65536;
const optionalSpeedKeys = ["swimWalk", "swimRun", "flyWalk", "flyRun"] as const;

export function requirePosition(position: SourcePosition, label: string): void {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.z)) {
    throw new MovementPresenterError(`${label} must hold finite source units.`);
  }
}

export function requireHeading(heading: number, entityId: string): number {
  if (!Number.isInteger(heading)) throw new MovementPresenterError(`entity ${entityId} heading ${heading} must be an integer.`);
  return heading & (headingUnitsPerTurn - 1);
}

function requireSpeed(speeds: Readonly<Record<string, number>>, key: string, entityId: string): number {
  const speed = speeds[key];
  if (speed === undefined || !Number.isFinite(speed) || speed < 0) throw new MovementPresenterError(`entity ${entityId} needs a finite, non-negative speed ${key}.`);
  return speed;
}

function optionalSpeed(speeds: Readonly<Record<string, number>>, key: string, entityId: string): number | null {
  return speeds[key] === undefined ? null : requireSpeed(speeds, key, entityId);
}

export function readPawnSpeeds(event: MoveEvent): PawnSpeeds {
  const [swimWalk, swimRun, flyWalk, flyRun] = optionalSpeedKeys.map(key => optionalSpeed(event.speeds, key, event.entityId)) as [number | null, number | null, number | null, number | null];
  return {
    walk: requireSpeed(event.speeds, "walk", event.entityId), run: requireSpeed(event.speeds, "run", event.entityId),
    swimWalk, swimRun, flyWalk, flyRun, nonAttackSpeedRate: optionalSpeed(event.speeds, "nonAttackSpeedRate", event.entityId),
  };
}

function requireCollisionCylinder(collision: SourceCollisionCylinder, entityId: string): void {
  const { radius, height } = collision;
  if (!Number.isFinite(radius) || !Number.isFinite(height) || radius < 0 || height < 0) {
    throw new MovementPresenterError(`entity ${entityId} needs a finite, non-negative collision radius and height.`);
  }
}

export function requireSpawnEvent(event: SpawnEvent): void {
  const { id, position, orientationRadians } = event.entity;
  if (typeof id !== "string" || id.length === 0) throw new MovementPresenterError("a spawn record needs a non-empty entity id.");
  requirePosition(position, `entity ${id} spawn position`);
  if (!Number.isFinite(orientationRadians)) throw new MovementPresenterError(`entity ${id} spawn orientation must be finite.`);
  if (event.collision !== null) requireCollisionCylinder(event.collision, id);
}

export function requireMoveEvent(event: MoveEvent): void {
  if (typeof event.entityId !== "string" || event.entityId.length === 0) throw new MovementPresenterError("a move record needs a non-empty entity id.");
  requirePosition(event.origin, `entity ${event.entityId} move origin`);
  requirePosition(event.destination, `entity ${event.entityId} move destination`);
  if (!Number.isInteger(event.moveType)) throw new MovementPresenterError(`entity ${event.entityId} moveType ${event.moveType} must be an integer.`);
  requireCollisionCylinder(event.collision, event.entityId);
  if (event.offset !== undefined && (!Number.isFinite(event.offset) || event.offset < 0)) {
    throw new MovementPresenterError(`entity ${event.entityId} move offset must be finite and non-negative.`);
  }
}
