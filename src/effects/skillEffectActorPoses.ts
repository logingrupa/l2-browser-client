import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { NativeBoneAnchorView } from "../assets/native/NativeActor";
import type { NativePawnSkeletalOwner } from "../assets/native/nativePawnSkeletalOwner";
import { rotatorAxes, type RotatorUnits } from "../shared/math/rotator";
import type { Vector3 as SourceVector3 } from "../shared/math/vector3";
import { sourcePositionToWorld, type SourcePosition } from "../world/sourceFrame";
import { locateEffectOriginZUnresolvedGap, locateEffectOwnerDrawScaleUnresolvedGap, locateEffectServedOriginZRoundedGap } from "./locateEffectGapNames";

export interface SkillEffectActorPose {
  readonly position: Vector3;
  readonly rotation: Quaternion;
}

export interface LocateEffectOwnerCylinder {
  readonly collisionRadiusUnits: number;
  readonly skeletalOwner: NativePawnSkeletalOwner;
}

export interface LocateEffectOffsetInput {
  readonly offset: SourceVector3;
  readonly relativeToCylinder: boolean;
  readonly rotation: RotatorUnits;
  readonly owner: LocateEffectOwnerCylinder;
}

export interface LocateEffectWorldOffset {
  readonly offset: SourceVector3;
  readonly gaps: readonly string[];
}

const zeroOffset: SourceVector3 = { x: 0, y: 0, z: 0 };

const placementMatrix = Matrix.Identity(), placementForwardAxis = Vector3.Zero(), placementUpAxis = Vector3.Zero(), placementRightAxis = Vector3.Zero();

function writeSourceAxisInWorld(axis: SourceVector3, target: Vector3): Vector3 {
  return target.set(axis.x, axis.z, axis.y);
}

export function locateEffectSpawnRotation(rotation: RotatorUnits): RotatorUnits {
  return { pitch: 0, yaw: rotation.yaw, roll: rotation.roll };
}

function skeletalHeightScale(owner: NativePawnSkeletalOwner): { readonly scale: number | null; readonly gaps: readonly string[] } {
  const { meshIdentity, drawScale, originZ } = owner;
  if (originZ !== null && drawScale !== null) return { scale: Math.fround(Math.fround(originZ) * drawScale), gaps: [locateEffectServedOriginZRoundedGap] };
  return { scale: null, gaps: [...originZ === null ? [locateEffectOriginZUnresolvedGap(meshIdentity)] : [], ...drawScale === null ? [locateEffectOwnerDrawScaleUnresolvedGap] : []] };
}

export function locateEffectScaledOffset(input: Omit<LocateEffectOffsetInput, "rotation">): LocateEffectWorldOffset {
  const { offset, owner } = input;
  if (!input.relativeToCylinder) return { offset, gaps: [] };
  if (offset.x === 0 && offset.y === 0 && offset.z === 0) return { offset: zeroOffset, gaps: [] };
  if (offset.z === 0) return { offset: { x: Math.fround(owner.collisionRadiusUnits * offset.x), y: offset.y, z: 0 }, gaps: [] };
  const height = skeletalHeightScale(owner.skeletalOwner);
  return { offset: { x: Math.fround(owner.collisionRadiusUnits * offset.x), y: offset.y, z: height.scale === null ? 0 : Math.fround(offset.z * height.scale) },
    gaps: height.gaps };
}

export function rotatedLocateEffectOffset(local: SourceVector3, rotation: RotatorUnits): SourceVector3 {
  const axes = rotatorAxes(rotation);
  const rotatedAlong = (axis: "x" | "y" | "z") => Math.fround(local.x * axes.forward[axis] + local.y * axes.right[axis] + local.z * axes.up[axis]);
  return { x: rotatedAlong("x"), y: rotatedAlong("y"), z: rotatedAlong("z") };
}

export function turnedLocateEffectOffset(scaled: LocateEffectWorldOffset, relativeToCylinder: boolean, rotation: RotatorUnits): LocateEffectWorldOffset {
  if (!relativeToCylinder || scaled.offset === zeroOffset) return scaled;
  return { offset: rotatedLocateEffectOffset(scaled.offset, rotation), gaps: scaled.gaps };
}

export function locateEffectWorldOffset(input: LocateEffectOffsetInput): LocateEffectWorldOffset {
  return turnedLocateEffectOffset(locateEffectScaledOffset(input), input.relativeToCylinder, input.rotation);
}

export function boneOrthoPose(anchor: NativeBoneAnchorView): SkillEffectActorPose | null {
  if (!anchor.isValid()) return null;
  const scale = new Vector3(), rotation = new Quaternion(), position = new Vector3();
  return anchor.root.computeWorldMatrix(true).decompose(scale, rotation, position) ? { position, rotation: rotation.normalize() } : null;
}

export function writeSourcePlacementPose(location: SourcePosition, rotation: RotatorUnits, pose: SkillEffectActorPose): SkillEffectActorPose {
  const world = sourcePositionToWorld(location), axes = rotatorAxes(rotation);
  Matrix.FromXYZAxesToRef(writeSourceAxisInWorld(axes.forward, placementForwardAxis), writeSourceAxisInWorld(axes.up, placementUpAxis),
    writeSourceAxisInWorld(axes.right, placementRightAxis), placementMatrix);
  pose.position.set(world.x, world.y, world.z);
  Quaternion.FromRotationMatrixToRef(placementMatrix, pose.rotation);
  pose.rotation.normalize();
  return pose;
}

export function sourcePlacementPose(location: SourcePosition, rotation: RotatorUnits): SkillEffectActorPose {
  return writeSourcePlacementPose(location, rotation, { position: Vector3.Zero(), rotation: Quaternion.Identity() });
}

export function placeActorRoot(root: TransformNode, pose: SkillEffectActorPose): void {
  root.parent = null;
  root.position.copyFrom(pose.position);
  root.rotationQuaternion = root.rotationQuaternion === null ? pose.rotation.clone() : root.rotationQuaternion.copyFrom(pose.rotation);
  root.scaling.setAll(1);
}
