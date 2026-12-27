import type { MovementStandingFloor } from "./worldMovementWiring";
import { liveOfflineViewerCaptures } from "../shared/liveOfflineViewerCaptures";

export const physicsVolumeBaseShortcutSource = "GetPhysicsVolume 0x105c38af returns Base.PhysicsVolume (+0x1b8) or the level default, ignoring the sample point, "
  + "only with a Base, a non-None AttachmentBone (+0xd8) on the querying actor and a SkeletalMesh Base.Mesh (cast 0x10312bca -> 0x104b4270) "
  + "(Engine.dll 4dd2f63c; rea-in/20261204-footstep-fs3 q4 bc993860). Confirmed on a static mesh floor in water "
  + `${liveOfflineViewerCaptures} (fs3-q4 9d797203): the Base stayed StaticMeshActor3158 while the foot and body volumes followed the pawn's own `
  + "position; both dry played Stone_Hard_Walk, foot and body wet played nothing, only the foot wet played the shallow water sound. Measured in "
  + "WaterVolume5 and WaterVolume14, since an 80 UU and a 160 UU trace grid found no static mesh floor in WaterVolume2 (a narrower mesh could be missed)";

export type PhysicsVolumeQuery =
  | { readonly kind: "point-sample"; readonly reason: "no-base" | "base-mesh-not-skeletal" }
  | { readonly kind: "pawn-base-shortcut-unresolved" };

export function physicsVolumeQueryOf(floor: MovementStandingFloor | null): PhysicsVolumeQuery {
  if (floor === null) return { kind: "point-sample", reason: "no-base" };
  if (floor.primitive.kind !== "pawn") return { kind: "point-sample", reason: "base-mesh-not-skeletal" };
  return { kind: "pawn-base-shortcut-unresolved" };
}
