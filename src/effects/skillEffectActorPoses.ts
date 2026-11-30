import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { NativeBoneAnchorView } from "../assets/native/NativeActor";
import { rotatorAxes, type RotatorUnits } from "../shared/math/rotator";
import type { Vector3 as SourceVector3 } from "../shared/math/vector3";
import { sourcePositionToWorld, type SourcePosition } from "../world/sourceFrame";

export interface SkillEffectActorPose {
  readonly position: Vector3;
  readonly rotation: Quaternion;
}

function sourceAxisInWorld(axis: SourceVector3): Vector3 {
  return new Vector3(axis.x, axis.z, axis.y);
}

export function boneOrthoPose(anchor: NativeBoneAnchorView): SkillEffectActorPose | null {
  if (!anchor.isValid()) return null;
  const scale = new Vector3(), rotation = new Quaternion(), position = new Vector3();
  return anchor.root.computeWorldMatrix(true).decompose(scale, rotation, position) ? { position, rotation: rotation.normalize() } : null;
}

export function sourcePlacementPose(location: SourcePosition, rotation: RotatorUnits): SkillEffectActorPose {
  const world = sourcePositionToWorld(location), axes = rotatorAxes(rotation), matrix = Matrix.Identity();
  Matrix.FromXYZAxesToRef(sourceAxisInWorld(axes.forward), sourceAxisInWorld(axes.up), sourceAxisInWorld(axes.right), matrix);
  return { position: new Vector3(world.x, world.y, world.z), rotation: Quaternion.FromRotationMatrix(matrix).normalize() };
}

export function placeActorRoot(root: TransformNode, pose: SkillEffectActorPose): void {
  root.parent = null;
  root.position.copyFrom(pose.position);
  root.rotationQuaternion = pose.rotation.clone();
  root.scaling.setAll(1);
}
