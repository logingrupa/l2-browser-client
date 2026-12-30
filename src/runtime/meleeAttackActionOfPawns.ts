import type { MeleeAttackActionState } from "../animation/meleeAttackAction";
import type { MeleeAttackAnimation } from "../animation/meleeAttackAnimation";
import type { SpawnedPawnLocomotion } from "./spawnedPawnLocomotion";

export interface MeleeAttackActionSourcesOfPawns {
  readonly localPlayerId: string;
  readonly localPlayerMeleeAttack: Pick<MeleeAttackAnimation, "action">;
  readonly spawnedPawnLocomotion: Pick<SpawnedPawnLocomotion, "meleeAttackActionOf">;
}

export function meleeAttackActionOfPawns(sources: MeleeAttackActionSourcesOfPawns): (entityId: string) => MeleeAttackActionState | null {
  return entityId => entityId === sources.localPlayerId ? sources.localPlayerMeleeAttack.action() : sources.spawnedPawnLocomotion.meleeAttackActionOf(entityId);
}
