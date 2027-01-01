import type { Vector3 } from "../../../shared/math/vector3";
import type { Rotator } from "./emitterRecords";
import { IDENTITY_ROTATOR } from "./particleRotation";
import type { OwnerPose } from "./particleState";

interface MutableActorLocation {
  x: number;
  y: number;
  z: number;
}

export interface EmitterActorLivePose extends OwnerPose {
  readonly location: MutableActorLocation;
  rotation: Rotator;
}

const trailerAndAttachedActorVelocity: Vector3 = Object.freeze({ x: 0, y: 0, z: 0 });

export function createEmitterActorLivePose(): EmitterActorLivePose {
  return { location: { x: 0, y: 0, z: 0 }, rotation: IDENTITY_ROTATOR, velocity: trailerAndAttachedActorVelocity };
}

export function moveEmitterActor(livePose: EmitterActorLivePose, location: Vector3): void {
  livePose.location.x = location.x; livePose.location.y = location.y; livePose.location.z = location.z;
}

export function placeEmitterActor(livePose: EmitterActorLivePose, location: Vector3, rotation: Rotator): void {
  moveEmitterActor(livePose, location);
  livePose.rotation = rotation;
}
