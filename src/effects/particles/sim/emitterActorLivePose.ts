import type { Vector3 } from "../../../shared/math/vector3";
import type { Rotator } from "./emitterRecords";
import { IDENTITY_ROTATOR } from "./particleRotation";
import type { EmitterActorPose, OwnerPose } from "./particleState";

export interface EmitterActorLivePose extends OwnerPose {
  moveTo(location: Vector3): void;
  place(pose: EmitterActorPose): void;
  turnBy(rotation: Rotator): void;
}

const trailerAndAttachedActorVelocity: Vector3 = Object.freeze({ x: 0, y: 0, z: 0 });

export function createEmitterActorLivePose(): EmitterActorLivePose {
  const location = { x: 0, y: 0, z: 0 };
  let rotation: Rotator = IDENTITY_ROTATOR;
  const moveTo = (next: Vector3) => { location.x = next.x; location.y = next.y; location.z = next.z; };
  return {
    location, velocity: trailerAndAttachedActorVelocity,
    get rotation() { return rotation; },
    moveTo,
    place(pose) { moveTo(pose.location); rotation = pose.rotation; },
    turnBy(turn) { rotation = { pitch: rotation.pitch + turn.pitch, yaw: rotation.yaw + turn.yaw, roll: rotation.roll + turn.roll }; },
  };
}
