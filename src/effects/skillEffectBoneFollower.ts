import type { NativeBoneAnchorView } from "../assets/native/NativeActor";
import { boneActorPose, type SkillEffectActorPose } from "./skillEffectActorPoses";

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
