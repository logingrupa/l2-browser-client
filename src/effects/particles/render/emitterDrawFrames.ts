import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { RotatorUnits } from "../../../shared/math/rotator";
import { sourcePositionToWorld, type SourcePosition } from "../../../world/sourceFrame";
import type { ParticleStorageSpace } from "../sim/particleEmitter";

export interface EmitterActorPose {
  readonly location: SourcePosition;
  readonly rotation: RotatorUnits;
}

export interface EmitterDrawFrames {
  readonly worldFrame: TransformNode;
  readonly actorLocationFrame: TransformNode;
}

export function createEmitterDrawFrames(scene: Scene, name: string): EmitterDrawFrames {
  const worldFrame = new TransformNode(name, scene), actorLocationFrame = new TransformNode(`Actor location of ${name}`, scene);
  actorLocationFrame.parent = worldFrame;
  worldFrame.doNotSerialize = true; actorLocationFrame.doNotSerialize = true;
  return { worldFrame, actorLocationFrame };
}

export function emitterDrawFrame(frames: EmitterDrawFrames, storageSpace: ParticleStorageSpace): TransformNode {
  return storageSpace === "owner" ? frames.actorLocationFrame : frames.worldFrame;
}

export function placeActorLocationFrame(frames: EmitterDrawFrames, location: SourcePosition): void {
  const world = sourcePositionToWorld(location);
  frames.actorLocationFrame.position.set(world.x, world.y, world.z);
}
