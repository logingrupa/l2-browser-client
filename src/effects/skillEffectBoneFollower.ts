import type { NativeBoneAnchorView } from "../assets/native/NativeActor";
import type { EmitterActorPlayback } from "./particles/render/emitterActorPlayback";
import { boneActorPose, type SkillEffectActorPose } from "./skillEffectActorPoses";

type SkillEffectBonePlacement =
  | { readonly status: "placed"; readonly pose: SkillEffectActorPose }
  | { readonly status: "owner-undrawn" }
  | { readonly status: "lost" };

export interface SkillEffectBoneFollower {
  placeWhereTheOwnerDrew(): SkillEffectBonePlacement;
  drawUnlessTheOwnerWentUndrawn(playback: Pick<EmitterActorPlayback, "draw" | "hide">): void;
}

const ownerUndrawn: SkillEffectBonePlacement = { status: "owner-undrawn" };
const anchorLost: SkillEffectBonePlacement = { status: "lost" };

export function followBoneWhileItsOwnerDraws(anchor: NativeBoneAnchorView): SkillEffectBoneFollower {
  let earliestPlacingDrawFrameId = anchor.root.getScene().getFrameId() - 1, ownerUndrawnAtLastPlacement = false;
  const placement = (): SkillEffectBonePlacement => {
    if (!anchor.isValid()) return anchorLost;
    const ownerDrawFrameId = anchor.ownerLastDrawnFrameId();
    if (ownerDrawFrameId === null || ownerDrawFrameId < earliestPlacingDrawFrameId) return ownerUndrawn;
    earliestPlacingDrawFrameId = ownerDrawFrameId + 1;
    const pose = boneActorPose(anchor);
    return pose === null ? anchorLost : { status: "placed", pose };
  };
  return {
    placeWhereTheOwnerDrew() {
      const placed = placement();
      ownerUndrawnAtLastPlacement = placed.status === "owner-undrawn";
      return placed;
    },
    drawUnlessTheOwnerWentUndrawn(playback) {
      if (ownerUndrawnAtLastPlacement) playback.hide();
      else playback.draw();
    },
  };
}
