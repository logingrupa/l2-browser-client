import { meleeAttackHoldsNativeAction, type MeleeAttackActionState } from "../animation/meleeAttackAction";
import type { PawnLocomotionAnimation } from "../animation/pawnLocomotionAnimation";
import { standingWaitType } from "../assets/native/pawnLocomotionAnimationSelection";
import type { PawnValidateLocationGate } from "../scene/world/movement/core/pawnValidateLocation";
import type { SpawnedPawnLocomotion } from "./spawnedPawnLocomotion";

export interface ValidateLocationGateSourcesOfPawns {
  readonly localPlayerId: string;
  readonly localPlayerLocomotion: Pick<PawnLocomotionAnimation, "currentWaitPose">;
  readonly spawnedPawnLocomotion: Pick<SpawnedPawnLocomotion, "waitPoseOf">;
  readonly meleeAttackActionOf: (entityId: string) => MeleeAttackActionState | null;
}

export function validateLocationGateOfPawns(sources: ValidateLocationGateSourcesOfPawns): (entityId: string) => PawnValidateLocationGate {
  return entityId => {
    const waitPose = entityId === sources.localPlayerId ? sources.localPlayerLocomotion.currentWaitPose() : sources.spawnedPawnLocomotion.waitPoseOf(entityId);
    const action = sources.meleeAttackActionOf(entityId);
    return { waitTypeIsStanding: waitPose === null ? null : waitPose.waitType === standingWaitType,
      holdsNativeAction: action !== null && meleeAttackHoldsNativeAction(action) };
  };
}
