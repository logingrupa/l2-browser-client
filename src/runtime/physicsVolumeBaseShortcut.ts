import type { MovementStandingFloor } from "./worldMovementWiring";

export const physicsVolumeBaseShortcutSource = "GetPhysicsVolume 0x105c38af returns Base.PhysicsVolume (+0x1b8) or the level default, ignoring the sample point, "
  + "only with a Base, a non-None AttachmentBone (+0xd8) on the querying actor and a SkeletalMesh Base.Mesh (cast 0x10312bca -> 0x104b4270) "
  + "(Engine.dll 4dd2f63c; rea-in/20261204-footstep-fs3 q4 bc993860)";

export type PhysicsVolumeQuery =
  | { readonly kind: "point-sample"; readonly reason: "no-base" | "no-attachment-bone" | "base-mesh-not-skeletal" }
  | { readonly kind: "base-mesh-class-unresolved" };

export function physicsVolumeQueryOf(floor: MovementStandingFloor | null, attachmentBoneName: string | null): PhysicsVolumeQuery {
  if (floor === null) return { kind: "point-sample", reason: "no-base" };
  if (attachmentBoneName === null) return { kind: "point-sample", reason: "no-attachment-bone" };
  if (floor.primitive.kind !== "pawn") return { kind: "point-sample", reason: "base-mesh-not-skeletal" };
  return { kind: "base-mesh-class-unresolved" };
}
