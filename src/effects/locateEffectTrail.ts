import type { RotatorUnits } from "../shared/math/rotator";
import type { Vector3 as SourceVector3 } from "../shared/math/vector3";
import type { SourcePosition } from "../world/sourceFrame";
import { rotatedLocateEffectOffset } from "./skillEffectActorPoses";

export const locateEffectTrailSource = "USkillAction_LocateEffect::Notify 0x104ec6f0 AttachOn 5 and the trailer physics 0x10638c80 "
  + "(rea-deliveries/20261231-skill-visuals-rw11, manifest afdbb0c0, q4.json 1d9ebfaf claim RW11-4, trail-steps.jsonl fdaf5ae2): the emitter is owned by its "
  + "pawn and every tick, dt unused, moves to the owner location plus TrailerPrePivot, the scaled offset turned once at the spawn, or, with "
  + "bUseCharacterRotation, plus RelativeTrailOffset, the scaled offset turned by the owner rotation of that tick, taking the owner rotation unless "
  + "the class has bSelfRotation; with no owner left the physics returns and the emitter stays where it is";

export type LocateEffectTrail =
  | { readonly kind: "pre-pivot"; readonly ownerId: string; readonly turnedOffset: SourceVector3; readonly rotation: RotatorUnits }
  | { readonly kind: "relative"; readonly ownerId: string; readonly scaledOffset: SourceVector3 };

export interface LocateEffectTrailOwner {
  readonly location: SourcePosition;
  readonly yawUnits: number;
}

export interface LocateEffectTrailPose {
  readonly location: SourcePosition;
  readonly rotation: RotatorUnits;
}

function ownerLocationPlus(owner: LocateEffectTrailOwner, offset: SourceVector3): SourcePosition {
  return { x: Math.fround(owner.location.x + offset.x), y: Math.fround(owner.location.y + offset.y), z: Math.fround(owner.location.z + offset.z) };
}

export function locateEffectTrailPose(trail: LocateEffectTrail, owner: LocateEffectTrailOwner): LocateEffectTrailPose {
  if (trail.kind === "pre-pivot") return { location: ownerLocationPlus(owner, trail.turnedOffset), rotation: trail.rotation };
  const ownerRotation = { pitch: 0, yaw: owner.yawUnits, roll: 0 };
  return { location: ownerLocationPlus(owner, rotatedLocateEffectOffset(trail.scaledOffset, ownerRotation)), rotation: ownerRotation };
}
