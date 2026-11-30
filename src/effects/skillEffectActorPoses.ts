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

export type LocateEffectOwnerMesh =
  | { readonly kind: "skeletal"; readonly meshIdentity: string | null }
  | { readonly kind: "not-skeletal" };

export interface LocateEffectOwnerCylinder {
  readonly collisionRadiusUnits: number;
  readonly collisionHeightUnits: number;
  readonly mesh: LocateEffectOwnerMesh;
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

interface VerifiedLocateEffectSkeletalOwner {
  readonly meshIdentity: string;
  readonly originZ: number;
  readonly drawScale: number;
  readonly source: string;
}

export const verifiedLocateEffectSkeletalOwners: readonly VerifiedLocateEffectSkeletalOwner[] = [{
  meshIdentity: "Magic.MMagic_m000_f", originZ: Math.fround(25.299999237060547), drawScale: 1,
  source: "rea-in/20261129-power-strike-cast-pc1b-verify report.md:39 pc1b-6-magic-origin: Origin.Z 0x41ca6666 at mesh+0x98, dz = offset.Z x Origin.Z x DrawScale, "
    + "Ice Bolt fixture dz -25.3; rea-in/20261129-power-strike-cast-pc1 q10.json fixture casterMesh Magic.MMagic_m000_f, casterDrawScale 1",
}];

const zeroOffset: SourceVector3 = { x: 0, y: 0, z: 0 };

export function locateEffectOriginZUnresolvedGap(meshIdentity: string | null): string {
  return `locate-effect-origin-z-unresolved:${meshIdentity ?? "pawn-mesh-unbound"}`;
}

function sourceAxisInWorld(axis: SourceVector3): Vector3 {
  return new Vector3(axis.x, axis.z, axis.y);
}

export function locateEffectSpawnRotation(rotation: RotatorUnits): RotatorUnits {
  return { pitch: 0, yaw: rotation.yaw, roll: rotation.roll };
}

function cylinderHeightScale(owner: LocateEffectOwnerCylinder): { readonly scale: number } | { readonly gap: string } {
  if (owner.mesh.kind === "not-skeletal") return { scale: owner.collisionHeightUnits };
  const meshIdentity = owner.mesh.meshIdentity, verified = verifiedLocateEffectSkeletalOwners.find(row => row.meshIdentity === meshIdentity);
  return verified === undefined ? { gap: locateEffectOriginZUnresolvedGap(meshIdentity) } : { scale: Math.fround(verified.originZ * verified.drawScale) };
}

export function locateEffectWorldOffset(input: LocateEffectOffsetInput): LocateEffectWorldOffset {
  const { offset, owner } = input;
  if (!input.relativeToCylinder) return { offset, gaps: [] };
  if (offset.x === 0 && offset.y === 0 && offset.z === 0) return { offset: zeroOffset, gaps: [] };
  const height = cylinderHeightScale(owner);
  const local = { x: Math.fround(owner.collisionRadiusUnits * offset.x), y: offset.y, z: "scale" in height ? Math.fround(offset.z * height.scale) : 0 };
  const axes = rotatorAxes(locateEffectSpawnRotation(input.rotation));
  const rotatedAlong = (axis: "x" | "y" | "z") => Math.fround(local.x * axes.forward[axis] + local.y * axes.right[axis] + local.z * axes.up[axis]);
  return { offset: { x: rotatedAlong("x"), y: rotatedAlong("y"), z: rotatedAlong("z") }, gaps: "gap" in height ? [height.gap] : [] };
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
