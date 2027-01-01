import type { PawnLocomotionAnimation } from "../animation/pawnLocomotionAnimation";
import type { PawnWalkSequenceLookup } from "../scene/world/movement/core/pawnRunStart";
import type { SpawnedPawnLocomotion } from "./spawnedPawnLocomotion";

export interface WalkSequenceSourcesOfPawns {
  readonly localPlayerId: string;
  readonly localPlayerLocomotion: Pick<PawnLocomotionAnimation, "walkSequence">;
  readonly spawnedPawnLocomotion: Pick<SpawnedPawnLocomotion, "walkSequenceOf">;
}

export function walkSequenceOfPawn(sources: WalkSequenceSourcesOfPawns, entityId: string): PawnWalkSequenceLookup {
  return entityId === sources.localPlayerId ? sources.localPlayerLocomotion.walkSequence() : sources.spawnedPawnLocomotion.walkSequenceOf(entityId);
}
