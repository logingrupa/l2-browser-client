import type { PawnLocomotionAnimation } from "../animation/pawnLocomotionAnimation";
import type { SandboxWaitPoseActors } from "../ui/devSheet/sandboxPickerHost";
import { pawnWaitPoseVariables, type PawnWaitPoseRead } from "./pawnWaitPoseVariables";
import type { SpawnedPawnLocomotion } from "./spawnedPawnLocomotion";
import { readSpawnedCharacterWaitPose } from "./spawnedPawnLocomotionVariables";

export interface SandboxLocalPlayerWaitPose {
  readonly entityId: string;
  readonly locomotion: Pick<PawnLocomotionAnimation, "inspection">;
}

export function createSandboxWaitPoseActors(localPlayer: SandboxLocalPlayerWaitPose,
  spawnedPawnLocomotion: Pick<SpawnedPawnLocomotion, "inspection">): SandboxWaitPoseActors {
  const readWaitPose = (entityId: string) => (): PawnWaitPoseRead => entityId === localPlayer.entityId ? localPlayer.locomotion.inspection()
    : readSpawnedCharacterWaitPose(spawnedPawnLocomotion, entityId);
  return {
    entityIds: () => [localPlayer.entityId, ...spawnedPawnLocomotion.inspection().flatMap(spawned => spawned.pawn === "character" ? [spawned.entityId] : [])],
    variables: (entityId, variablePrefix) => pawnWaitPoseVariables(variablePrefix, readWaitPose(entityId)),
  };
}
