import type { NativeBoneAnchorView } from "../assets/native/NativeActor";
import { boneActorPose, type SkillEffectActorPose } from "./skillEffectActorPoses";

export const skillEffectBonePlacementRule = "FDynamicActor::Render 0x1065aaa0 of the pawn places a bone-attached actor through USkeletalMesh::SetAttachmentLocation "
  + "0x106bc1e0 just before the actor draws, so the emitter update of a tick births from the pose placed in the frame before and a Relative draw uses the new "
  + "one; an undrawn pawn places nothing and the effect keeps its last pose (rea-deliveries/20270101-emitter-coords-rw22, manifest b9e081ae, q1.json "
  + "3c1a05e3 pseudocode 'Actor on a bone' and claim RW22-1 answer (c); checks.json 4d24d6fc timing)";

type SkillEffectBonePlacement =
  | { readonly status: "placed"; readonly pose: SkillEffectActorPose }
  | { readonly status: "owner-undrawn" }
  | { readonly status: "lost" };

export interface SkillEffectBoneFollower {
  placeWhereTheOwnerDrew(): SkillEffectBonePlacement;
}

const ownerUndrawn: SkillEffectBonePlacement = { status: "owner-undrawn" };
const anchorLost: SkillEffectBonePlacement = { status: "lost" };

export function followBoneWhileItsOwnerDraws(anchor: NativeBoneAnchorView): SkillEffectBoneFollower {
  let earliestPlacingDrawFrameId = anchor.root.getScene().getFrameId() - 1;
  return {
    placeWhereTheOwnerDrew() {
      if (!anchor.isValid()) return anchorLost;
      const ownerDrawFrameId = anchor.ownerLastDrawnFrameId();
      if (ownerDrawFrameId === null || ownerDrawFrameId < earliestPlacingDrawFrameId) return ownerUndrawn;
      earliestPlacingDrawFrameId = ownerDrawFrameId + 1;
      const pose = boneActorPose(anchor);
      return pose === null ? anchorLost : { status: "placed", pose };
    },
  };
}
